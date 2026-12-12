/**
 * Exports that name a series rather than give TMDB IDs also name the episode in their own way: a
 * season and number (TV Time, most CSVs) or a season and the episode's name (Netflix). Once the
 * series is matched, these are found among the catalog's episodes of that series.
 */

/** An episode as an export names it: a season and a number, a name, or both. */
export interface EpisodeAsk {
  season: number;
  number?: number | undefined;
  name?: string | undefined;
}

/** An episode of the series in our catalog. */
export interface KnownEpisode {
  id: number;
  season: number;
  number: number;
  /** The episode's name in every language the catalog has. */
  names: string[];
}

/** Lower case, accents and punctuation gone, single spaces. */
export const normName = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    // "Cat's" and "Cats" are the same word.
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** One key per question, so the same episode is asked once however often it was watched. */
export const askKey = (a: EpisodeAsk) =>
  `${a.season}|${a.number ?? ""}|${a.name ? normName(a.name) : ""}`;

// A name that is only a number ("Episode 3", "Folge 3"), after normName took the accents off.
const NUMBERED =
  /^(?:episode|ep|chapter|part|folge|aflevering|episodio|capitulo|odcinek)\s*(\d{1,4})$/;

/**
 * The episode for each question, or null. A number is matched exactly; a name is matched by its
 * normalised form, then by one name containing the other when only one episode fits, both within
 * the season; then as "Episode 7" in that season; then by name in every season.
 */
export function matchEpisodes(asks: EpisodeAsk[], known: KnownEpisode[]): (number | null)[] {
  const byNumber = new Map(known.map((e) => [`${e.season}|${e.number}`, e.id]));
  const named = known.map((e) => ({ e, names: e.names.map(normName).filter(Boolean) }));
  const byName = (season: number | null, wanted: string): number | null => {
    const pool = season === null ? named : named.filter((x) => x.e.season === season);
    const exact = pool.filter((x) => x.names.includes(wanted));
    if (exact.length === 1) return exact[0]?.e.id ?? null;
    if (wanted.length >= 4) {
      const near = pool.filter((x) =>
        x.names.some((n) => n.length >= 4 && (n.includes(wanted) || wanted.includes(n))),
      );
      if (near.length === 1) return near[0]?.e.id ?? null;
    }
    return null;
  };
  return asks.map((a) => {
    if (a.number !== undefined) return byNumber.get(`${a.season}|${a.number}`) ?? null;
    if (!a.name) return null;
    const wanted = normName(a.name);
    if (!wanted) return null;
    const inSeason = byName(a.season, wanted);
    if (inSeason !== null) return inSeason;
    // "Episode 3" is a number before it is a name to look for in other seasons.
    const n = NUMBERED.exec(wanted)?.[1];
    const numbered = n ? byNumber.get(`${a.season}|${Number(n)}`) : undefined;
    return numbered ?? byName(null, wanted);
  });
}
