import { parseCsv } from "./csv.ts";
import { normName } from "./episodes.ts";
import { importId } from "./ids.ts";
import { emptyPending, type Lookup, type PendingResult } from "./matched.ts";
import { type DayOrder, dayOrder, parseDay } from "./when.ts";

/**
 * Any CSV, with the person saying which column is what: the way in for exports that
 * have no importer of their own (Serializd, JustWatch, a spreadsheet). Only a title column
 * is needed; IMDb or TMDB IDs make the match exact; a season and episode make a row an episode.
 */

/** What a column of a generic CSV can be mapped to. */
export const GENERIC_FIELDS = [
  "title",
  "year",
  "kind",
  "imdb",
  "tmdb",
  "season",
  "episode",
  "date",
  "rating",
] as const;
export type GenericField = (typeof GENERIC_FIELDS)[number];

/** How the person mapped a CSV's columns, and what its rows are. */
export interface GenericMapping {
  /** A column per field; a field without one is not used. */
  columns: Partial<Record<GenericField, string>>;
  /** What the rows are: viewings, or titles to watch. */
  rows: "watched" | "watchlist";
  /** Films or series when there is no kind column, or "auto" to tell from the row. */
  kind: "movie" | "tv" | "auto";
  /** The top of the rating scale in the file: 5, 10 or 100. */
  ratingScale: 5 | 10 | 100;
}

const GUESS: Record<GenericField, RegExp> = {
  title: /^(title|name|movie|film|show|series|series name|show name|movie name|original title)$/i,
  year: /^(year|release year|released|release date|first air date)$/i,
  kind: /^(type|kind|media type|media|category|title type)$/i,
  imdb: /^(imdb|imdb id|imdb_id|imdbid|const|tconst)$/i,
  tmdb: /^(tmdb|tmdb id|tmdb_id|tmdbid)$/i,
  season: /^(season|season number|season_number|s)$/i,
  episode: /^(episode|episode number|episode_number|ep|e)$/i,
  date: /^(date|watched|watched at|watched_at|watched date|watched on|date watched|seen|seen on|date seen|last watched|watch date|viewed|date rated|added)$/i,
  rating: /^(rating|my rating|your rating|score|stars|user rating|user_rating)$/i,
};

/** The header and the first rows of a CSV, for the column picker. */
export function csvPreview(text: string, rows = 3): { columns: string[]; sample: string[][] } {
  const all = parseCsv(text);
  const columns = Object.keys(all[0] ?? {});
  return { columns, sample: all.slice(0, rows).map((r) => columns.map((c) => r[c] ?? "")) };
}

/** A first guess at the mapping from the column names, which the person can change. */
export function guessMapping(columns: string[], text?: string): GenericMapping {
  const picked: Partial<Record<GenericField, string>> = {};
  for (const f of GENERIC_FIELDS) {
    const hit = columns.find((c) => GUESS[f].test(c.trim()) && !Object.values(picked).includes(c));
    if (hit) picked[f] = hit;
  }
  let ratingScale: GenericMapping["ratingScale"] = 10;
  if (picked.rating && text) {
    const top = Math.max(
      0,
      ...parseCsv(text).map((r) => Number.parseFloat(r[picked.rating as string] ?? "") || 0),
    );
    ratingScale = top > 10 ? 100 : top > 5 ? 10 : 5;
  }
  return { columns: picked, rows: "watched", kind: "auto", ratingScale };
}

const kindOf = (value: string, fallback: "movie" | "tv" | null): "movie" | "tv" | null => {
  const v = value.trim().toLowerCase();
  if (/(^|\b)(tv|show|series|serie|episode|anime|miniseries)/.test(v)) return "tv";
  if (/(^|\b)(movie|film|feature|documentary|short)/.test(v)) return "movie";
  return fallback;
};

/** `undecided`: the day order of the person's locale, for a file whose dates do not tell. */
export function parseGeneric(
  text: string,
  map: GenericMapping,
  opts: { undecided?: DayOrder } = {},
): PendingResult {
  const out = emptyPending();
  const rows = parseCsv(text);
  const col = (row: Record<string, string>, f: GenericField) =>
    map.columns[f] ? (row[map.columns[f] as string] ?? "").trim() : "";
  const order = map.columns.date
    ? dayOrder(
        rows.map((r) => col(r, "date")),
        opts.undecided,
      )
    : "mdy";
  const lookups = new Map<string, Lookup>();
  const seen = new Set<string>();

  rows.forEach((row, i) => {
    const title = col(row, "title");
    const imdb = /^tt\d{5,10}$/.exec(col(row, "imdb"))?.[0];
    const tmdb = Number.parseInt(col(row, "tmdb"), 10);
    const season = Number.parseInt(col(row, "season"), 10);
    const number = Number.parseInt(col(row, "episode"), 10);
    const isEpisode = Number.isInteger(season) && Number.isInteger(number) && number > 0;
    const fallback = map.kind === "auto" ? (isEpisode ? "tv" : null) : map.kind;
    const kind = map.columns.kind ? kindOf(col(row, "kind"), fallback) : (fallback ?? "movie");
    if (!kind) {
      out.skipped.unknownKind++;
      return;
    }
    if (!title && !imdb && !(tmdb > 0)) {
      out.skipped.noId++;
      return;
    }
    const yearRaw = /(\d{4})/.exec(col(row, "year"))?.[1];
    const year = yearRaw ? Number(yearRaw) : null;
    const ref =
      tmdb > 0
        ? `csv:${kind}:tmdb:${tmdb}`
        : imdb
          ? `csv:imdb:${imdb}`
          : `csv:${kind}:${normName(title)}:${year ?? ""}`;
    if (!lookups.has(ref)) {
      lookups.set(ref, {
        ref,
        kind,
        ...(tmdb > 0 ? { tmdb } : {}),
        ...(imdb ? { imdb } : {}),
        ...(title ? { title } : {}),
        year,
      });
    }

    const rawDate = map.columns.date ? col(row, "date") : "";
    const at = rawDate ? parseDay(rawDate, order) : null;
    const when = new Date(at ?? 0).toISOString();
    if (map.rows === "watchlist") {
      out.watchlist.push({ ref, at: when });
      return;
    }
    // A date that is there but cannot be read is not an undated viewing: count it, so it is told.
    if (rawDate && at === null) {
      out.skipped.badDate++;
      return;
    }
    const rating = Number.parseFloat(col(row, "rating").replace(",", "."));
    if (rating > 0) {
      // To half stars on a five-star scale.
      const stars = Math.round((rating / map.ratingScale) * 5 * 2) / 2;
      if (stars >= 0.5 && stars <= 5) out.ratings.push({ ref, rating: stars, at: when });
    }
    if (kind === "tv" && !isEpisode) return;
    const key = isEpisode ? `${ref}|${season}|${number}|${at ?? i}` : `${ref}|${at ?? i}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.events.push({
      id: importId("csv", key, at),
      ref,
      watchedAt: at === null ? null : new Date(at).toISOString(),
      precision: at === null ? "unknown" : "day",
      ...(isEpisode ? { episode: { season, number } } : {}),
    });
  });

  out.lookups = [...lookups.values()];
  return out;
}
