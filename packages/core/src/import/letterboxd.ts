import { parseCsv } from "./csv.ts";
import { importId } from "./ids.ts";
import { emptySkipped, type Lookup, type PendingResult } from "./matched.ts";

/**
 * The Letterboxd export (Settings, Import & Export): CSV files `diary.csv`, `watched.csv`,
 * `ratings.csv` and `watchlist.csv`, with a film's name and year but no TMDB ID. Films only.
 * The diary has the day each film was watched and carries rewatches; `watched.csv` holds the rest,
 * with the day it was logged; the diary wins where both have a film.
 */

const norm = (s: string) => s.trim().toLowerCase();
const refOf = (name: string, year: string) => `lb:${norm(name)}:${year.trim()}`;
const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s.trim()) ? s.trim() : null);

function film(row: Record<string, string>) {
  const name = (row.Name ?? "").trim();
  if (!name) return null;
  const year = Number.parseInt(row.Year ?? "", 10);
  return { name, year: Number.isFinite(year) ? year : null, ref: refOf(name, row.Year ?? "") };
}

/** Reads the Letterboxd export files into lookups, viewings, ratings and the watchlist. */
export function parseLetterboxd(files: { name: string; text: string }[]): PendingResult {
  const out: PendingResult = {
    lookups: [],
    events: [],
    ratings: [],
    watchlist: [],
    skipped: emptySkipped(),
  };
  const looked = new Map<string, Lookup>();
  const lookup = (f: NonNullable<ReturnType<typeof film>>) => {
    if (!looked.has(f.ref)) {
      looked.set(f.ref, { ref: f.ref, title: f.name, year: f.year, kind: "movie" });
    }
  };
  const base = (n: string) => n.split("/").at(-1)?.toLowerCase() ?? "";
  const find = (n: string) => files.find((f) => base(f.name) === n);

  const diary = find("diary.csv");
  const withDiary = new Set<string>();
  for (const row of diary ? parseCsv(diary.text) : []) {
    const f = film(row);
    // The diary's "Watched Date" is the day it was seen; "Date" is when it was logged.
    const d = day(row["Watched Date"] ?? "") ?? day(row.Date ?? "");
    if (!f) continue;
    if (!d) {
      out.skipped.badDate++;
      continue;
    }
    lookup(f);
    withDiary.add(f.ref);
    const at = Date.parse(`${d}T12:00:00Z`);
    const uri = (row["Letterboxd URI"] ?? "").trim() || f.ref;
    out.events.push({
      id: importId("letterboxd", `${uri}|${d}`, at),
      ref: f.ref,
      watchedAt: new Date(at).toISOString(),
      precision: "day",
    });
  }

  const watched = find("watched.csv");
  for (const row of watched ? parseCsv(watched.text) : []) {
    const f = film(row);
    if (!f || withDiary.has(f.ref)) continue;
    lookup(f);
    const d = day(row.Date ?? "");
    const at = d ? Date.parse(`${d}T12:00:00Z`) : null;
    const uri = (row["Letterboxd URI"] ?? "").trim() || f.ref;
    out.events.push({
      id: importId("letterboxd", uri, at),
      ref: f.ref,
      watchedAt: at === null ? null : new Date(at).toISOString(),
      // Letterboxd only knows when it was logged, not when it was seen.
      precision: at === null ? "unknown" : "day",
    });
  }

  const ratings = find("ratings.csv");
  for (const row of ratings ? parseCsv(ratings.text) : []) {
    const f = film(row);
    const stars = Number.parseFloat(row.Rating ?? "");
    if (!f || !(stars >= 0.5 && stars <= 5) || (stars * 2) % 1 !== 0) continue;
    lookup(f);
    const d = day(row.Date ?? "");
    out.ratings.push({
      ref: f.ref,
      rating: stars,
      at: new Date(d ? Date.parse(`${d}T12:00:00Z`) : 0).toISOString(),
    });
  }

  const watchlist = find("watchlist.csv");
  for (const row of watchlist ? parseCsv(watchlist.text) : []) {
    const f = film(row);
    if (!f) continue;
    lookup(f);
    const d = day(row.Date ?? "");
    out.watchlist.push({
      ref: f.ref,
      at: new Date(d ? Date.parse(`${d}T12:00:00Z`) : 0).toISOString(),
    });
  }

  out.lookups = [...looked.values()];
  return out;
}
