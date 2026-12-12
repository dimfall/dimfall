/**
 * Statistics: what a person watched, in numbers. Pure: the server turns viewings
 * into rows (day, hour and weekday in the person's time zone), this adds them up.
 */

/** One viewing, as `summarize` reads it. */
export interface StatRow {
  /** ISO date in the person's time zone. */
  day: string;
  /** 0 to 23; null for a viewing known only by its day (it stays out of the hours). */
  hour: number | null;
  /** 0 (Sunday) to 6. */
  weekday: number;
  kind: "movie" | "tv";
  titleKey: string;
  minutes: number;
  genreIds: number[];
  /** The title's top-billed cast and its director or creators. */
  people?: StatPerson[];
  /** Series: the networks it ran on. */
  networks?: string[];
  /** Advanced view: where the viewing came from (`manual`, `jellyfin`, ...). */
  source?: string;
  /** The title's original language. */
  language?: string | null;
  /** Friends this was watched with (user IDs, from approved watched-together). */
  withIds?: string[];
  /** True for the second and later viewing of the same item. */
  rewatch?: boolean;
  /** The item (`episode:<id>` or the film's key) and, for an episode, its season. */
  itemId?: string;
  season?: number | null;
  /** Start of an exactly timed viewing, milliseconds UTC; null otherwise. */
  at?: number | null;
  /** Film directors or series creators. */
  directors?: string[];
}

/** An actor, director or creator. */
export interface StatPerson {
  id: number;
  name: string;
  profilePath: string | null;
}

/** A rating given, on the day it was given (in the person's time zone). */
export interface RatingRow {
  day: string;
  /** Half stars, 0.5 to 5. */
  stars: number;
}

/** The numbers `summarize` returns. */
export interface Stats {
  /** Years that have viewings, newest first. */
  years: number[];
  totals: {
    minutes: number;
    /** The part of `minutes` spent on films; the rest is series. */
    filmMinutes: number;
    episodes: number;
    films: number;
    titles: number;
    activeDays: number;
  };
  perMonth: { month: string; minutes: number; episodes: number; films: number }[];
  /** Viewings per day, for the heatmap. */
  perDay: Record<string, number>;
  byWeekday: number[];
  byHour: number[];
  busiestDay: { day: string; count: number } | null;
  streaks: { longest: number; current: number };
  topTitles: { titleKey: string; minutes: number; count: number }[];
  topGenres: { genreId: number; minutes: number; share: number }[];
  /** People in the most titles watched, then the most time. */
  topPeople: (StatPerson & { titles: number; minutes: number })[];
  topNetworks: { name: string; titles: number; minutes: number }[];
  /** The first viewing of the period. */
  first: { titleKey: string; day: string } | null;
  ratings: {
    count: number;
    /** Stars, one decimal; null without ratings. */
    average: number | null;
    /** How many of each: index 0 is half a star, 9 is five stars. */
    distribution: number[];
  };
}

/** A period: a year, a month (`2026-10`), or all time. */
export interface Period {
  year: number | null;
  month?: string | null | undefined;
  /** A custom range of days (inclusive); when set it replaces `year` and `month`. */
  from?: string | null | undefined;
  to?: string | null | undefined;
}

const DAY_MS = 86_400_000;
const TOP_TITLES = 10;
const TOP_GENRES = 8;
const TOP_PEOPLE = 8;
const TOP_NETWORKS = 6;

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);

function streaks(days: string[], today: string) {
  const numbers = [...new Set(days)].map(dayNumber).sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  let prev = Number.NaN;
  for (const n of numbers) {
    run = n === prev + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = n;
  }
  // A streak is still going when the last day is today or yesterday.
  const last = numbers.at(-1);
  const now = dayNumber(today);
  const current = last !== undefined && (last === now || last === now - 1) ? run : 0;
  return { longest, current };
}

const inPeriod = (day: string, o: Period) =>
  o.from || o.to
    ? (!o.from || day >= o.from) && (!o.to || day <= o.to)
    : o.month
      ? day.startsWith(`${o.month}-`)
      : o.year === null || Number(day.slice(0, 4)) === o.year;

/** Every month from the month of `from` to the month of `to`. */
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const end = to.slice(0, 7);
  for (let i = 0; i < 1200; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > end) break;
    out.push(key);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** `year` null is all time; a `month` narrows it to that month. */
export function summarize(
  all: StatRow[],
  o: Period & { today: string; ratings?: RatingRow[] | undefined },
): Stats {
  const years = [...new Set(all.map((r) => Number(r.day.slice(0, 4))))].sort((a, b) => b - a);
  const rows = all.filter((r) => inPeriod(r.day, o));

  const titles = new Set<string>();
  const days = new Set<string>();
  const perDay: Record<string, number> = {};
  const byWeekday = Array<number>(7).fill(0);
  const byHour = Array<number>(24).fill(0);
  const months = new Map<string, { minutes: number; episodes: number; films: number }>();
  const byTitle = new Map<string, { minutes: number; count: number }>();
  const byGenre = new Map<number, number>();
  const byPerson = new Map<number, StatPerson & { keys: Set<string>; minutes: number }>();
  const byNetwork = new Map<string, { keys: Set<string>; minutes: number }>();
  let first: { titleKey: string; day: string } | null = null;
  let minutes = 0;
  let episodes = 0;
  let films = 0;
  let filmMinutes = 0;

  for (const r of rows) {
    minutes += r.minutes;
    if (r.kind === "tv") episodes++;
    else {
      films++;
      filmMinutes += r.minutes;
    }
    titles.add(r.titleKey);
    days.add(r.day);
    perDay[r.day] = (perDay[r.day] ?? 0) + 1;
    byWeekday[r.weekday] = (byWeekday[r.weekday] ?? 0) + 1;
    if (r.hour !== null) byHour[r.hour] = (byHour[r.hour] ?? 0) + 1;
    const month = r.day.slice(0, 7);
    const m = months.get(month) ?? { minutes: 0, episodes: 0, films: 0 };
    m.minutes += r.minutes;
    if (r.kind === "tv") m.episodes++;
    else m.films++;
    months.set(month, m);
    const t = byTitle.get(r.titleKey) ?? { minutes: 0, count: 0 };
    t.minutes += r.minutes;
    t.count++;
    byTitle.set(r.titleKey, t);
    for (const g of r.genreIds) byGenre.set(g, (byGenre.get(g) ?? 0) + r.minutes);
    for (const p of r.people ?? []) {
      const e = byPerson.get(p.id) ?? { ...p, keys: new Set<string>(), minutes: 0 };
      e.keys.add(r.titleKey);
      e.minutes += r.minutes;
      byPerson.set(p.id, e);
    }
    for (const n of r.networks ?? []) {
      const e = byNetwork.get(n) ?? { keys: new Set<string>(), minutes: 0 };
      e.keys.add(r.titleKey);
      e.minutes += r.minutes;
      byNetwork.set(n, e);
    }
    if (!first || r.day < first.day) first = { titleKey: r.titleKey, day: r.day };
  }

  const given = (o.ratings ?? []).filter((x) => inPeriod(x.day, o));
  const distribution = Array<number>(10).fill(0);
  for (const x of given) {
    const i = Math.round(x.stars * 2) - 1;
    if (i >= 0 && i < 10) distribution[i] = (distribution[i] ?? 0) + 1;
  }
  const total = given.reduce((sum, x) => sum + x.stars, 0);

  const empty = { minutes: 0, episodes: 0, films: 0 };
  const perMonth =
    o.from && o.to
      ? monthsBetween(o.from, o.to).map((month) => ({ month, ...(months.get(month) ?? empty) }))
      : o.from || o.to || o.year === null || o.month
        ? [...months.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([month, v]) => ({ month, ...v }))
        : Array.from({ length: 12 }, (_, i) => {
            const month = `${o.year}-${String(i + 1).padStart(2, "0")}`;
            return { month, ...(months.get(month) ?? { minutes: 0, episodes: 0, films: 0 }) };
          });

  const busiest = Object.entries(perDay).sort(
    ([da, a], [db, b]) => b - a || db.localeCompare(da),
  )[0];

  return {
    years,
    totals: { minutes, filmMinutes, episodes, films, titles: titles.size, activeDays: days.size },
    perMonth,
    perDay,
    byWeekday,
    byHour,
    busiestDay: busiest ? { day: busiest[0], count: busiest[1] } : null,
    // Streaks look at all history: a run does not stop at New Year.
    streaks: streaks(
      all.map((r) => r.day),
      o.today,
    ),
    topTitles: [...byTitle.entries()]
      .sort(
        ([ka, a], [kb, b]) => b.minutes - a.minutes || b.count - a.count || ka.localeCompare(kb),
      )
      .slice(0, TOP_TITLES)
      .map(([titleKey, v]) => ({ titleKey, ...v })),
    topGenres: [...byGenre.entries()]
      .sort(([ga, a], [gb, b]) => b - a || ga - gb)
      .slice(0, TOP_GENRES)
      .map(([genreId, m]) => ({ genreId, minutes: m, share: minutes ? m / minutes : 0 })),
    topPeople: [...byPerson.values()]
      .sort((a, b) => b.keys.size - a.keys.size || b.minutes - a.minutes || a.id - b.id)
      // Someone in a single title is no pattern.
      .filter((p) => p.keys.size > 1)
      .slice(0, TOP_PEOPLE)
      .map(({ keys, ...p }) => ({ ...p, titles: keys.size })),
    topNetworks: [...byNetwork.entries()]
      .sort(([na, a], [nb, b]) => b.minutes - a.minutes || na.localeCompare(nb))
      .slice(0, TOP_NETWORKS)
      .map(([name, v]) => ({ name, titles: v.keys.size, minutes: v.minutes })),
    first,
    ratings: {
      count: given.length,
      average: given.length ? Math.round((total / given.length) * 10) / 10 : null,
      distribution,
    },
  };
}
