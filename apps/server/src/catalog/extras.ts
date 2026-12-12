// The facts block and videos of a title page, picked out of the TMDB answers.

import { z } from "zod";

/**
 * The facts block and the trailer of a title page: who made it, where it ran, and
 * the official trailer. Kept with the title in the catalog, so a page view never calls TMDB.
 */
export interface TitleExtras {
  /** Film: the directors. */
  directors: string[];
  /** Film: screenplay and writing credits. */
  writers: string[];
  /** Series: who created it. */
  creators: string[];
  /** Film: production companies. */
  companies: string[];
  /** Series: the networks it ran on. */
  networks: { name: string; logoPath: string | null }[];
  /** The official trailer on YouTube, when TMDB lists one. */
  trailer: { key: string; name: string } | null;
  /** More from YouTube: the trailer first, then teasers, clips and featurettes (at most six). */
  videos?: { key: string; name: string; type: string }[];
}

const nullableString = z
  .string()
  .nullish()
  .transform((v) => v ?? null);

/** A crew entry in a TMDB credits answer. */
export const tmdbCrewSchema = z.object({ name: z.string(), job: z.string().nullish() });

/** The videos list of a TMDB title. */
export const tmdbVideosSchema = z.object({
  results: z
    .array(
      z.object({
        key: z.string(),
        name: z.string().nullish(),
        site: z.string().nullish(),
        type: z.string().nullish(),
        official: z.boolean().nullish(),
        iso_639_1: z.string().nullish(),
      }),
    )
    .default([]),
});

/** A production company or network in a TMDB answer. */
export const tmdbCompanySchema = z.object({ name: z.string(), logo_path: nullableString });

const MAX = 3;
const uniq = (names: string[]) => [...new Set(names)].slice(0, MAX);

/** YouTube trailers only (the one site we link to); official first, then the person's language. */
export function pickTrailer(
  videos: z.infer<typeof tmdbVideosSchema> | undefined,
  language: string,
): TitleExtras["trailer"] {
  const lang = language.slice(0, 2);
  const candidates = (videos?.results ?? []).filter(
    (v) => v.site === "YouTube" && v.type === "Trailer" && /^[A-Za-z0-9_-]{6,20}$/.test(v.key),
  );
  const rank = (v: (typeof candidates)[number]) =>
    (v.official ? 0 : 2) + (v.iso_639_1 === lang ? 0 : v.iso_639_1 === "en" ? 0.5 : 1);
  const best = [...candidates].sort((a, b) => rank(a) - rank(b))[0];
  return best ? { key: best.key, name: best.name ?? "Trailer" } : null;
}

const VIDEO_TYPES = ["Trailer", "Teaser", "Clip", "Featurette", "Behind the Scenes"];

/** Up to six YouTube videos: trailers before teasers before clips, official and the person's language first. */
export function pickVideos(
  videos: z.infer<typeof tmdbVideosSchema> | undefined,
  language: string,
): NonNullable<TitleExtras["videos"]> {
  const lang = language.slice(0, 2);
  const seen = new Set<string>();
  return (videos?.results ?? [])
    .filter(
      (v) =>
        v.site === "YouTube" &&
        VIDEO_TYPES.includes(v.type ?? "") &&
        /^[A-Za-z0-9_-]{6,20}$/.test(v.key) &&
        !seen.has(v.key) &&
        seen.add(v.key),
    )
    .sort((a, b) => {
      const rank = (v: typeof a) =>
        VIDEO_TYPES.indexOf(v.type ?? "") * 10 +
        (v.official ? 0 : 4) +
        (v.iso_639_1 === lang ? 0 : v.iso_639_1 === "en" ? 1 : 2);
      return rank(a) - rank(b);
    })
    .slice(0, 6)
    .map((v) => ({ key: v.key, name: v.name ?? v.type ?? "Video", type: v.type ?? "Video" }));
}

/** The facts block of a film: directors, writers, companies and videos. */
export function movieExtras(
  m: {
    credits?: { crew?: z.infer<typeof tmdbCrewSchema>[] } | undefined;
    production_companies?: z.infer<typeof tmdbCompanySchema>[] | undefined;
    videos?: z.infer<typeof tmdbVideosSchema> | undefined;
  },
  language: string,
): TitleExtras {
  const crew = m.credits?.crew ?? [];
  return {
    directors: uniq(crew.filter((c) => c.job === "Director").map((c) => c.name)),
    writers: uniq(
      crew.filter((c) => c.job === "Screenplay" || c.job === "Writer").map((c) => c.name),
    ),
    creators: [],
    companies: uniq((m.production_companies ?? []).map((c) => c.name)),
    networks: [],
    trailer: pickTrailer(m.videos, language),
    videos: pickVideos(m.videos, language),
  };
}

/** The facts block of a series: creators, networks and videos. */
export function tvExtras(
  s: {
    created_by?: { name: string }[] | undefined;
    networks?: z.infer<typeof tmdbCompanySchema>[] | undefined;
    videos?: z.infer<typeof tmdbVideosSchema> | undefined;
  },
  language: string,
): TitleExtras {
  return {
    directors: [],
    writers: [],
    creators: uniq((s.created_by ?? []).map((c) => c.name)),
    companies: [],
    networks: (s.networks ?? [])
      .slice(0, MAX)
      .map((n) => ({ name: n.name, logoPath: n.logo_path })),
    trailer: pickTrailer(s.videos, language),
    videos: pickVideos(s.videos, language),
  };
}
