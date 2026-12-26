// Choosing something to watch from what is on a person's own server.

import type { SeriesStatus } from "../tracking/tracking.ts";

/** Moods are fixed groups of TMDB genres, film and series IDs together. */
const MOOD_GENRES = {
  funny: [35],
  exciting: [28, 12, 37, 10759],
  tense: [53, 80, 9648],
  scary: [27],
  touching: [18, 10749],
  otherWorlds: [878, 14, 10765],
  family: [10751, 10762],
  trueStories: [99, 36],
} as const;

export type Mood = keyof typeof MOOD_GENRES;
export const MOODS = Object.keys(MOOD_GENRES) as [Mood, ...Mood[]];

export function moodsOf(genreIds: number[]): Mood[] {
  return MOODS.filter((m) =>
    (MOOD_GENRES[m] as readonly number[]).some((g) => genreIds.includes(g)),
  );
}

/** Films already seen, and series with nothing left to watch or given up. */
export function leftOut(o: {
  kind: "movie" | "tv";
  status: SeriesStatus | "watched" | null;
  viewings: number;
}): boolean {
  if (o.kind === "movie") return o.viewings > 0 || o.status === "watched";
  return o.status === "up_to_date" || o.status === "completed" || o.status === "stopped";
}

/** How many votes count as much as the library's own mean. */
const PRIOR_VOTES = 200;

/** The library's own mean score, per vote: a title two people scored does not move it. */
export function meanScore(titles: { score: number | null; votes: number }[]): number {
  let sum = 0;
  let votes = 0;
  for (const t of titles) {
    if (t.score === null || t.votes <= 0) continue;
    sum += t.score * t.votes;
    votes += t.votes;
  }
  return votes ? sum / votes : 0;
}

/** A score pulled towards the mean the fewer votes it has (the usual Bayesian average). */
export function weightedScore(score: number | null, votes: number, mean: number): number | null {
  if (score === null || votes <= 0) return null;
  return (votes * score + PRIOR_VOTES * mean) / (votes + PRIOR_VOTES);
}

export interface Choice {
  key: string;
  kind: "movie" | "tv";
  title: string;
  genreIds: number[];
  /** A film's length, or one episode's; null when unknown. */
  minutes: number | null;
  /** The weighted score, for ordering. */
  rank: number | null;
  addedAt: number | null;
  onWatchlist: boolean;
  started: boolean;
}

export interface ChoiceFilter {
  type: "all" | "movie" | "tv";
  mood?: Mood | undefined;
  maxMinutes?: number | undefined;
}

export function fits(c: Choice, f: ChoiceFilter): boolean {
  if (f.type !== "all" && c.kind !== f.type) return false;
  if (f.mood && !moodsOf(c.genreIds).includes(f.mood)) return false;
  // An unknown length is only left out while a length is chosen.
  return f.maxMinutes === undefined || (c.minutes !== null && c.minutes <= f.maxMinutes);
}

export type ChoiceSort = "top" | "new" | "shortest" | "name";

const byName = (a: Choice, b: Choice) =>
  a.title.localeCompare(b.title) || a.key.localeCompare(b.key);
/** Unknown values go last, never out. */
const known = (a: number | null, b: number | null, way: 1 | -1) => {
  if (a === null || b === null) return (a === null ? 1 : 0) - (b === null ? 1 : 0);
  return (a - b) * way;
};

export function sortChoices<T extends Choice>(list: T[], sort: ChoiceSort): T[] {
  const order: Record<ChoiceSort, (a: T, b: T) => number> = {
    top: (a, b) => known(a.rank, b.rank, -1),
    new: (a, b) => known(a.addedAt, b.addedAt, -1),
    shortest: (a, b) => known(a.minutes, b.minutes, 1),
    name: () => 0,
  };
  return [...list].sort((a, b) => order[sort](a, b) || byName(a, b));
}

export type ReasonCode = "watchlist" | "liked" | "started" | "top" | "short" | "new";

const NEW_MS = 30 * 86_400_000;
const TOP_POOL = 20;

/** FNV-1a: a fixed shuffle for one seed. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * A few titles to suggest, each with why. The reasons take turns, and the same seed (a person and
 * a day) gives the same order, so "another one" does not jump about.
 */
export function suggest<T extends Choice>(
  list: T[],
  o: {
    seed: string;
    now: number;
    maxMinutes?: number | undefined;
    liked: ReadonlySet<string>;
    limit?: number;
  },
): { choice: T; reason: ReasonCode }[] {
  const limit = o.limit ?? 12;
  const shuffled = (l: T[]) =>
    l
      .map((c) => [hash(`${o.seed}:${c.key}`), c] as const)
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => c);
  const pools: [ReasonCode, T[]][] = [
    ["liked", shuffled(list.filter((c) => o.liked.has(c.key)))],
    ["watchlist", shuffled(list.filter((c) => c.onWatchlist))],
    ["started", shuffled(list.filter((c) => c.started))],
    ["new", shuffled(list.filter((c) => c.addedAt !== null && o.now - c.addedAt < NEW_MS))],
    [
      "top",
      shuffled(
        sortChoices(
          list.filter((c) => c.rank !== null),
          "top",
        ).slice(0, TOP_POOL),
      ),
    ],
    // Only means something once a length is chosen, and then everything left is short enough.
    ["short", o.maxMinutes === undefined ? [] : shuffled(list)],
  ];
  const used = new Set<string>();
  const out: { choice: T; reason: ReasonCode }[] = [];
  const next = pools.map(() => 0);
  for (let added = true; added && out.length < limit; ) {
    added = false;
    pools.forEach(([reason, pool], i) => {
      if (out.length >= limit) return;
      let at = next[i] as number;
      while (at < pool.length && used.has((pool[at] as T).key)) at++;
      const choice = pool[at];
      next[i] = at + 1;
      if (!choice) return;
      used.add(choice.key);
      out.push({ choice, reason });
      added = true;
    });
  }
  return out;
}
