import { parseCsv } from "./csv.ts";
import { type EpisodeAsk, normName } from "./episodes.ts";
import { importId } from "./ids.ts";
import { emptyPending, type Lookup, type PendingResult } from "./matched.ts";
import { type DayOrder, dayOrder, parseDay, parseMoment } from "./when.ts";

/**
 * Netflix viewing activity, in either form Netflix gives it:
 *
 * - `NetflixViewingHistory.csv` (Account, a profile, Viewing activity, Download all): `Title` and
 *   `Date`, one row per title and day, the date in the account's local format.
 * - `ViewingActivity.csv` (the "Get my info" download): `Profile Name`, `Start Time` (UTC),
 *   `Duration`, `Supplemental Video Type` and `Title`, every session of every profile. Trailers
 *   and sessions under five minutes are left out, and only the chosen profile is read.
 *
 * Netflix names episodes rather than numbering them: "Show: Season 2: Name", sometimes with
 * "(Episode 4)" at the end. A title without a season part is read as a film. The first viewing of
 * each episode or film is kept.
 */

const SEASON =
  /^(?:season|series|part|volume|vol\.?|book|chapter|collection|staffel|seizoen|deel|temporada|saison|stagione|sezon)\s+(\d{1,3})$/i;
const LIMITED = /^(?:limited series|miniseries|mini-series)$/i;
const MIN_SECONDS = 5 * 60;

/** The series (or film) name and, for an episode, what Netflix says about which one. */
export interface NetflixTitle {
  show: string;
  episode: EpisodeAsk | null;
}

/** Splits a Netflix title into the series and the episode, or a film when there is no season. */
export function splitNetflixTitle(title: string): NetflixTitle {
  const parts = title.split(": ");
  for (let i = 1; i < parts.length - 1; i++) {
    const p = (parts[i] ?? "").trim();
    const n = SEASON.exec(p)?.[1];
    if (n || LIMITED.test(p)) {
      let name = parts
        .slice(i + 1)
        .join(": ")
        .trim();
      const numbered = /\((?:episode|aflevering|folge|episodio|épisode)\s+(\d{1,4})\)$/i.exec(name);
      const number = numbered ? Number(numbered[1]) : undefined;
      if (numbered) name = name.slice(0, numbered.index).trim();
      return {
        show: parts.slice(0, i).join(": ").trim(),
        episode: {
          season: n ? Number(n) : 1,
          ...(number ? { number } : {}),
          ...(name ? { name } : {}),
        },
      };
    }
  }
  return { show: title.trim(), episode: null };
}

const seconds = (d: string) => {
  const m = /^(\d+):(\d{2}):(\d{2})$/.exec(d.trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/** The profiles in a `ViewingActivity.csv`, most active first; none in the per-profile file. */
export function netflixProfiles(files: { name: string; text: string }[]): string[] {
  const count = new Map<string, number>();
  for (const f of files) {
    for (const row of parseCsv(f.text)) {
      const p = row["Profile Name"]?.trim();
      if (p) count.set(p, (count.get(p) ?? 0) + 1);
    }
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}

/** Reads either Netflix viewing-activity file; `opts.profile` picks the profile in `ViewingActivity.csv`. */
export function parseNetflix(
  files: { name: string; text: string }[],
  opts: { profile?: string | undefined; undecided?: DayOrder } = {},
): PendingResult {
  const out = emptyPending();
  const lookups = new Map<string, Lookup>();
  const first = new Map<
    string,
    { ref: string; at: number | null; day: boolean; episode?: EpisodeAsk }
  >();

  const record = (title: string, at: number | null, day: boolean) => {
    const t = splitNetflixTitle(title);
    if (!t.show) return;
    const kind = t.episode ? "tv" : "movie";
    const ref = `nf:${kind}:${normName(t.show)}`;
    if (!lookups.has(ref)) lookups.set(ref, { ref, kind, title: t.show });
    const key = t.episode
      ? `${ref}|${t.episode.season}|${t.episode.number ?? ""}|${normName(t.episode.name ?? "")}`
      : ref;
    const was = first.get(key);
    if (!was || (at !== null && (was.at === null || at < was.at))) {
      first.set(key, { ref, at, day, ...(t.episode ? { episode: t.episode } : {}) });
    }
  };

  for (const f of files) {
    const rows = parseCsv(f.text);
    const head = rows[0];
    if (!head || !("Title" in head)) continue;
    if ("Start Time" in head) {
      for (const row of rows) {
        if (opts.profile && row["Profile Name"]?.trim() !== opts.profile) continue;
        if ((row["Supplemental Video Type"] ?? "").trim()) continue;
        const s = seconds(row.Duration ?? "");
        if (s !== null && s < MIN_SECONDS) continue;
        const at = parseMoment(row["Start Time"] ?? "");
        if (at === null) {
          out.skipped.badDate++;
          continue;
        }
        record(row.Title ?? "", at, false);
      }
    } else if ("Date" in head) {
      const order = dayOrder(
        rows.map((r) => r.Date ?? ""),
        opts.undecided,
      );
      for (const row of rows) {
        const at = parseDay(row.Date ?? "", order);
        if (at === null) {
          out.skipped.badDate++;
          continue;
        }
        record(row.Title ?? "", at, true);
      }
    }
  }

  for (const [key, x] of first) {
    out.events.push({
      id: importId("netflix", key, x.at),
      ref: x.ref,
      watchedAt: x.at === null ? null : new Date(x.at).toISOString(),
      precision: x.at === null ? "unknown" : x.day ? "day" : "exact",
      ...(x.episode ? { episode: x.episode } : {}),
    });
  }
  out.lookups = [...lookups.values()];
  return out;
}
