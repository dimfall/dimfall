import { PRODUCT_NAME } from "../brand.ts";
import { REACTIONS } from "../opinions.ts";
import { emptySkipped } from "./matched.ts";
import type {
  ImportEvent,
  ImportList,
  ImportOpinion,
  ImportRating,
  ImportResult,
  ImportStatus,
  ImportWant,
} from "./trakt.ts";

/**
 * Our own export (Account, Export): moving between instances, or from self-hosted to a public instance and
 * back. Viewings keep their IDs, so importing the same file twice adds nothing. Ratings, reactions,
 * reviews, statuses set by hand and lists come along; links, friends and comments do not. Nothing
 * needs matching: the keys are TMDB's.
 */

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): Rec[] => (Array.isArray(x) ? x.filter(isRec) : []);
const TITLE = /^(movie|tv):[1-9]\d{0,9}$/;
const iso = (ms: unknown) =>
  typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;

/** True for a file this app exported. */
export function isOwnExport(json: unknown): boolean {
  return isRec(json) && json.format === `${PRODUCT_NAME.toLowerCase()}-export`;
}

/** Reads our own export back into the same result a Trakt import gives. */
export function parseOwnExport(json: unknown): ImportResult {
  const result: ImportResult = {
    events: [],
    ratings: [],
    watchlist: [],
    skipped: emptySkipped(),
    opinions: [],
    statuses: [],
    lists: [],
  };
  if (!isOwnExport(json)) return result;
  const opinions = result.opinions as ImportOpinion[];
  const statuses = result.statuses as ImportStatus[];
  const lists = result.lists as ImportList[];
  const data = json as Rec;

  for (const e of list(data.watchEvents)) {
    if (e.deletedAt !== null && e.deletedAt !== undefined) continue;
    const titleKey = typeof e.titleKey === "string" ? e.titleKey : "";
    const episodeId = typeof e.episodeId === "number" ? e.episodeId : null;
    if (typeof e.id !== "string" || !TITLE.test(titleKey)) {
      result.skipped.noId++;
      continue;
    }
    const precision =
      e.precision === "exact" || e.precision === "day" || e.precision === "unknown"
        ? e.precision
        : "unknown";
    const watchedAt = iso(e.watchedAt);
    result.events.push({
      id: e.id,
      titleKey,
      episodeId,
      watchedAt,
      precision: watchedAt === null ? "unknown" : precision,
    } satisfies ImportEvent);
  }

  for (const o of list(data.opinions)) {
    if (typeof o.target !== "string" || typeof o.titleKey !== "string") continue;
    const reaction =
      typeof o.reaction === "string" && (REACTIONS as readonly string[]).includes(o.reaction)
        ? { value: o.reaction, at: iso(o.reactionAt) ?? new Date(0).toISOString() }
        : undefined;
    const text = typeof o.reviewText === "string" ? o.reviewText.trim() : "";
    const review = text
      ? {
          text,
          containsSpoilers: o.reviewSpoilers === true,
          // A public link does not come along: the review goes back to friends at most.
          visibility:
            o.reviewVisibility === "private" ? ("private" as const) : ("friends" as const),
          at: iso(o.reviewAt) ?? new Date(0).toISOString(),
        }
      : undefined;
    if (reaction || review) {
      opinions.push({
        target: o.target,
        titleKey: o.titleKey,
        ...(reaction ? { reaction } : {}),
        ...(review ? { review } : {}),
      });
    }
    const halves = o.ratingHalves;
    if (typeof halves !== "number" || halves < 1 || halves > 10) continue;
    if (typeof o.target !== "string" || typeof o.titleKey !== "string") continue;
    result.ratings.push({
      target: o.target,
      titleKey: o.titleKey,
      rating: halves / 2,
      at: iso(o.ratingAt) ?? new Date(0).toISOString(),
    } satisfies ImportRating);
  }

  for (const t of list(data.titles)) {
    if (t.deletedAt !== null && t.deletedAt !== undefined) continue;
    if (typeof t.titleKey !== "string" || !TITLE.test(t.titleKey)) continue;
    if (typeof t.manualStatus === "string" && t.manualStatus !== "want") {
      statuses.push({ titleKey: t.titleKey, status: t.manualStatus });
      continue;
    }
    if (t.manualStatus !== "want") continue;
    result.watchlist.push({
      titleKey: t.titleKey,
      at: iso(t.manualStatusAt) ?? new Date(0).toISOString(),
    } satisfies ImportWant);
  }

  for (const l of list(data.lists)) {
    const name = typeof l.name === "string" ? l.name.trim() : "";
    if (!name) continue;
    lists.push({
      name,
      description: typeof l.description === "string" ? l.description : "",
      items: list(l.items)
        .map((i) => i.titleKey)
        .filter((k): k is string => typeof k === "string" && TITLE.test(k)),
    });
  }
  return result;
}
