import type { CatalogEpisode } from "./tracking.ts";

/**
 * The parts of Up Next beyond the simple version: new episodes since the last visit,
 * Start watching, and what is left in a season. Pure, like the rest of the tracking rules.
 */

export interface NewEpisodeOptions {
  /** The day of my last visit (ISO day, my time zone); episodes aired on it were seen then. */
  since: string;
  /** Today (ISO day, my time zone). */
  today: string;
  watched: Set<number>;
  dismissed: Set<number>;
  includeSpecials?: boolean;
}

/** Aired after the last visit, up to today, unwatched and not dismissed; oldest first. */
export function newEpisodes(episodes: CatalogEpisode[], o: NewEpisodeOptions): CatalogEpisode[] {
  return episodes
    .filter(
      (e) =>
        e.airDate !== null &&
        e.airDate > o.since &&
        e.airDate <= o.today &&
        (o.includeSpecials || e.season !== 0) &&
        !o.watched.has(e.id) &&
        !o.dismissed.has(e.id),
    )
    .sort(
      (a, b) =>
        (a.airDate ?? "").localeCompare(b.airDate ?? "") ||
        a.season - b.season ||
        a.number - b.number,
    );
}

const DAY = 86_400_000;
const PREMIERE_DAYS = 30;
const dayMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

/** The first episode aired in the last 30 days (2026-10-18). */
export function isPremiere(firstAirDate: string | null | undefined, today: string): boolean {
  if (!firstAirDate || firstAirDate > today) return false;
  return dayMs(today) - dayMs(firstAirDate) <= PREMIERE_DAYS * DAY;
}

/** The fields `startWatching` reads from a wanted series. */
export interface StartCandidate {
  titleKey: string;
  status: string | null;
  next: { id: number } | null;
  /** When the series' first episode aired. */
  premiereDate: string | null;
  addedAt: number;
}

/**
 * Wanted series I have not started that have an episode to start with. Series that just premiered
 * come first, the newest premiere on top; the rest follow by when I added them, latest first.
 */
export function startWatching<T extends StartCandidate>(
  list: T[],
  today: string,
): (T & { premiered: boolean })[] {
  return list
    .filter((x) => x.status === "want" && x.next !== null)
    .map((x) => ({ ...x, premiered: isPremiere(x.premiereDate, today) }))
    .sort((a, b) => {
      if (a.premiered !== b.premiered) return a.premiered ? -1 : 1;
      if (a.premiered) return (b.premiereDate ?? "").localeCompare(a.premiereDate ?? "");
      return b.addedAt - a.addedAt || a.titleKey.localeCompare(b.titleKey);
    });
}

/** Aired, unwatched episodes in a season; 1 means the next episode is the last one of it. */
export function seasonLeft(
  episodes: CatalogEpisode[],
  season: number,
  watched: Set<number>,
  today: string,
): number {
  return episodes.filter(
    (e) => e.season === season && e.airDate !== null && e.airDate <= today && !watched.has(e.id),
  ).length;
}
