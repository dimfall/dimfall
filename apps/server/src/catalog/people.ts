// A person's page from TMDB: biography and credits.

import { type TitleKey, titleKey } from "@dimfall/core";
import { z } from "zod";
import type { Tmdb } from "./tmdb.ts";

/** A person's page (Trakt's people pages): who they are and what they made. */

const nullable = z
  .string()
  .nullish()
  .transform((v) => v ?? null);

const credit = z.object({
  id: z.number(),
  media_type: z.string(),
  title: z.string().optional(),
  name: z.string().optional(),
  release_date: nullable,
  first_air_date: nullable,
  poster_path: nullable,
  backdrop_path: nullable,
  character: z.string().nullish(),
  job: z.string().nullish(),
  department: z.string().nullish(),
  popularity: z.number().nullish(),
  vote_count: z.number().nullish(),
  vote_average: z.number().nullish(),
  episode_count: z.number().nullish(),
});

const personSchema = z.object({
  id: z.number(),
  name: z.string(),
  biography: z.string().nullish(),
  birthday: nullable,
  deathday: nullable,
  place_of_birth: nullable,
  profile_path: nullable,
  known_for_department: z.string().nullish(),
  imdb_id: nullable,
  combined_credits: z
    .object({ cast: z.array(credit).default([]), crew: z.array(credit).default([]) })
    .default({ cast: [], crew: [] }),
});

/** One title a person worked on. */
export interface PersonCredit {
  key: TitleKey;
  kind: "movie" | "tv";
  title: string;
  year: number | null;
  /** ISO date, for sorting; null when not known (announced). */
  date: string | null;
  posterPath: string | null;
  /** A wide still of the title, for the header of the person's page. */
  backdropPath: string | null;
  voteAverage: number | null;
  /** What they did: the character(s) they played, and/or their jobs. */
  roles: string[];
  /** Acting, Directing, Writing, Production, ... */
  departments: string[];
  /** For series: the episodes they were in. */
  episodes: number | null;
}

/** A person with their biography and credits. */
export interface Person {
  id: number;
  name: string;
  biography: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  profilePath: string | null;
  knownFor: string | null;
  imdbId: string | null;
  /** Their best-known titles: most votes first, the talk-show and self appearances left out. */
  knownForTitles: PersonCredit[];
  /** Everything, newest first; titles without a date (announced) on top. */
  credits: PersonCredit[];
}

const DAY = 86_400_000;
/** Self-appearances (talk shows, award shows) crowd out the real work. */
const SELF = /^(self|himself|herself|themselves)\b/i;
const NON_FICTION_GENRES_HINT = /\b(talk|news|award|ceremony)\b/i;

export function createPeople(tmdb: Tmdb, languages: () => string[], now: () => number = Date.now) {
  const store = new Map<string, { at: number; value: Person }>();
  const primary = () => languages()[0] ?? "en-US";

  async function person(id: number): Promise<Person> {
    const language = primary();
    const cacheKey = `${id}:${language}`;
    const hit = store.get(cacheKey);
    if (hit && now() - hit.at < DAY) return hit.value;

    const p = await tmdb.get(
      `/person/${id}`,
      { language, append_to_response: "combined_credits" },
      personSchema,
    );
    // One entry per title: a person who acted in and directed the same film appears once.
    const byKey = new Map<TitleKey, PersonCredit & { weight: number; self: boolean }>();
    const take = (c: z.infer<typeof credit>, role: string | null | undefined, dept: string) => {
      if (c.media_type !== "movie" && c.media_type !== "tv") return;
      const kind = c.media_type;
      const key = titleKey(kind, c.id);
      const date = (kind === "movie" ? c.release_date : c.first_air_date) || null;
      const known = byKey.get(key);
      const entry = known ?? {
        key,
        kind,
        title: (kind === "movie" ? c.title : c.name) ?? "",
        year: date ? Number(date.slice(0, 4)) || null : null,
        date,
        posterPath: c.poster_path,
        backdropPath: c.backdrop_path,
        voteAverage: c.vote_average ?? null,
        roles: [],
        departments: [],
        episodes: null,
        weight: (c.vote_count ?? 0) + (c.popularity ?? 0),
        self: true,
      };
      if (role && !entry.roles.includes(role)) entry.roles.push(role);
      if (!entry.departments.includes(dept)) entry.departments.push(dept);
      if (c.episode_count) entry.episodes = Math.max(entry.episodes ?? 0, c.episode_count);
      // A title counts as real work once any role is not "Self".
      if (!(role && SELF.test(role)) || dept !== "Acting") entry.self = false;
      byKey.set(key, entry);
    };
    for (const c of p.combined_credits.cast) take(c, c.character || null, "Acting");
    for (const c of p.combined_credits.crew) take(c, c.job, c.department ?? "Crew");

    const all = [...byKey.values()].filter((c) => c.title);
    const credits = all
      .sort((a, b) => {
        if (!a.date !== !b.date) return a.date ? 1 : -1;
        return (b.date ?? "").localeCompare(a.date ?? "");
      })
      .map(({ weight: _w, self: _s, ...c }) => c);
    const knownForTitles = all
      .filter((c) => !c.self && !NON_FICTION_GENRES_HINT.test(c.title))
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 12)
      .map(({ weight: _w, self: _s, ...c }) => c);

    const value: Person = {
      id: p.id,
      name: p.name,
      biography: p.biography ?? "",
      birthday: p.birthday,
      deathday: p.deathday,
      placeOfBirth: p.place_of_birth,
      profilePath: p.profile_path,
      knownFor: p.known_for_department ?? null,
      imdbId: p.imdb_id,
      knownForTitles,
      credits,
    };
    store.delete(cacheKey);
    store.set(cacheKey, { at: now(), value });
    while (store.size > 300) store.delete(store.keys().next().value as string);
    return value;
  }

  return { person };
}

export type People = ReturnType<typeof createPeople>;
