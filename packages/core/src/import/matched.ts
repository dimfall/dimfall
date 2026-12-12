import { askKey, type EpisodeAsk } from "./episodes.ts";
import type { ImportEvent, ImportRating, ImportResult, ImportWant, Skipped } from "./trakt.ts";

/**
 * Exports that name titles instead of giving TMDB IDs (Letterboxd, IMDb, TV Time, Netflix, a CSV)
 * are read in steps: the parser returns what to look up and what to record under each reference;
 * the server finds the TMDB titles, then the episodes of the series; `applyMatches` turns the
 * answers into the same result a Trakt export gives.
 */

/** A title the server has to find in TMDB. */
export interface Lookup {
  /** The parser's own reference, used to join the answers back. */
  ref: string;
  imdb?: string;
  /** A TVDB series ID (TV Time). */
  tvdb?: number;
  /** Already a TMDB ID (a CSV that has one): no lookup needed. */
  tmdb?: number;
  title?: string;
  year?: number | null;
  kind: "movie" | "tv";
}

/** A viewing that still waits for its title (and episode) to be matched. */
export interface PendingEvent extends Omit<ImportEvent, "titleKey" | "episodeId"> {
  ref: string;
  /** Which episode of the series, in the export's own terms; none for a film. */
  episode?: EpisodeAsk;
}

/** What a name-based parser returns, before the server has matched the titles. */
export interface PendingResult {
  lookups: Lookup[];
  events: PendingEvent[];
  ratings: (Omit<ImportRating, "target" | "titleKey"> & { ref: string })[];
  watchlist: (Omit<ImportWant, "titleKey"> & { ref: string })[];
  skipped: Skipped;
}

/** A fresh set of skip counters. */
export const emptySkipped = (): Skipped => ({ noId: 0, badDate: 0, unknownKind: 0 });

/** A result with nothing in it yet. */
export const emptyPending = (): PendingResult => ({
  lookups: [],
  events: [],
  ratings: [],
  watchlist: [],
  skipped: emptySkipped(),
});

/** Titles the lookups already know (a TMDB ID in the file), so nothing is asked for them. */
export function knownMatches(lookups: Lookup[]): Map<string, string> {
  return new Map(lookups.flatMap((l) => (l.tmdb ? [[l.ref, `${l.kind}:${l.tmdb}`]] : [])));
}

/** The episodes to find per matched series, each question once. */
export function episodeAsks(
  pending: PendingResult,
  matches: Map<string, string | null>,
): Map<string, EpisodeAsk[]> {
  const out = new Map<string, Map<string, EpisodeAsk>>();
  for (const e of pending.events) {
    const k = matches.get(e.ref);
    if (!e.episode || !k?.startsWith("tv:")) continue;
    const asks = out.get(k) ?? new Map<string, EpisodeAsk>();
    asks.set(askKey(e.episode), e.episode);
    out.set(k, asks);
  }
  return new Map([...out].map(([k, asks]) => [k, [...asks.values()]]));
}

/** The key under which an episode's answer is kept: the series and the question. */
export const episodeAnswerKey = (titleKey: string, a: EpisodeAsk) => `${titleKey}|${askKey(a)}`;

/**
 * `matches` maps a reference to a TMDB title key, or null when nothing was found; `episodes` maps
 * `episodeAnswerKey` to a TMDB episode ID, or null.
 */
export function applyMatches(
  pending: PendingResult,
  matches: Map<string, string | null>,
  episodes: Map<string, number | null> = new Map(),
): ImportResult & { unmatched: number; unmatchedEpisodes: number } {
  const key = (ref: string) => matches.get(ref) ?? null;
  const events: ImportEvent[] = [];
  const ratings: ImportRating[] = [];
  const watchlist: ImportWant[] = [];
  let unmatchedEpisodes = 0;
  for (const e of pending.events) {
    const k = key(e.ref);
    if (!k) continue;
    const { ref: _ref, episode, ...rest } = e;
    if (episode) {
      // A viewing of an episode needs the episode; the series alone says too little.
      const id = k.startsWith("tv:") ? (episodes.get(episodeAnswerKey(k, episode)) ?? null) : null;
      if (id === null) {
        unmatchedEpisodes++;
        continue;
      }
      events.push({ ...rest, titleKey: k, episodeId: id });
    } else if (k.startsWith("movie:")) {
      events.push({ ...rest, titleKey: k, episodeId: null });
    }
  }
  for (const r of pending.ratings) {
    const k = key(r.ref);
    if (k) ratings.push({ target: k, titleKey: k, rating: r.rating, at: r.at });
  }
  for (const w of pending.watchlist) {
    const k = key(w.ref);
    if (k) watchlist.push({ titleKey: k, at: w.at });
  }
  const unmatched = pending.lookups.filter((l) => !key(l.ref)).length;
  return { events, ratings, watchlist, skipped: pending.skipped, unmatched, unmatchedEpisodes };
}
