/** An episode as TVmaze lists it (trimmed). Specials have no number. */
export interface RemoteEpisode {
  season: number;
  number: number | null;
  airstamp?: string | null | undefined;
}

/** An episode of ours, as the catalog has it. */
export interface LocalEpisode {
  id: number;
  season: number;
  number: number;
  /** TMDB's air date (ISO day), when it has one. */
  airDate: string | null;
}

const DAY = 86_400_000;
/** One day apart is time zones (a late episode airs the next day in UTC); more is a mismatch. */
const MAX_DRIFT_DAYS = 2;

/**
 * TVmaze's exact air times for our catalog episodes, by season and number (ADR 0005).
 * Returns episode ID → UTC milliseconds. A time that lies far from TMDB's date belongs to a
 * differently numbered episode, so it is left out rather than shown wrongly.
 */
export function matchAirstamps(
  remote: RemoteEpisode[],
  local: LocalEpisode[],
): Map<number, number> {
  const byNumber = new Map(local.map((e) => [`${e.season}:${e.number}`, e]));
  const out = new Map<number, number>();
  for (const r of remote) {
    if (r.number === null || !r.airstamp) continue;
    const ms = Date.parse(r.airstamp);
    if (Number.isNaN(ms)) continue;
    const e = byNumber.get(`${r.season}:${r.number}`);
    if (!e) continue;
    if (e.airDate) {
      const day = Date.parse(`${e.airDate}T12:00:00Z`);
      if (Math.abs(ms - day) > MAX_DRIFT_DAYS * DAY) continue;
    }
    out.set(e.id, ms);
  }
  return out;
}
