// Ratings, reactions, reviews and character picks, with per-field last-change-wins for sync.

import {
  allowsField,
  applyOpinionChange,
  changeTime,
  fromHalves,
  type OpinionField,
  type OpinionTarget,
  parseTarget,
  type Reaction,
  type TitleKey,
  targetTitleKey,
} from "@dimfall/core";
import { and, asc, count, eq, gt, isNotNull } from "drizzle-orm";
import type { Catalog } from "../catalog/catalog.ts";
import type { Databases } from "../db/open.ts";
import { opinions } from "../db/schema/app.ts";
import { episodes, seasons } from "../db/schema/catalog.ts";
import { TrackingError } from "./errors.ts";

type Row = typeof opinions.$inferSelect;

/** A change from a device; only the fields present are changed. */
export interface OpinionChange {
  titleKey: TitleKey;
  /** When the person made the change (ms, device clock); the newest change wins per field. */
  at: number;
  /** The device clock when the change was sent, to take out its offset (engineering §4). */
  sentAt?: number | undefined;
  rating?: number | null | undefined;
  reaction?: Reaction | null | undefined;
  /** The character of the episode, by the actor's TMDB person ID; one of the series' cast. */
  character?: number | null | undefined;
  review?: { text: string; containsSpoilers: boolean } | null | undefined;
}

/** A stored opinion as the API returns it. */
export interface Opinion {
  target: string;
  titleKey: string;
  rating: number | null;
  reaction: Reaction | null;
  character: number | null;
  review: {
    text: string;
    containsSpoilers: boolean;
    visibility: "private" | "friends" | "link";
    createdAt: number;
    updatedAt: number;
  } | null;
  updatedAt: number;
}

/** Maps a stored row to the API shape. */
export function toOpinion(r: Row): Opinion {
  return {
    target: r.target,
    titleKey: r.titleKey,
    rating: r.ratingHalves === null ? null : fromHalves(r.ratingHalves),
    reaction: (r.reaction as Reaction | null) ?? null,
    character: r.characterId ?? null,
    review:
      r.reviewText === null
        ? null
        : {
            text: r.reviewText,
            containsSpoilers: r.reviewSpoilers,
            visibility: r.reviewVisibility,
            createdAt: r.reviewCreatedAt ?? r.reviewAt ?? r.updatedAt,
            updatedAt: r.reviewAt ?? r.updatedAt,
          },
    updatedAt: r.updatedAt,
  };
}

/** What the opinions store needs: the databases, the catalog and the change sequence. */
export interface OpinionsOptions {
  dbs: Databases;
  catalog: Catalog;
  /** The shared change sequence (sync cursors, ADR 0004). */
  nextSeq: () => number;
  now?: () => number;
}

/**
 * Ratings, reactions and reviews. Plain per-target state, not events: the newest
 * change wins per field, and a cleared field keeps its time as its tombstone.
 */
export function createOpinions(o: OpinionsOptions) {
  const app = o.dbs.appDb;
  const cat = o.dbs.catalogDb;
  const now = o.now ?? Date.now;

  /**
   * The target must exist in the catalog and belong to the title the client names. Returns the
   * season and episode numbers of an episode target.
   */
  async function check(
    target: OpinionTarget,
    titleKey: TitleKey,
    character?: number | null,
  ): Promise<{ season: number | null; episodeNumber: number | null }> {
    const own = targetTitleKey(target);
    if (own !== null && own !== titleKey) {
      throw new TrackingError("target_mismatch", "The target is not part of that title");
    }
    const title = await o.catalog.ensure(titleKey);
    if (!title) throw new TrackingError("target_not_found", "No such title");
    // A vote names someone in the series' cast, so the results only ever show its characters.
    if (typeof character === "number" && !title.cast.some((p) => p.personId === character)) {
      throw new TrackingError("field_not_allowed", "That character is not in this series' cast");
    }
    const t = parseTarget(target);
    if (t.kind === "season") {
      const found = cat
        .select({ n: seasons.number })
        .from(seasons)
        .where(and(eq(seasons.titleKey, titleKey), eq(seasons.number, t.season)))
        .get();
      if (!found) throw new TrackingError("target_not_found", "No such season");
    }
    if (t.kind === "episode") {
      const ep = cat
        .select({ titleKey: episodes.titleKey, season: episodes.season, number: episodes.number })
        .from(episodes)
        .where(eq(episodes.id, t.id))
        .get();
      if (!ep) throw new TrackingError("target_not_found", "No such episode");
      if (ep.titleKey !== titleKey) {
        throw new TrackingError("target_mismatch", "The episode is not part of that title");
      }
      return { season: ep.season, episodeNumber: ep.number };
    }
    return { season: null, episodeNumber: null };
  }

  function get(userId: string, target: string): Row | undefined {
    return app
      .select()
      .from(opinions)
      .where(and(eq(opinions.userId, userId), eq(opinions.target, target)))
      .get();
  }

  async function set(userId: string, target: OpinionTarget, change: OpinionChange) {
    const fields = (["rating", "reaction", "review", "character"] as const).filter(
      (f) => change[f] !== undefined,
    );
    for (const f of fields as OpinionField[]) {
      if (!allowsField(target, f)) {
        throw new TrackingError("field_not_allowed", `A ${f} does not fit this target`);
      }
    }
    const numbers = await check(target, change.titleKey, change.character);

    const t = now();
    const at = changeTime({ at: change.at, sentAt: change.sentAt, serverNow: t });
    app.transaction(() => {
      const row = get(userId, target);
      const patch = applyOpinionChange(row ?? null, {
        at,
        rating: change.rating,
        reaction: change.reaction,
        character: change.character,
        review: change.review,
      });
      if (!Object.keys(patch).length) return;
      const stamp = { updatedAt: t, seq: o.nextSeq() };
      if (row) {
        app
          .update(opinions)
          .set({ ...patch, ...stamp })
          .where(and(eq(opinions.userId, userId), eq(opinions.target, target)))
          .run();
      } else {
        app
          .insert(opinions)
          .values({ userId, target, titleKey: change.titleKey, ...numbers, ...patch, ...stamp })
          .run();
      }
    });
    const row = get(userId, target);
    return row
      ? toOpinion(row)
      : toOpinion({
          userId,
          target,
          titleKey: change.titleKey,
          season: null,
          episodeNumber: null,
          ratingHalves: null,
          ratingAt: null,
          reaction: null,
          reactionAt: null,
          reviewText: null,
          reviewSpoilers: false,
          reviewVisibility: "private",
          reviewAt: null,
          reviewCreatedAt: null,
          characterId: null,
          characterAt: null,
          updatedAt: t,
          seq: 0,
        });
  }

  /** Everything I said about one title and its seasons and episodes, by target. */
  function forTitle(userId: string, titleKey: string): Record<string, Opinion> {
    const rows = app
      .select()
      .from(opinions)
      .where(and(eq(opinions.userId, userId), eq(opinions.titleKey, titleKey)))
      .all();
    const out: Record<string, Opinion> = {};
    for (const r of rows) {
      const op = toOpinion(r);
      if (
        op.rating !== null ||
        op.reaction !== null ||
        op.review !== null ||
        op.character !== null
      ) {
        out[r.target] = op;
      }
    }
    return out;
  }

  /** Rows changed after the cursor, by change sequence. */
  function changesSince(userId: string, after: number, limit = 500) {
    const rows = app
      .select()
      .from(opinions)
      .where(and(eq(opinions.userId, userId), gt(opinions.seq, after)))
      .orderBy(asc(opinions.seq))
      .limit(limit)
      .all();
    return {
      rows: rows.map(toOpinion),
      cursor: rows.at(-1)?.seq ?? after,
      more: rows.length === limit,
    };
  }

  /**
   * The character votes on an episode: how many people on this instance picked each character,
   * and my own pick. Counts only, never who voted; the split shows once I voted myself, so it
   * does not steer my pick.
   */
  function characterVotes(userId: string, target: OpinionTarget) {
    const rows = app
      .select({ personId: opinions.characterId, votes: count() })
      .from(opinions)
      .where(and(eq(opinions.target, target), isNotNull(opinions.characterId)))
      .groupBy(opinions.characterId)
      .all();
    const votes = rows
      .flatMap((r) => (r.personId === null ? [] : [{ personId: r.personId, votes: r.votes }]))
      .sort((a, b) => b.votes - a.votes || a.personId - b.personId);
    const mine = get(userId, target)?.characterId ?? null;
    return {
      mine,
      total: votes.reduce((n, v) => n + v.votes, 0),
      votes: mine === null ? [] : votes,
    };
  }

  return { set, forTitle, changesSince, characterVotes };
}

export type Opinions = ReturnType<typeof createOpinions>;
