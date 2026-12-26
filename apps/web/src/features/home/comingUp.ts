// What airs soon, from the calendar entries Up Next already loads.

/** The first unwatched episode after today of each series, soonest first. */
export function nextPerSeries<
  T extends { kind: string; watched: boolean; titleKey: string; airDate: string },
>(entries: readonly T[], today: string): T[] {
  const firsts = new Map<string, T>();
  for (const e of entries) {
    if (e.kind !== "episode" || e.watched || e.airDate <= today) continue;
    const seen = firsts.get(e.titleKey);
    if (!seen || e.airDate < seen.airDate) firsts.set(e.titleKey, e);
  }
  return [...firsts.values()].sort((a, b) => a.airDate.localeCompare(b.airDate));
}

/** Entries already in date order, gathered under their day. */
export function byDay<T extends { airDate: string }>(entries: readonly T[]) {
  const days: { day: string; entries: T[] }[] = [];
  for (const e of entries) {
    const last = days.at(-1);
    if (last?.day === e.airDate) last.entries.push(e);
    else days.push({ day: e.airDate, entries: [e] });
  }
  return days;
}
