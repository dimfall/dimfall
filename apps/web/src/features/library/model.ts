// The logic of the Library screen, without any React: filters, counts, ranges and what a batch marks.
import { type CatalogEpisode, expandMark, progress } from "@dimfall/core";
import type { Library, TitleState, TitleView } from "../tracking/types.ts";

/** One title of the library. */
export type Item = Library["items"][number];

/** Statuses in the order they are listed. */
export const ORDER = [
  "watching",
  "up_to_date",
  "want",
  "paused",
  "stopped",
  "completed",
  "watched",
];

/** What the list is narrowed to. An empty string means no filter. */
export interface Filter {
  status: string;
  type: "" | "movie" | "tv";
  /** The keys on the chosen list, or null when no list is chosen. */
  members: ReadonlySet<string> | null;
}

export function filterItems(items: Item[], f: Filter): Item[] {
  return items.filter(
    (i) =>
      (!f.status || i.status === f.status) &&
      (!f.type || i.kind === f.type) &&
      (!f.members || f.members.has(i.key)),
  );
}

/** Each status with how many titles it holds; an empty one is left out unless it is chosen. */
export function statusCounts(items: Item[], chosen: string) {
  return ORDER.map((st) => ({ st, n: items.filter((i) => i.status === st).length })).filter(
    (c) => c.n > 0 || c.st === chosen,
  );
}

/** The keys from the anchor to the target, both included, in the order shown. */
export function rangeKeys(keys: string[], anchor: string | null, target: string): string[] {
  const to = keys.indexOf(target);
  if (to < 0) return [];
  const from = anchor === null ? -1 : keys.indexOf(anchor);
  if (from < 0) return [target];
  return keys.slice(Math.min(from, to), Math.max(from, to) + 1);
}

export function catalog(view: TitleView): CatalogEpisode[] {
  return view.seasons.flatMap((s) =>
    s.episodes.map((e) => ({ id: e.id, season: s.number, number: e.number, airDate: e.airDate })),
  );
}

export function watchedIds(state: TitleState | undefined): Set<number> {
  return new Set(
    Object.entries(state?.items ?? {})
      .filter(([k, v]) => k.startsWith("episode:") && v.count > 0)
      .map(([k]) => Number(k.slice(8))),
  );
}

/** One viewing a mark would add. */
export interface Planned {
  titleKey: string;
  episodeId: number | null;
}

/** Whether there can be anything left to mark, judged from the list alone (no details needed). */
export const mayMark = (i: Item) =>
  i.kind === "movie"
    ? i.watchedCount === 0
    : i.airedCount > 0 && i.watchedCount < Math.max(i.totalCount, i.airedCount);

/** A series needs my watch state to know what is left; a film only needs its release date. */
export const needsState = (i: Item) => i.kind === "tv";

/**
 * What marking this title would add: every aired episode not yet watched (specials only when the
 * title counts them), or the film when it is out and unwatched.
 */
export function planTitle(
  item: Item,
  view: TitleView,
  state: TitleState | undefined,
  today: string,
): Planned[] {
  if (item.kind === "movie") {
    const out = view.firstDate !== null && view.firstDate <= today;
    const seen = item.watchedCount > 0 || (state?.items[item.key]?.count ?? 0) > 0;
    return out && !seen ? [{ titleKey: item.key, episodeId: null }] : [];
  }
  return expandMark({ kind: "series" }, catalog(view), watchedIds(state), today, {
    includeSpecials: state?.includeSpecials ?? false,
  }).map((episodeId) => ({ titleKey: item.key, episodeId }));
}

/** The next aired episodes not yet watched, at most `count`. */
export function nextEpisodes(
  view: TitleView,
  state: TitleState | undefined,
  today: string,
  count = 3,
) {
  const episodes = catalog(view);
  const watched = watchedIds(state);
  const includeSpecials = state?.includeSpecials ?? false;
  const next = progress(episodes, watched, { today, includeSpecials }).next;
  if (!next) return [];
  const byId = new Map(view.seasons.flatMap((s) => s.episodes.map((e) => [e.id, e] as const)));
  const ordered = expandMark({ kind: "series" }, episodes, watched, today, { includeSpecials });
  return ordered
    .slice(ordered.indexOf(next.id))
    .slice(0, count)
    .map((id) => {
      const season = episodes.find((e) => e.id === id)?.season ?? 0;
      const e = byId.get(id) as TitleView["seasons"][number]["episodes"][number];
      return { id, season, number: e.number, name: e.name };
    });
}

/** The status changes a person can make on a title (the rest follows from viewings). */
export function statusChoices(
  kind: "movie" | "tv",
  status: string | null,
): ("unwant" | "resume" | "pause" | "stop")[] {
  if (status === "want") return ["unwant"];
  if (status === "paused" || status === "stopped") return ["resume"];
  return kind === "tv" && status !== null && status !== "completed" ? ["pause", "stop"] : [];
}

export const choiceValue = {
  unwant: null,
  resume: null,
  pause: "paused",
  stop: "stopped",
} as const;

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
