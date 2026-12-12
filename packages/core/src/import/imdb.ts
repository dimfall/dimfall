import { parseCsv } from "./csv.ts";
import { importId } from "./ids.ts";
import { emptySkipped, type Lookup, type PendingResult } from "./matched.ts";

/**
 * The IMDb exports (a list's "Export", or Your Ratings): CSV with a `Const` (the IMDb ID),
 * `Title Type` and, for ratings, `Your Rating` (1 to 10) and `Date Rated`. The IMDb ID is the
 * match. A rated film counts as seen on the day it was rated; a rated series is only rated (IMDb
 * does not say which episodes). Episodes and other kinds are counted and left out.
 */

// Compared without spaces and dashes: list exports say "TV Mini Series", the ratings export
// "tvMiniSeries".
const FILM = new Set(["movie", "tvmovie", "tvspecial", "short", "video", "tvshort"]);
const SERIES = new Set(["tvseries", "tvminiseries"]);
const day = (s: string) => (/^\d{4}-\d{2}-\d{2}/.test(s.trim()) ? s.trim().slice(0, 10) : null);

function kindOf(row: Record<string, string>): "movie" | "tv" | null {
  const t = (row["Title Type"] ?? "").toLowerCase().replace(/[\s-]+/g, "");
  if (FILM.has(t)) return "movie";
  if (SERIES.has(t)) return "tv";
  return null;
}

/** Reads IMDb list and ratings exports into lookups, viewings, ratings and the watchlist. */
export function parseImdb(files: { name: string; text: string }[]): PendingResult {
  const out: PendingResult = {
    lookups: [],
    events: [],
    ratings: [],
    watchlist: [],
    skipped: emptySkipped(),
  };
  const looked = new Map<string, Lookup>();
  const lookup = (id: string, kind: "movie" | "tv") => {
    if (!looked.has(id)) looked.set(id, { ref: id, imdb: id, kind });
  };

  for (const file of files) {
    const rows = parseCsv(file.text);
    const first = rows[0];
    if (!first || !("Const" in first)) continue;
    const isRatings = "Your Rating" in first;
    for (const row of rows) {
      const id = (row.Const ?? "").trim();
      if (!/^tt\d{5,}$/.test(id)) {
        out.skipped.noId++;
        continue;
      }
      const kind = kindOf(row);
      if (!kind) {
        out.skipped.unknownKind++;
        continue;
      }
      if (isRatings) {
        const rating = Number.parseInt(row["Your Rating"] ?? "", 10);
        if (!(rating >= 1 && rating <= 10)) continue;
        lookup(id, kind);
        const d = day(row["Date Rated"] ?? "");
        const at = d ? Date.parse(`${d}T12:00:00Z`) : null;
        out.ratings.push({
          ref: id,
          rating: rating / 2,
          at: new Date(at ?? 0).toISOString(),
        });
        if (kind === "movie") {
          out.events.push({
            id: importId("imdb", id, at),
            ref: id,
            watchedAt: at === null ? null : new Date(at).toISOString(),
            // IMDb knows the day it was rated, not the time.
            precision: at === null ? "unknown" : "day",
          });
        }
      } else {
        lookup(id, kind);
        const d = day(row.Created ?? "");
        out.watchlist.push({
          ref: id,
          at: new Date(d ? Date.parse(`${d}T12:00:00Z`) : 0).toISOString(),
        });
      }
    }
  }
  out.lookups = [...looked.values()];
  return out;
}
