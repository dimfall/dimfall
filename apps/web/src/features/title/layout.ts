// What the wide title page shows first: the season that opens and the watched episodes it folds.

/** The seasons in the order of the tabs: specials are a footnote, so they go last. */
export function seasonOrder<T extends { number: number }>(seasons: readonly T[]): T[] {
  return [...seasons.filter((s) => s.number > 0), ...seasons.filter((s) => s.number === 0)];
}

/** The season of the next episode; else of what airs next; else the last one. */
export function openingSeason(
  seasons: readonly { number: number }[],
  next: number | undefined,
  upcoming: number | undefined,
): number | null {
  const real = seasons.filter((s) => s.number > 0);
  return next ?? upcoming ?? real.at(-1)?.number ?? seasons[0]?.number ?? null;
}

/**
 * How many episodes at the start of a season fold into one line: the run already watched. A season
 * watched in full stays open, since choosing it means wanting to see it.
 */
export function foldedCount(
  episodes: readonly { id: number }[],
  watched: ReadonlySet<number>,
): number {
  const first = episodes.findIndex((e) => !watched.has(e.id));
  return first >= 2 ? first : 0;
}
