import type { ShowState } from "../catalog.ts";

/**
 * Tracking rules (ADR 0004, ADR 0017). Pure functions: the server uses them to keep the
 * derived tables, the web app to update the screen before the server answers.
 */

/** How exactly a viewing's time is known: to the minute, to the day, or not at all. */
export type Precision = "exact" | "day" | "unknown";

/** Used when TMDB has no runtime; events made with them are marked as estimated. */
export const DEFAULT_EPISODE_MINUTES = 45;
export const DEFAULT_FILM_MINUTES = 100;

/** The fields of a watch event these rules need. `itemId` is `episode:<id>` or a film's title key. */
export interface EventLike {
  id: string;
  itemId: string;
  /** Milliseconds UTC; null when the date is unknown. */
  watchedAt: number | null;
  precision: Precision;
  deletedAt: number | null;
}

/** One watching of an item, folded from the events that made it. */
export interface Viewing {
  itemId: string;
  /** The events folded into this viewing, earliest first. */
  eventIds: string[];
  watchedAt: number | null;
  precision: Precision;
  /** 1 for the first viewing, 2 for the first rewatch, … */
  rewatchNo: number;
}

/** Two marks of the same item this close together are one viewing (ADR 0004). */
export const DEDUP_WINDOW_MS = 6 * 3_600_000;

/**
 * Folds events into viewings per item. Unknown-date events of one item are one viewing and come
 * first; dated events within six hours of the first event of a fold join it. The result does not
 * depend on the order the events arrive in.
 */
export function viewings(events: EventLike[]): Map<string, Viewing[]> {
  const byItem = new Map<string, EventLike[]>();
  for (const e of events) {
    if (e.deletedAt !== null) continue;
    const list = byItem.get(e.itemId) ?? [];
    list.push(e);
    byItem.set(e.itemId, list);
  }
  const out = new Map<string, Viewing[]>();
  for (const [itemId, list] of byItem) {
    // Most items were seen once: one viewing, without sorting (statistics fold years of them).
    const only = list.length === 1 ? list[0] : undefined;
    if (only) {
      const known = only.watchedAt !== null;
      out.set(itemId, [
        {
          itemId,
          eventIds: [only.id],
          watchedAt: only.watchedAt,
          precision: known ? only.precision : "unknown",
          rewatchNo: 1,
        },
      ]);
      continue;
    }
    const unknown = list
      .filter((e) => e.watchedAt === null)
      .sort((a, b) => a.id.localeCompare(b.id));
    const dated = list
      .filter((e) => e.watchedAt !== null)
      .sort(
        (a, b) => (a.watchedAt as number) - (b.watchedAt as number) || a.id.localeCompare(b.id),
      );
    const result: Viewing[] = [];
    if (unknown.length) {
      result.push({
        itemId,
        eventIds: unknown.map((e) => e.id),
        watchedAt: null,
        precision: "unknown",
        rewatchNo: 0,
      });
    }
    let current: Viewing | undefined;
    // The window is measured from the first event of a fold, whatever time the fold shows.
    let anchor = 0;
    for (const e of dated) {
      const at = e.watchedAt as number;
      if (current && at - anchor < DEDUP_WINDOW_MS) {
        current.eventIds.push(e.id);
        // An exact time beats a day-precision guess, and is the time the viewing shows.
        if (current.precision !== "exact" && e.precision === "exact") {
          current.precision = "exact";
          current.watchedAt = at;
        }
        continue;
      }
      anchor = at;
      current = { itemId, eventIds: [e.id], watchedAt: at, precision: e.precision, rewatchNo: 0 };
      result.push(current);
    }
    result.forEach((v, i) => {
      v.rewatchNo = i + 1;
    });
    out.set(itemId, result);
  }
  return out;
}

/** The latest known viewing time in the list, or null. */
export function lastViewingAt(list: Viewing[] | undefined): number | null {
  let last: number | null = null;
  for (const v of list ?? [])
    if (v.watchedAt !== null && (last === null || v.watchedAt > last)) last = v.watchedAt;
  return last;
}

/** An episode of a series in our catalog. */
export interface CatalogEpisode {
  id: number;
  season: number;
  number: number;
  airDate: string | null;
}

export interface ProgressOptions {
  /** ISO date in the user's time zone. */
  today: string;
  /** Specials (season 0) count toward progress only when switched on per series. */
  includeSpecials?: boolean;
}

/** How far someone is through a series. */
export interface Progress {
  /** Counted episodes that have aired. */
  aired: number;
  /** Counted episodes watched (aired or not: a premiere seen early still counts). */
  watched: number;
  /** All counted episodes, aired or not. */
  total: number;
  /** Counted episodes aired or watched: what "watched of" counts against, never below watched. */
  reached: number;
  /** The next episode to watch: the first aired, unwatched one after the furthest watched. */
  next: CatalogEpisode | null;
  /** When everything aired is watched: the next one to air, if known. */
  nextAiring: CatalogEpisode | null;
}

const byOrder = (a: CatalogEpisode, b: CatalogEpisode) =>
  a.season - b.season || a.number - b.number;
const hasAired = (e: CatalogEpisode, today: string) => e.airDate !== null && e.airDate <= today;

function counted(episodes: CatalogEpisode[], includeSpecials = false) {
  return episodes.filter((e) => includeSpecials || e.season !== 0).sort(byOrder);
}

/** Counts aired and watched episodes and finds the next one to watch. */
export function progress(
  episodes: CatalogEpisode[],
  watched: Set<number>,
  o: ProgressOptions,
): Progress {
  const list = counted(episodes, o.includeSpecials);
  const aired = list.filter((e) => hasAired(e, o.today));
  let furthest = -1;
  list.forEach((e, i) => {
    if (watched.has(e.id)) furthest = i;
  });
  const after = list.slice(furthest + 1).filter((e) => !watched.has(e.id));
  const next = after.find((e) => hasAired(e, o.today)) ?? null;
  const nextAiring = next
    ? null
    : (after.find((e) => !hasAired(e, o.today) && e.airDate !== null) ?? null);
  return {
    aired: aired.length,
    watched: list.filter((e) => watched.has(e.id)).length,
    total: list.length,
    reached: list.filter((e) => hasAired(e, o.today) || watched.has(e.id)).length,
    next,
    nextAiring,
  };
}

/** The status of a series for one person. */
export type SeriesStatus = "want" | "watching" | "up_to_date" | "completed" | "paused" | "stopped";
export type FilmStatus = "want" | "watched";

/** A status the person set by hand. */
export interface ManualStatus<S> {
  status: S;
  /** When the user set it (ms UTC). */
  at: number;
}

/** What `seriesStatus` decides from. */
export interface SeriesStatusInput {
  progress: Progress;
  showState: ShowState;
  /** The latest watch date (null when there are only undated viewings or none). */
  lastViewingAt: number | null;
  /**
   * When the latest still-valid mark was made (its creation time, not the date it carries). A
   * status the user set later than this wins; a catch-up dated in the past still ends it.
   */
  lastMarkedAt: number | null;
  manual: ManualStatus<SeriesStatus> | null;
  now: number;
  /** Months without viewing before "watching" turns into "stopped"; 0 switches it off. */
  stoppedAfterMonths: number;
}

const MONTH_MS = 30 * 24 * 3_600_000;

/**
 * A status the user set wins until they watch something after setting it; then progress decides
 * again. "Want to watch" ends with the first viewing. Null means the series is not tracked.
 */
export function seriesStatus(i: SeriesStatusInput): SeriesStatus | null {
  const watchedAny = i.progress.watched > 0 || i.lastMarkedAt !== null;
  if (i.manual) {
    // "Want to watch" means not started: any viewing ends it.
    if (i.manual.status === "want") {
      if (!watchedAny) return "want";
    } else if (i.lastMarkedAt === null || i.manual.at > i.lastMarkedAt) {
      return i.manual.status;
    }
  }
  if (!watchedAny) return null;
  const allAiredWatched = i.progress.next === null && i.progress.watched > 0;
  if (allAiredWatched) {
    return i.showState === "ended" || i.showState === "cancelled" ? "completed" : "up_to_date";
  }
  // Idle since the latest of: the last viewing, the last mark made (a catch-up entered today is
  // activity, whatever dates it carries), and the next episode's air date (a new season after a
  // long break is a reason to come back, not a sign of having stopped).
  const nextAired = i.progress.next?.airDate ? dayToMs(i.progress.next.airDate) : 0;
  const idleSince = Math.max(i.lastViewingAt ?? 0, i.lastMarkedAt ?? 0, nextAired) || null;
  if (
    i.stoppedAfterMonths > 0 &&
    idleSince !== null &&
    i.now - idleSince > i.stoppedAfterMonths * MONTH_MS
  ) {
    return "stopped";
  }
  return "watching";
}

/** Noon UTC of an ISO date: a stable instant for day-precision dates. */
export function dayToMs(isoDay: string): number {
  const [y, m, d] = isoDay.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d, 12);
}

/** A film is watched once it has a viewing; otherwise only a manual status counts. */
export function filmStatus(i: {
  viewings: number;
  manual: ManualStatus<FilmStatus> | null;
}): FilmStatus | null {
  if (i.viewings > 0) return "watched";
  return i.manual?.status ?? null;
}

/** What a person marked as watched. */
export type Mark =
  | { kind: "episode"; episodeId: number }
  | { kind: "season"; season: number }
  | { kind: "series" }
  | { kind: "upTo"; episodeId: number };

/**
 * The episodes one mark stands for (ADR 0017). A single episode is always marked (a rewatch if it
 * was watched); season, series and "up to here" add only aired episodes not yet watched.
 */
export function expandMark(
  mark: Mark,
  episodes: CatalogEpisode[],
  watched: Set<number>,
  today: string,
  o: { includeSpecials?: boolean } = {},
): number[] {
  if (mark.kind === "episode")
    return episodes.some((e) => e.id === mark.episodeId) ? [mark.episodeId] : [];
  const fresh = (e: CatalogEpisode) => hasAired(e, today) && !watched.has(e.id);
  if (mark.kind === "season") {
    return episodes
      .filter((e) => e.season === mark.season && fresh(e))
      .sort(byOrder)
      .map((e) => e.id);
  }
  if (mark.kind === "series")
    return counted(episodes, o.includeSpecials)
      .filter(fresh)
      .map((e) => e.id);
  const target = episodes.find((e) => e.id === mark.episodeId);
  if (!target) return [];
  const list = counted(episodes, o.includeSpecials || target.season === 0);
  const end = list.indexOf(target);
  const before = list.slice(0, end).filter(fresh);
  return [...before.map((e) => e.id), ...(watched.has(target.id) ? [] : [target.id])];
}

/** How a catch-up dates the episodes it marks. */
export type CatchUpDating =
  | { mode: "unknown" }
  | { mode: "airDates" }
  | { mode: "spread"; from: number; to: number };

/** An episode to record with its date. */
export interface DatedMark {
  episodeId: number;
  watchedAt: number | null;
  precision: Precision;
}

/** Dates for a catch-up: unknown, the air dates, or spread evenly over a period. */
export function catchUp(episodes: CatalogEpisode[], dating: CatchUpDating): DatedMark[] {
  const list = [...episodes].sort(byOrder);
  if (dating.mode === "unknown") {
    return list.map((e) => ({ episodeId: e.id, watchedAt: null, precision: "unknown" }));
  }
  if (dating.mode === "airDates") {
    return list.map((e) => {
      if (!e.airDate) return { episodeId: e.id, watchedAt: null, precision: "unknown" };
      return { episodeId: e.id, watchedAt: dayToMs(e.airDate), precision: "day" };
    });
  }
  const { from, to } = dating;
  if (list.length === 1)
    return [{ episodeId: (list[0] as CatalogEpisode).id, watchedAt: to, precision: "day" }];
  const step = (to - from) / (list.length - 1);
  return list.map((e, i) => ({
    episodeId: e.id,
    watchedAt: Math.round(from + i * step),
    precision: "day",
  }));
}

/** The fields `upNext` reads from a series. */
export interface UpNextCandidate {
  titleKey: string;
  status: SeriesStatus | null;
  next: { id: number } | null;
  lastViewingAt: number | null;
}

/**
 * Up Next: series being watched (or up to date with a new episode out)
 * that have an aired next episode, most recently watched first.
 */
export function upNext<T extends UpNextCandidate>(list: T[]): T[] {
  return list
    .filter((x) => x.next !== null && (x.status === "watching" || x.status === "up_to_date"))
    .sort(
      (a, b) =>
        (b.lastViewingAt ?? 0) - (a.lastViewingAt ?? 0) || a.titleKey.localeCompare(b.titleKey),
    );
}
