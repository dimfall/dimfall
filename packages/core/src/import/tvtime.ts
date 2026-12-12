import { parseCsv } from "./csv.ts";
import { normName } from "./episodes.ts";
import { importId } from "./ids.ts";
import { emptyPending, type Lookup, type PendingResult } from "./matched.ts";
import { parseMoment } from "./when.ts";

/**
 * The TV Time GDPR export (`gdpr-data.zip`): a set of CSVs, recognised by their columns since
 * the file names changed over the years. There is no own export to test with; the formats are
 * those of the samples in open-source importers.
 *
 * - `seen_episode*.csv`: `tv_show_name`, `episode_season_number`, `episode_number`, `created_at`.
 * - `tracking-prod-records-v2.csv`: rows by `key`: `watch-episode-…` and `rewatch-episode-…` with
 *   `s_id` (the TVDB series ID), `season_number`/`s_no`, `episode_number`/`ep_no`; and
 *   `user-series-…` with `is_followed` and `is_for_later`.
 * - `tracking-prod-records.csv`: rows by `entity_type` and `type` (`watch`, `rewatch`, `follow`):
 *   episodes with `series_id`, films with `movie_name` and `release_date`; `watch_date` in seconds.
 *
 * A series is matched by its TVDB ID where the export has one, else by name. Episodes are found by
 * season and number. The first viewing of an episode is kept once, whichever files list it;
 * rewatches are extra viewings.
 */

type Row = Record<string, string>;
const v = (row: Row, ...cols: string[]) => {
  for (const c of cols) {
    const x = row[c]?.trim();
    if (x) return x;
  }
  return "";
};
const int = (s: string) => {
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/** "The Office (US)" is "The Office"; "Doctor Who (2005)" is "Doctor Who" from 2005. */
export function cleanShowName(name: string): { title: string; year: number | null } {
  const year = /\((\d{4})\)\s*$/.exec(name);
  const title = name.replace(/\((\d{4}|[A-Z]{2,3})\)\s*$/, "").trim();
  return { title: title || name.trim(), year: year ? Number(year[1]) : null };
}

/** The first column of `cols` that holds a readable time. */
const firstTime = (row: Row, ...cols: string[]) => {
  for (const c of cols) {
    const t = parseMoment(row[c] ?? "");
    if (t !== null) return t;
  }
  return null;
};

/** Reads the TV Time CSVs into lookups, viewings and the watchlist. */
export function parseTvTime(files: { name: string; text: string }[]): PendingResult {
  const out = emptyPending();
  const tables = files.map((f) => parseCsv(f.text)).filter((rows) => rows.length > 0);
  const has = (rows: Row[], col: string) => col in (rows[0] as Row);

  // Every name the export pairs with a TVDB ID, so rows that only name a series find the ID.
  const tvdbByName = new Map<string, number>();
  for (const rows of tables) {
    for (const row of rows) {
      const id = int(v(row, "s_id", "series_id"));
      const name = v(row, "series_name", "tv_show_name");
      if (id && name) tvdbByName.set(normName(name), id);
    }
  }

  const lookups = new Map<string, Lookup>();
  const series = (name: string, tvdb: number | null): string | null => {
    const id = tvdb || tvdbByName.get(normName(name)) || null;
    if (!id && !name) return null;
    const ref = id ? `tvt:tvdb:${id}` : `tvt:name:${normName(name)}`;
    if (!lookups.has(ref)) {
      const clean = name ? cleanShowName(name) : null;
      lookups.set(ref, {
        ref,
        kind: "tv",
        ...(id ? { tvdb: id } : {}),
        ...(clean ? { title: clean.title, year: clean.year } : {}),
      });
    }
    return ref;
  };
  const film = (name: string, release: string): string | null => {
    if (!name) return null;
    const year = /^(\d{4})/.exec(release)?.[1];
    const y = year && year !== "0000" ? Number(year) : null;
    const ref = `tvt:movie:${normName(name)}:${y ?? ""}`;
    if (!lookups.has(ref)) lookups.set(ref, { ref, kind: "movie", title: name, year: y });
    return ref;
  };

  // The first viewing per episode or film (the earliest date wins); rewatches each count.
  const first = new Map<string, { ref: string; at: number | null; s?: number; e?: number }>();
  const rewatches: { key: string; ref: string; at: number | null; s?: number; e?: number }[] = [];
  const seen = (
    key: string,
    ref: string,
    at: number | null,
    rewatch: boolean,
    ep?: { s: number; e: number },
  ) => {
    const item = { ref, at, ...(ep ? { s: ep.s, e: ep.e } : {}) };
    if (rewatch) {
      rewatches.push({ key, ...item });
      return;
    }
    const was = first.get(key);
    if (!was || (at !== null && (was.at === null || at < was.at))) first.set(key, item);
  };
  const episode = (row: Row, ref: string, at: number | null, rewatch: boolean) => {
    const s = int(v(row, "season_number", "s_no", "episode_season_number"));
    const e = int(v(row, "episode_number", "ep_no"));
    if (s === null || e === null) {
      out.skipped.unknownKind++;
      return;
    }
    seen(`${ref}|${s}|${e}`, ref, at, rewatch, { s, e });
  };
  const want = new Set<string>();

  for (const rows of tables) {
    if (has(rows, "key")) {
      // tracking-prod-records-v2.csv
      for (const row of rows) {
        const key = v(row, "key");
        const isRewatch = key.startsWith("rewatch-episode-");
        if (key.startsWith("watch-episode-") || isRewatch) {
          const ref = series(v(row, "series_name"), int(v(row, "s_id")));
          if (!ref) {
            out.skipped.noId++;
            continue;
          }
          episode(row, ref, firstTime(row, "watch_date", "created_at", "updated_at"), isRewatch);
        } else if (key.startsWith("watch-movie-") || key.startsWith("rewatch-movie-")) {
          const ref = film(v(row, "movie_name"), v(row, "release_date"));
          if (!ref) {
            out.skipped.noId++;
            continue;
          }
          const at = firstTime(row, "watch_date", "created_at", "updated_at");
          seen(ref, ref, at, key.startsWith("rewatch-"));
        } else if (key.startsWith("user-series-")) {
          const followed = v(row, "is_followed") === "true" || v(row, "is_for_later") === "true";
          const id = int(v(row, "s_id"));
          if (followed && id) {
            const ref = series(v(row, "series_name"), id);
            if (ref) want.add(ref);
          }
        }
      }
    } else if (has(rows, "entity_type")) {
      // tracking-prod-records.csv
      for (const row of rows) {
        const type = v(row, "type");
        const entity = v(row, "entity_type");
        const watched = type === "watch" || type === "rewatch";
        if (entity === "episode" && watched) {
          const ref = series(v(row, "series_name"), int(v(row, "series_id")));
          if (!ref) {
            out.skipped.noId++;
            continue;
          }
          episode(row, ref, firstTime(row, "watch_date", "created_at"), type === "rewatch");
        } else if (entity === "movie") {
          const ref = film(v(row, "movie_name"), v(row, "release_date"));
          if (!ref) continue;
          if (watched) {
            seen(
              ref,
              ref,
              firstTime(row, "watch_date", "updated_at", "created_at"),
              type === "rewatch",
            );
          } else if (type === "follow") want.add(ref);
        } else if ((entity === "series" || entity === "show") && type === "follow") {
          const ref = series(v(row, "series_name"), int(v(row, "series_id")));
          if (ref) want.add(ref);
        }
      }
    } else if (has(rows, "tv_show_name") && has(rows, "episode_season_number")) {
      // seen_episode.csv
      for (const row of rows) {
        const ref = series(v(row, "tv_show_name"), null);
        if (!ref) {
          out.skipped.noId++;
          continue;
        }
        episode(row, ref, firstTime(row, "created_at", "updated_at"), false);
      }
    }
  }

  const toEvent = (
    key: string,
    x: { ref: string; at: number | null; s?: number; e?: number },
    again: boolean,
  ) => ({
    id: importId("tvtime", again ? `${key}|again` : key, x.at),
    ref: x.ref,
    watchedAt: x.at === null ? null : new Date(x.at).toISOString(),
    precision: x.at === null ? ("unknown" as const) : ("exact" as const),
    ...(x.s !== undefined && x.e !== undefined ? { episode: { season: x.s, number: x.e } } : {}),
  });
  for (const [key, x] of first) out.events.push(toEvent(key, x, false));
  for (const x of rewatches) out.events.push(toEvent(x.key, x, true));
  for (const ref of want) out.watchlist.push({ ref, at: new Date(0).toISOString() });
  out.lookups = [...lookups.values()];
  return out;
}
