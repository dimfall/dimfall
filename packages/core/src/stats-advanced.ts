/**
 * The Advanced view of Statistics: filters on the rows, and the extra insights. Pure, like
 * `summarize`: the server gathers the rows and the few catalog facts these need.
 */
import { type Period, type StatPerson, type StatRow, summarize } from "./stats.ts";

export interface StatFilter {
  kind?: "movie" | "tv" | undefined;
  /** Raw source names (`manual`, `jellyfin`, ...); a row matches any of them. */
  sources?: string[] | undefined;
  /** TMDB genre IDs; a row matches any of them. */
  genres?: number[] | undefined;
  networks?: string[] | undefined;
  /** The title's original language. */
  language?: string | undefined;
  /** A friend's user ID: viewings watched together with them. */
  withId?: string | undefined;
  /** False leaves rewatches out. Default true. */
  rewatches?: boolean | undefined;
}

const DAY_MS = 86_400_000;
const SOURCES_SHOWN = 5;
const SESSION_GAP_MS = 30 * 60_000;
const SESSIONS_SHOWN = 5;
const VS_SHOWN = 3;
const CREW_SHOWN = 10;
const REWATCHED_SHOWN = 5;
/** A period this many days or shorter is charted per day instead of per month. */
export const PER_DAY_MAX_DAYS = 62;

/** Rows without a source were marked by hand. */
export const sourceOf = (r: StatRow) => r.source ?? "manual";

/** Everything except the period; the period is applied by `summarize` and the insights. */
export function filterRows(rows: StatRow[], f: StatFilter): StatRow[] {
  const sources = f.sources?.length ? new Set(f.sources) : null;
  const genres = f.genres?.length ? new Set(f.genres) : null;
  const networks = f.networks?.length ? new Set(f.networks) : null;
  if (!f.kind && !sources && !genres && !networks && !f.language && !f.withId) {
    return f.rewatches === false ? rows.filter((r) => !r.rewatch) : rows;
  }
  return rows.filter(
    (r) =>
      (!f.kind || r.kind === f.kind) &&
      (!sources || sources.has(sourceOf(r))) &&
      (!genres || r.genreIds.some((g) => genres.has(g))) &&
      (!networks || (r.networks ?? []).some((n) => networks.has(n))) &&
      (!f.language || r.language === f.language) &&
      (!f.withId || (r.withIds ?? []).includes(f.withId)) &&
      (f.rewatches !== false || !r.rewatch),
  );
}

const inPeriod = (day: string, o: Period) =>
  o.from || o.to
    ? (!o.from || day >= o.from) && (!o.to || day <= o.to)
    : o.month
      ? day.startsWith(`${o.month}-`)
      : o.year === null || Number(day.slice(0, 4)) === o.year;

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);

/** The episode count of each season, by `<titleKey>:<season>`. */
export interface SeasonSizes {
  /** `<titleKey>:<season>` to the number of episodes it has. */
  get(key: string): number | undefined;
}

/** How far a series got: finished, still being watched, or dropped. */
export type SeriesOutcomeKind = "finished" | "watching" | "stopped";

/** My rating of a title next to TMDB's. */
export interface TitleRating {
  titleKey: string;
  /** The person's rating, 0.5 to 5. */
  stars: number;
  /** TMDB's vote average on the same 0 to 5 scale. */
  tmdb: number;
}

/** What `advanced` needs from the server. */
/** The insights of the Advanced view. */
export interface AdvancedInput {
  /** Filtered rows of all time (the period is applied here). */
  rows: StatRow[];
  period: Period;
  compare: Period | null;
  today: string;
  /** The months of the period, for the by-source chart. */
  months: string[];
  seasonSizes: SeasonSizes;
  outcomes: Map<string, SeriesOutcomeKind>;
  ratings: TitleRating[];
}

/** Viewing time and number of plays on one day. */
export interface DayCount {
  day: string;
  minutes: number;
  plays: number;
}

/** A title watched again, with how often. */
export interface Rewatched {
  titleKey: string;
  kind: "movie" | "tv";
  /** Viewings beyond the first; for a series, of episodes. */
  count: number;
  minutes: number;
}

/** A rating and how far it lies from TMDB's (`diff` is mine minus TMDB's). */
export interface VsItem extends TitleRating {
  diff: number;
}

export interface Advanced {
  compare: {
    period: { from: string | null; to: string | null };
    totals: ReturnType<typeof summarize>["totals"];
    perMonth: ReturnType<typeof summarize>["perMonth"];
    /** Per day of the comparison period; only when this period is short too. */
    perDay: DayCount[] | null;
  } | null;
  /** Per day of the period when it is `PER_DAY_MAX_DAYS` days or shorter; null otherwise. */
  perDay: DayCount[] | null;
  /** Titles with the most viewings beyond the first, in the period. */
  rewatched: Rewatched[];
  /** Viewings started, weekday (0 Sunday) by hour; `noTime` had no exact time. */
  heat: { cells: number[][]; noTime: number; total: number };
  /** Viewings per month per source: `counts` follows `sources`; a sixth and later fold into `other`. */
  bySource: { sources: string[]; perMonth: { month: string; counts: number[] }[] };
  sessions: { titleKey: string; day: string; startAt: number; count: number; minutes: number }[];
  seriesOutcome: {
    started: number;
    finished: number;
    watching: number;
    stopped: number;
    seasonsFinished: number;
    medianDaysToFinishSeason: number | null;
  };
  vsTmdb: { count: number; average: number | null; above: VsItem[]; below: VsItem[] };
  crew: {
    directors: { name: string; titles: number; minutes: number }[];
    actors: (StatPerson & { titles: number; minutes: number })[];
  };
}

function heat(rows: StatRow[]) {
  // One flat counter per weekday and hour, indexed by arithmetic: no value from a row is ever used
  // as a property name.
  const counts = new Uint32Array(7 * 24);
  let noTime = 0;
  for (const r of rows) {
    if (r.hour === null) noTime++;
    else if (r.weekday >= 0 && r.weekday < 7 && r.hour >= 0 && r.hour < 24) {
      const at = Math.trunc(r.weekday) * 24 + Math.trunc(r.hour);
      counts[at] = (counts[at] ?? 0) + 1;
    }
  }
  const cells = Array.from({ length: 7 }, (_, d) =>
    Array.from(counts.subarray(d * 24, d * 24 + 24)),
  );
  return { cells, noTime, total: rows.length };
}

function bySource(rows: StatRow[], months: string[]): Advanced["bySource"] {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(sourceOf(r), (totals.get(sourceOf(r)) ?? 0) + 1);
  const ranked = [...totals.entries()]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([s]) => s);
  const shown = ranked.slice(0, SOURCES_SHOWN);
  const folded = ranked.length > SOURCES_SHOWN;
  const sources = folded ? [...shown, "other"] : shown;
  const index = new Map(shown.map((s, i) => [s, i]));
  const perMonth = new Map(months.map((m) => [m, Array<number>(sources.length).fill(0)]));
  for (const r of rows) {
    const counts = perMonth.get(r.day.slice(0, 7));
    if (!counts) continue;
    const i = index.get(sourceOf(r)) ?? sources.length - 1;
    counts[i] = (counts[i] ?? 0) + 1;
  }
  return {
    sources,
    perMonth: months.map((month) => ({ month, counts: perMonth.get(month) ?? [] })),
  };
}

/** Episodes of one series back to back: under 30 minutes between one's end and the next's start. */
function sessions(rows: StatRow[]): Advanced["sessions"] {
  const byTitle = new Map<string, { at: number; minutes: number; day: string }[]>();
  for (const r of rows) {
    if (r.kind !== "tv" || r.at == null) continue;
    const list = byTitle.get(r.titleKey) ?? [];
    list.push({ at: r.at, minutes: r.minutes, day: r.day });
    byTitle.set(r.titleKey, list);
  }
  const out: Advanced["sessions"] = [];
  for (const [titleKey, list] of byTitle) {
    list.sort((a, b) => a.at - b.at);
    let run: typeof list = [];
    const flush = () => {
      const first = run[0];
      if (first && run.length > 1) {
        out.push({
          titleKey,
          day: first.day,
          startAt: first.at,
          count: run.length,
          minutes: run.reduce((s, e) => s + e.minutes, 0),
        });
      }
      run = [];
    };
    for (const e of list) {
      const prev = run.at(-1);
      if (prev && e.at - (prev.at + prev.minutes * 60_000) >= SESSION_GAP_MS) flush();
      run.push(e);
    }
    flush();
  }
  return out
    .sort((a, b) => b.minutes - a.minutes || b.count - a.count || a.startAt - b.startAt)
    .slice(0, SESSIONS_SHOWN);
}

function seriesOutcome(
  all: StatRow[],
  period: Period,
  sizes: SeasonSizes,
  outcomes: Map<string, SeriesOutcomeKind>,
): Advanced["seriesOutcome"] {
  const firstDay = new Map<string, string>();
  for (const r of all) {
    if (r.kind !== "tv") continue;
    const d = firstDay.get(r.titleKey);
    if (d === undefined || r.day < d) firstDay.set(r.titleKey, r.day);
  }
  const started = new Set<string>();
  for (const [key, day] of firstDay) if (inPeriod(day, period)) started.add(key);

  const counts = { finished: 0, watching: 0, stopped: 0 };
  for (const key of started) counts[outcomes.get(key) ?? "watching"]++;

  // The first viewing of each episode, per season of those series.
  const seasons = new Map<string, Map<string, string>>();
  for (const r of all) {
    if (r.kind !== "tv" || !started.has(r.titleKey) || r.season == null || !r.itemId) continue;
    const key = `${r.titleKey}:${r.season}`;
    const items = seasons.get(key) ?? new Map<string, string>();
    const d = items.get(r.itemId);
    if (d === undefined || r.day < d) items.set(r.itemId, r.day);
    seasons.set(key, items);
  }
  const spans: number[] = [];
  for (const [key, items] of seasons) {
    const size = sizes.get(key);
    if (!size || items.size < size) continue;
    const days = [...items.values()].map(dayNumber);
    spans.push(Math.max(...days) - Math.min(...days));
  }
  spans.sort((a, b) => a - b);
  const mid = Math.floor(spans.length / 2);
  const median = spans.length
    ? spans.length % 2
      ? (spans[mid] as number)
      : ((spans[mid - 1] as number) + (spans[mid] as number)) / 2
    : null;
  return {
    started: started.size,
    ...counts,
    seasonsFinished: spans.length,
    medianDaysToFinishSeason: median,
  };
}

function vsTmdb(rows: StatRow[], ratings: TitleRating[]): Advanced["vsTmdb"] {
  const seen = new Set(rows.map((r) => r.titleKey));
  const items: VsItem[] = ratings
    .filter((x) => seen.has(x.titleKey))
    .map((x) => ({ ...x, diff: Math.round((x.stars - x.tmdb) * 100) / 100 }));
  const total = items.reduce((s, x) => s + x.diff, 0);
  return {
    count: items.length,
    average: items.length ? Math.round((total / items.length) * 100) / 100 : null,
    above: items
      .filter((x) => x.diff > 0)
      .sort((a, b) => b.diff - a.diff || a.titleKey.localeCompare(b.titleKey))
      .slice(0, VS_SHOWN),
    below: items
      .filter((x) => x.diff < 0)
      .sort((a, b) => a.diff - b.diff || a.titleKey.localeCompare(b.titleKey))
      .slice(0, VS_SHOWN),
  };
}

function crew(rows: StatRow[]): Advanced["crew"] {
  const directors = new Map<string, { keys: Set<string>; minutes: number }>();
  const actors = new Map<number, StatPerson & { keys: Set<string>; minutes: number }>();
  for (const r of rows) {
    for (const name of r.directors ?? []) {
      const e = directors.get(name) ?? { keys: new Set<string>(), minutes: 0 };
      e.keys.add(r.titleKey);
      e.minutes += r.minutes;
      directors.set(name, e);
    }
    for (const p of r.people ?? []) {
      const e = actors.get(p.id) ?? { ...p, keys: new Set<string>(), minutes: 0 };
      e.keys.add(r.titleKey);
      e.minutes += r.minutes;
      actors.set(p.id, e);
    }
  }
  return {
    directors: [...directors.entries()]
      .sort(([na, a], [nb, b]) => b.minutes - a.minutes || na.localeCompare(nb))
      .slice(0, CREW_SHOWN)
      .map(([name, v]) => ({ name, titles: v.keys.size, minutes: v.minutes })),
    actors: [...actors.values()]
      .sort((a, b) => b.minutes - a.minutes || a.id - b.id)
      .slice(0, CREW_SHOWN)
      .map(({ keys, ...p }) => ({ ...p, titles: keys.size })),
  };
}

/** The days of a period when it is a month or a range of at most `PER_DAY_MAX_DAYS` days. */
function daysOf(p: Period): string[] | null {
  let from = p.from;
  let to = p.to;
  if (!from && !to && p.month) {
    from = `${p.month}-01`;
    to = new Date(Date.UTC(Number(p.month.slice(0, 4)), Number(p.month.slice(5, 7)), 0))
      .toISOString()
      .slice(0, 10);
  }
  if (!from || !to || to < from) return null;
  const a = dayNumber(from);
  const n = dayNumber(to) - a + 1;
  if (n > PER_DAY_MAX_DAYS) return null;
  return Array.from({ length: n }, (_, i) => new Date((a + i) * DAY_MS).toISOString().slice(0, 10));
}

function perDay(rows: StatRow[], p: Period): DayCount[] | null {
  const days = daysOf(p);
  if (!days) return null;
  const by = new Map<string, DayCount>(days.map((day) => [day, { day, minutes: 0, plays: 0 }]));
  for (const r of rows) {
    const e = by.get(r.day);
    if (e) {
      e.minutes += r.minutes;
      e.plays++;
    }
  }
  return [...by.values()];
}

function rewatched(rows: StatRow[]): Rewatched[] {
  const by = new Map<string, Rewatched>();
  for (const r of rows) {
    if (!r.rewatch) continue;
    const e = by.get(r.titleKey) ?? { titleKey: r.titleKey, kind: r.kind, count: 0, minutes: 0 };
    e.count++;
    e.minutes += r.minutes;
    by.set(r.titleKey, e);
  }
  return [...by.values()]
    .sort(
      (a, b) => b.count - a.count || b.minutes - a.minutes || a.titleKey.localeCompare(b.titleKey),
    )
    .slice(0, REWATCHED_SHOWN);
}

/** The Advanced view's insights for the period, from the filtered rows. */
export function advanced(o: AdvancedInput): Advanced {
  const inRange = o.rows.filter((r) => inPeriod(r.day, o.period));
  const cmp = o.compare ? summarize(o.rows, { ...o.compare, today: o.today }) : null;
  return {
    compare:
      o.compare && cmp
        ? {
            period: { from: o.compare.from ?? null, to: o.compare.to ?? null },
            totals: cmp.totals,
            perMonth: cmp.perMonth,
            perDay: perDay(
              o.rows.filter((r) => inPeriod(r.day, o.compare as Period)),
              o.compare,
            ),
          }
        : null,
    perDay: perDay(inRange, o.period),
    rewatched: rewatched(inRange),
    heat: heat(inRange),
    bySource: bySource(inRange, o.months),
    sessions: sessions(inRange),
    seriesOutcome: seriesOutcome(o.rows, o.period, o.seasonSizes, o.outcomes),
    vsTmdb: vsTmdb(inRange, o.ratings),
    crew: crew(inRange),
  };
}
