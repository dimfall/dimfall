import { z } from "zod";
import { importId } from "./ids.ts";

/**
 * The Trakt export (S3): JSON files of history, ratings and the watchlist, in the vocabulary of
 * Trakt's own API. Pure: it reads what the person gives it and returns what to record. A file is
 * recognised by its content, and anything unknown is ignored.
 */

/** One viewing, matched to a title key. */
export interface ImportEvent {
  id: string;
  titleKey: string;
  episodeId: number | null;
  /** ISO 8601 in UTC; null when the date is unknown. */
  watchedAt: string | null;
  precision: "exact" | "day" | "unknown";
}

/** A rating with the time it was given. */
export interface ImportRating {
  /** `movie:603`, `tv:1399` or `episode:63056`. */
  target: string;
  titleKey: string;
  /** Half stars, 0.5 to 5. */
  rating: number;
  at: string;
}

/** A title on the watchlist. */
export interface ImportWant {
  titleKey: string;
  at: string;
}

/** Counts of entries a parser left out, by reason. */
export interface Skipped {
  /** No TMDB ID to match on. */
  noId: number;
  badDate: number;
  unknownKind: number;
}

/** A reaction or review from our own export, each with the time it was given. */
export interface ImportOpinion {
  target: string;
  titleKey: string;
  reaction?: { value: string; at: string };
  review?: {
    text: string;
    containsSpoilers: boolean;
    visibility: "private" | "friends";
    at: string;
  };
}

/** A status set by hand (paused, stopped, ...), from our own export. */
export interface ImportStatus {
  titleKey: string;
  status: string;
}

/** A list from our own export. */
export interface ImportList {
  name: string;
  description: string;
  items: string[];
}

/** What an import records: viewings, ratings and the watchlist, plus our own export's extras. */
export interface ImportResult {
  events: ImportEvent[];
  ratings: ImportRating[];
  watchlist: ImportWant[];
  skipped: Skipped;
  /** Only our own export has these: what moving to another instance must not lose. */
  opinions?: ImportOpinion[];
  statuses?: ImportStatus[];
  lists?: ImportList[];
}

const ids = z.object({ tmdb: z.number().int().positive().optional() }).passthrough();
const movieObj = z.object({ ids }).passthrough();
const showObj = z.object({ ids }).passthrough();
const episodeObj = z.object({ ids }).passthrough();

const historyItem = z
  .object({
    id: z.number().or(z.string()),
    watched_at: z.string().optional(),
    type: z.string(),
    movie: movieObj.optional(),
    show: showObj.optional(),
    episode: episodeObj.optional(),
  })
  .passthrough();

const ratingItem = z
  .object({
    rated_at: z.string(),
    rating: z.number(),
    type: z.string(),
    movie: movieObj.optional(),
    show: showObj.optional(),
    episode: episodeObj.optional(),
  })
  .passthrough();

const watchlistItem = z
  .object({
    listed_at: z.string(),
    type: z.string(),
    movie: movieObj.optional(),
    show: showObj.optional(),
  })
  .passthrough();

const time = (s: string) => {
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
};

/** Reads the Trakt export files into viewings, ratings and the watchlist. */
export function parseTrakt(files: { name: string; json: unknown }[]): ImportResult {
  const events = new Map<string, ImportEvent>();
  const ratings: ImportRating[] = [];
  const watchlist: ImportWant[] = [];
  const skipped: Skipped = { noId: 0, badDate: 0, unknownKind: 0 };

  for (const file of files) {
    if (!Array.isArray(file.json)) continue;
    for (const raw of file.json) {
      // The first shape that fits decides what the entry is.
      const h = historyItem.safeParse(raw);
      if (
        h.success &&
        ("watched_at" in h.data || h.data.id !== undefined) &&
        !("rated_at" in h.data) &&
        !("listed_at" in h.data)
      ) {
        const e = h.data;
        if (e.type !== "movie" && e.type !== "episode") {
          skipped.unknownKind++;
          continue;
        }
        const tmdbTitle = e.type === "movie" ? e.movie?.ids.tmdb : e.show?.ids.tmdb;
        const episodeId = e.type === "episode" ? (e.episode?.ids.tmdb ?? null) : null;
        if (!tmdbTitle || (e.type === "episode" && !episodeId)) {
          skipped.noId++;
          continue;
        }
        let watchedAt: string | null = null;
        let at: number | null = null;
        if (e.watched_at !== undefined) {
          at = time(e.watched_at);
          if (at === null) {
            skipped.badDate++;
            continue;
          }
          watchedAt = new Date(at).toISOString();
        }
        const id = importId("trakt", String(e.id), at);
        events.set(id, {
          id,
          titleKey: `${e.type === "movie" ? "movie" : "tv"}:${tmdbTitle}`,
          episodeId,
          watchedAt,
          precision: watchedAt === null ? "unknown" : "exact",
        });
        continue;
      }
      const r = ratingItem.safeParse(raw);
      if (r.success) {
        const x = r.data;
        if (!Number.isInteger(x.rating) || x.rating < 1 || x.rating > 10) continue;
        const stars = x.rating / 2;
        if (x.type === "movie" && x.movie?.ids.tmdb) {
          const key = `movie:${x.movie.ids.tmdb}`;
          ratings.push({ target: key, titleKey: key, rating: stars, at: x.rated_at });
        } else if (x.type === "show" && x.show?.ids.tmdb) {
          const key = `tv:${x.show.ids.tmdb}`;
          ratings.push({ target: key, titleKey: key, rating: stars, at: x.rated_at });
        } else if (x.type === "episode" && x.episode?.ids.tmdb && x.show?.ids.tmdb) {
          ratings.push({
            target: `episode:${x.episode.ids.tmdb}`,
            titleKey: `tv:${x.show.ids.tmdb}`,
            rating: stars,
            at: x.rated_at,
          });
        }
        // Season ratings have no stable ID in the export, and are left out.
        continue;
      }
      const w = watchlistItem.safeParse(raw);
      if (w.success) {
        const x = w.data;
        if (x.type === "movie" && x.movie?.ids.tmdb) {
          watchlist.push({ titleKey: `movie:${x.movie.ids.tmdb}`, at: x.listed_at });
        } else if (x.type === "show" && x.show?.ids.tmdb) {
          watchlist.push({ titleKey: `tv:${x.show.ids.tmdb}`, at: x.listed_at });
        }
      }
    }
  }
  return { events: [...events.values()], ratings, watchlist, skipped };
}
