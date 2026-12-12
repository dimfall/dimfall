import { type EpisodeAsk, normName } from "../import/episodes.ts";
import type { EpisodeHint } from "./server.ts";

/**
 * Episodes a server numbers differently from TMDB (what real servers showed, ADR 0007). Tried only
 * for an episode TMDB does not have at that number, in this order: a double episode the server
 * split in two, a special, and (in another show) a revival TMDB keeps apart. Pure.
 */

/** An episode of the series as TMDB has it. */
export interface TmdbEpisode {
  id: number;
  season: number;
  number: number;
  /** `YYYY-MM-DD`. */
  airDate: string | null;
  /** The names in every language the catalog has; only needed for season 0. */
  names: string[];
}

/** "(2)", "Part 2", "Part 3", "Deel 2": the second half of an episode the server split. */
const LATER_HALF = /(?:\((?:2|3|ii|iii)\)|\b(?:part|pt|deel|teil|partie)\.?\s*(?:2|3|ii|iii))\s*$/i;

/** The TMDB episode on the same day, when exactly one is. */
function byAirDate(eps: TmdbEpisode[], day: string | null): TmdbEpisode | null {
  if (!day) return null;
  const hits = eps.filter((e) => e.airDate?.slice(0, 10) === day.slice(0, 10));
  return hits.length === 1 ? (hits[0] as TmdbEpisode) : null;
}

/**
 * The server has one episode more than TMDB in this season and this is its last (or its name says
 * it is a later half): it is TMDB's last episode of the season.
 */
export function splitDouble(
  ask: EpisodeAsk,
  hint: EpisodeHint,
  eps: TmdbEpisode[],
): TmdbEpisode | null {
  const season = eps.filter((e) => e.season === ask.season);
  const last = season.reduce<TmdbEpisode | null>(
    (a, e) => (!a || e.number > a.number ? e : a),
    null,
  );
  if (!last || ask.number === undefined || ask.number <= last.number) return null;
  const one = ask.number === last.number + 1;
  const count = hint.seasonCount;
  const isLast = count !== null && count === ask.number && count === last.number + 1;
  const named = LATER_HALF.test(hint.name.trim());
  // The name only counts when the server has no more than one episode too many.
  if (one && (isLast || (named && (count === null || count === last.number + 1)))) return last;
  return null;
}

/** A special: TMDB's season 0, found by the day it aired, else by its name. */
export function special(hint: EpisodeHint, eps: TmdbEpisode[]): TmdbEpisode | null {
  const zero = eps.filter((e) => e.season === 0);
  const day = byAirDate(zero, hint.airDate);
  if (day) return day;
  const wanted = normName(hint.name);
  if (!wanted) return null;
  const named = zero.filter((e) => e.names.some((n) => normName(n) === wanted));
  return named.length === 1 ? (named[0] as TmdbEpisode) : null;
}

/** An episode of a revival kept as its own show: found by the day it aired. */
export const inRevival = (hint: EpisodeHint, eps: TmdbEpisode[]): TmdbEpisode | null =>
  byAirDate(
    eps.filter((e) => e.season > 0),
    hint.airDate,
  );

/** Whether TMDB has this season at all, and has an episode at that number. */
export const tmdbHas = (ask: EpisodeAsk, eps: TmdbEpisode[]) =>
  eps.some((e) => e.season === ask.season && e.number === ask.number);

/** Whether TMDB has any episode in this season. */
export const tmdbHasSeason = (season: number, eps: TmdbEpisode[]) =>
  eps.some((e) => e.season === season);

/** The first two rules: the TMDB episode, or null (then a revival may still be it). */
export function rematchEpisode(
  ask: EpisodeAsk,
  hint: EpisodeHint,
  eps: TmdbEpisode[],
): TmdbEpisode | null {
  if (tmdbHas(ask, eps)) return null;
  return splitDouble(ask, hint, eps) ?? special(hint, eps);
}

/** Part numbers as words or Roman numerals. */
const PART_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  i: 1,
  ii: 2,
  iii: 3,
};
const PART_WORD = "(?:part|pt|deel|teil|partie)";
const PART_VALUE = String.raw`(\d+|one|two|three|four|iii|ii|i)`;
/** A trailing part marker: "(1)", "(Part Two)", "Part 1", "Pt. 2", "Deel 2", "(II)". */
const PART_MARK = new RegExp(
  String.raw`\s*(?:\(\s*(?:${PART_WORD}\.?\s*)?${PART_VALUE}\s*\)|\b${PART_WORD}\.?\s*${PART_VALUE})\s*$`,
  "i",
);
/** A name that only says a number or a file name ("Episode 3", "Aflevering 3", "s22e01"). */
const GENERIC =
  /^(?:(?:episode|ep|e|aflevering|folge|episodio|capitulo|odcinek|chapter)\s*\d{1,4}|s\d{1,3}\s*e\d{1,4}|\d{1,4})$/;

/** An episode name as numbering disputes compare it: its base and its part number, if it has one. */
export interface SettledName {
  base: string;
  part: number | null;
}

/**
 * An episode's name as numbering disputes compare it: lower case, accents and punctuation gone,
 * a trailing part marker split off as a number. Null when the name is missing or generic (it
 * settles nothing).
 */
export function settledName(name: string | null | undefined): SettledName | null {
  if (!name) return null;
  const m = PART_MARK.exec(name.trim());
  const raw = (m?.[1] ?? m?.[2] ?? "").toLowerCase();
  const part = m ? (PART_WORDS[raw] ?? Number(raw)) : null;
  const base = normName(m ? name.trim().slice(0, m.index) : name.trim());
  return base === "" || GENERIC.test(base) ? null : { base, part };
}

/** The base of a settled name (the part marker removed), or null. */
export const settleName = (name: string | null | undefined) => settledName(name)?.base ?? null;

/**
 * Whether the server's name is this TMDB name: the same base, and the same part number, or TMDB
 * has no part where the server does (two server parts of one combined TMDB episode). Never a
 * sibling with another part number.
 */
export function sameName(server: SettledName, tmdb: SettledName): boolean {
  if (server.base !== tmdb.base) return false;
  return server.part === tmdb.part || (tmdb.part === null && server.part !== null);
}

/**
 * The server's episode by its name when its number says something else (ADR 0007): TMDB has no
 * episode at that number, or the one there has another name, and exactly one other episode of the
 * season has this name. A number match whose name agrees, or a name that is missing or generic,
 * never moves. Null when numbers stay.
 */
export function byName(ask: EpisodeAsk, hint: EpisodeHint, eps: TmdbEpisode[]): TmdbEpisode | null {
  const wanted = settledName(hint.name);
  if (!wanted) return null;
  const season = eps.filter((e) => e.season === ask.season);
  if (season.length === 0) return null;
  const has = (e: TmdbEpisode) =>
    e.names.some((n) => {
      const t = settledName(n);
      return t !== null && sameName(wanted, t);
    });
  const at = season.find((e) => e.number === ask.number);
  if (at && (has(at) || at.names.every((n) => settleName(n) === null))) return null;
  const others = season.filter((e) => e !== at && has(e));
  return others.length === 1 ? (others[0] as TmdbEpisode) : null;
}

/** An episode of a revival kept as its own show, by its name when the air days do not fit: one hit only. */
export function inRevivalByName(hint: EpisodeHint, eps: TmdbEpisode[]): TmdbEpisode | null {
  const wanted = settledName(hint.name);
  if (!wanted) return null;
  const hits = eps.filter(
    (e) =>
      e.season > 0 &&
      e.names.some((n) => {
        const t = settledName(n);
        return t !== null && sameName(wanted, t);
      }),
  );
  return hits.length === 1 ? (hits[0] as TmdbEpisode) : null;
}
