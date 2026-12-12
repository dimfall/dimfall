// Optimistic updates of the cached title state for marks and undo.
import type { NewEvent, OpinionChange, TitleState } from "./types.ts";

const empty = (titleKey: string): TitleState => ({
  titleKey,
  status: null,
  manualStatus: null,
  includeSpecials: false,
  watchedCount: 0,
  airedCount: 0,
  totalCount: 0,
  nextEpisodeId: null,
  lastViewingAt: null,
  items: {},
  opinions: {},
});

const itemOf = (e: NewEvent) => (e.episodeId === null ? e.titleKey : `episode:${e.episodeId}`);

/**
 * What the screen shows between the tap and the server's answer: the new viewings are counted
 * right away. The server's answer (status, next episode) replaces this when it arrives.
 */
export function withEvents(state: TitleState | undefined, events: NewEvent[]): TitleState {
  const next = structuredClone(state ?? empty(events[0]?.titleKey ?? ""));
  for (const e of events) {
    const id = itemOf(e);
    const item = next.items[id] ?? { count: 0, lastWatchedAt: null, eventIds: [] };
    if (item.eventIds.includes(e.id)) continue;
    if (item.count === 0) next.watchedCount += 1;
    item.count += 1;
    item.eventIds.push(e.id);
    if (e.watchedAt && (!item.lastWatchedAt || e.watchedAt > item.lastWatchedAt)) {
      item.lastWatchedAt = e.watchedAt;
    }
    next.items[id] = item;
  }
  if (next.status === null || next.status === "want") {
    next.status = next.totalCount === 1 && !next.nextEpisodeId ? "watched" : "watching";
  }
  return next;
}

/** The reverse, for undo: the same IDs leave the counts. */
export function withoutEvents(
  state: TitleState | undefined,
  ids: string[],
): TitleState | undefined {
  if (!state) return state;
  const next = structuredClone(state);
  const gone = new Set(ids);
  for (const [key, item] of Object.entries(next.items)) {
    const left = item.eventIds.filter((id) => !gone.has(id));
    if (left.length === item.eventIds.length) continue;
    // Events fold into viewings, so the count can only be recounted by the server; this is a
    // close estimate until its answer arrives.
    const removed = item.eventIds.length - left.length;
    item.count = Math.max(0, item.count - removed);
    item.eventIds = left;
    if (item.count === 0) {
      delete next.items[key];
      next.watchedCount = Math.max(0, next.watchedCount - 1);
    }
  }
  return next;
}

/** A rating, reaction or review shows at once; only the fields in the change move. */
export function withOpinion(state: TitleState | undefined, c: OpinionChange): TitleState {
  const next = structuredClone(state ?? empty(c.titleKey));
  const old = next.opinions[c.target] ?? {
    target: c.target,
    titleKey: c.titleKey,
    rating: null,
    reaction: null,
    character: null,
    review: null,
    updatedAt: c.at,
  };
  next.opinions[c.target] = {
    ...old,
    ...(c.rating !== undefined ? { rating: c.rating } : {}),
    ...(c.reaction !== undefined ? { reaction: c.reaction } : {}),
    ...(c.character !== undefined ? { character: c.character } : {}),
    ...(c.review !== undefined
      ? {
          review:
            c.review === null
              ? null
              : {
                  text: c.review.text.trim(),
                  containsSpoilers: c.review.containsSpoilers,
                  visibility: old.review?.visibility ?? "private",
                  createdAt: old.review?.createdAt ?? c.at,
                  updatedAt: c.at,
                },
        }
      : {}),
    updatedAt: c.at,
  };
  const now = next.opinions[c.target];
  // Like the server, a target with nothing left on it is not listed.
  if (
    now &&
    now.rating === null &&
    now.reaction === null &&
    now.character === null &&
    now.review === null
  ) {
    delete next.opinions[c.target];
  }
  return next;
}
