import { z } from "zod";
import type { TitleKey } from "./catalog.ts";

/**
 * What a rating, reaction or review is about: a film, a series, a season or an
 * episode. Episodes are referred to by their TMDB ID, seasons by series and number (ADR 0017).
 */
export type OpinionTarget =
  | `movie:${number}`
  | `tv:${number}`
  | `season:${number}:${number}`
  | `episode:${number}`;

/** An opinion target taken apart; a season also carries its number. */
export type ParsedTarget =
  | { kind: "movie" | "tv" | "episode"; id: number }
  | { kind: "season"; id: number; season: number };

const ID = "[1-9]\\d{0,9}";
// Season numbers in their one written form (no leading zeros), so a season has one row.
const TARGET = new RegExp(`^(?:(?:movie|tv|episode):${ID}|season:${ID}:(?:0|[1-9]\\d{0,2}))$`);

/** Accepts a well-formed opinion target and types it as one. */
export const opinionTargetSchema = /* @__PURE__ */ z
  .string()
  .regex(TARGET, "A target looks like movie:603, tv:1399, season:1399:2 or episode:63056")
  .transform((s) => s as OpinionTarget);

/** Splits a valid target into its kind and ID (and season). */
export function parseTarget(target: string): ParsedTarget {
  const [kind, id, season] = target.split(":") as [ParsedTarget["kind"], string, string?];
  if (kind === "season") return { kind, id: Number(id), season: Number(season) };
  return { kind, id: Number(id) } as ParsedTarget;
}

/** The title a target belongs to, when the target says it; an episode needs the catalog. */
export function targetTitleKey(target: string): TitleKey | null {
  const t = parseTarget(target);
  if (t.kind === "movie" || t.kind === "tv") return `${t.kind}:${t.id}`;
  if (t.kind === "season") return `tv:${t.id}`;
  return null;
}

/** The fixed set of eight, stored by name; the web app shows the emoji. */
export const REACTIONS = [
  "loved",
  "funny",
  "shocked",
  "sad",
  "scary",
  "mind_blown",
  "boring",
  "angry",
] as const;
export type Reaction = (typeof REACTIONS)[number];

/** The things a person can say about a target. */
export type OpinionField = "rating" | "reaction" | "review" | "character";

/**
 * Reactions go to an episode or a film; the character vote (who stood out, by TMDB person ID) to
 * an episode; ratings and reviews to all four kinds of target.
 */
export function allowsField(target: string, field: OpinionField): boolean {
  const { kind } = parseTarget(target);
  if (field === "reaction") return kind === "episode" || kind === "movie";
  if (field === "character") return kind === "episode";
  return true;
}

/** 5 stars with half steps: 0.5 to 5 (2026-10-07). */
export const isHalfStar = (n: number) =>
  Number.isFinite(n) && n >= 0.5 && n <= 5 && n * 2 === Math.round(n * 2);
/** Stars to the stored half-star count. */
export const toHalves = (stars: number) => Math.round(stars * 2);
export const fromHalves = (halves: number) => halves / 2;

/**
 * The newest change wins, per field (engineering §4). Times are when the person made the change,
 * so an offline change that arrives late does not overwrite a newer one; an equal time is the
 * same change sent again and applies harmlessly.
 */
export const wins = (storedAt: number | null, incomingAt: number) =>
  storedAt === null || incomingAt >= storedAt;

/** What is stored per target, each field with the time it last changed. */
export interface OpinionFields {
  ratingHalves: number | null;
  ratingAt: number | null;
  reaction: string | null;
  reactionAt: number | null;
  reviewText: string | null;
  reviewSpoilers: boolean;
  reviewVisibility: "private" | "friends" | "link";
  reviewAt: number | null;
  reviewCreatedAt: number | null;
  /** The character of the episode I voted for, by the actor's TMDB person ID. */
  characterId: number | null;
  characterAt: number | null;
}

/** A change to one target: only the fields that are present change. */
export interface OpinionInput {
  /** When the change was made, already corrected for the device clock (`changeTime`). */
  at: number;
  rating?: number | null | undefined;
  reaction?: Reaction | null | undefined;
  character?: number | null | undefined;
  review?:
    | {
        text: string;
        containsSpoilers: boolean;
        /** Who may read it; left out, a new review is private and an edit keeps its audience. */
        visibility?: "private" | "friends" | "link" | undefined;
      }
    | null
    | undefined;
}

/**
 * The fields a change moves, each only when it is the newest for that field. A cleared field
 * keeps its time as its tombstone; clearing a review also puts its visibility back to private,
 * so a later review never inherits a wider audience. Empty when nothing wins.
 */
export function applyOpinionChange(
  current: OpinionFields | null,
  c: OpinionInput,
): Partial<OpinionFields> {
  const patch: Partial<OpinionFields> = {};
  if (c.rating !== undefined && wins(current?.ratingAt ?? null, c.at)) {
    patch.ratingHalves = c.rating === null ? null : toHalves(c.rating);
    patch.ratingAt = c.at;
  }
  if (c.reaction !== undefined && wins(current?.reactionAt ?? null, c.at)) {
    patch.reaction = c.reaction;
    patch.reactionAt = c.at;
  }
  if (c.character !== undefined && wins(current?.characterAt ?? null, c.at)) {
    patch.characterId = c.character;
    patch.characterAt = c.at;
  }
  if (c.review !== undefined && wins(current?.reviewAt ?? null, c.at)) {
    if (c.review === null) {
      patch.reviewText = null;
      patch.reviewSpoilers = false;
      patch.reviewVisibility = "private";
    } else {
      patch.reviewText = c.review.text.trim();
      patch.reviewSpoilers = c.review.containsSpoilers;
      if ((current?.reviewText ?? null) === null) {
        patch.reviewVisibility = "private";
        patch.reviewCreatedAt = c.at;
      }
      if (c.review.visibility !== undefined) patch.reviewVisibility = c.review.visibility;
    }
    patch.reviewAt = c.at;
  }
  return patch;
}

/**
 * The time of a change on the server's clock (engineering §4): the device's offset, measured as
 * its clock when sending against the server's on arrival, is taken out. The result is never later
 * than the server's now, so a device clock that runs ahead cannot win for hours.
 */
export function changeTime(v: {
  at: number;
  sentAt?: number | undefined;
  serverNow: number;
}): number {
  const corrected = v.sentAt === undefined ? v.at : v.at + (v.serverNow - v.sentAt);
  return Math.min(corrected, v.serverNow);
}
