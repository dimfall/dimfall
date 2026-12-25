// Live TMDB search, discovery, collections and watch providers, mapped to the shapes the API returns.

import { decodeCursor, encodeCursor, type TitleKey, titleKey } from "@dimfall/core";
import { z } from "zod";
import { isTmdbOutage, type Tmdb, TmdbAuthError } from "./tmdb.ts";

/** Search and discovery go to TMDB live: lists change daily and are not worth caching long. */

const nullable = z
  .string()
  .nullish()
  .transform((v) => v ?? null);

const tmdbListItem = z.object({
  id: z.number(),
  media_type: z.string().optional(),
  title: z.string().optional(),
  name: z.string().optional(),
  overview: z.string().nullish(),
  release_date: nullable,
  first_air_date: nullable,
  poster_path: nullable,
  backdrop_path: nullable,
  vote_average: z.number().nullish(),
  popularity: z.number().nullish(),
  // People in a multi search:
  profile_path: nullable,
  known_for_department: z.string().nullish(),
});

const tmdbPage = z.object({
  page: z.number(),
  total_pages: z.number(),
  results: z.array(tmdbListItem),
});

const findResult = z.object({
  movie_results: z.array(z.object({ id: z.number() })).default([]),
  tv_results: z.array(z.object({ id: z.number() })).default([]),
});

const genreList = z.object({ genres: z.array(z.object({ id: z.number(), name: z.string() })) });

const providerList = z.object({
  results: z.array(
    z.object({
      provider_id: z.number(),
      provider_name: z.string(),
      logo_path: nullable,
      display_priorities: z.record(z.string(), z.number()).optional(),
    }),
  ),
});

const tmdbCollection = z.object({
  id: z.number(),
  name: z.string(),
  overview: z.string().nullish(),
  poster_path: nullable,
  parts: z.array(tmdbListItem).default([]),
});

/** A TMDB collection (a film series) with its parts. */
export interface Collection {
  id: number;
  name: string;
  overview: string;
  posterPath: string | null;
  /** The films in release order; unreleased ones last. */
  parts: ListItem[];
}

/** Small in-memory cache: these lists change slowly and are not worth a table. */
function cache<T>(ttl: number, max: number, now: () => number) {
  const map = new Map<string, { at: number; value: T }>();
  const get = async (key: string, load: () => Promise<T>): Promise<T> => {
    const hit = map.get(key);
    if (hit && now() - hit.at < ttl) return hit.value;
    const value = await load();
    map.delete(key);
    map.set(key, { at: now(), value });
    // Oldest first in a Map: drop from the front when full.
    while (map.size > max) map.delete(map.keys().next().value as string);
    return value;
  };
  /** What is already known, however old, without asking for it. */
  return Object.assign(get, { peek: (key: string) => map.get(key)?.value ?? null });
}

/** A title found by an external id. */
export interface ResolveItem {
  ref: string;
  imdb?: string | undefined;
  /** A TVDB series ID (TV Time). */
  tvdb?: number | undefined;
  title?: string | undefined;
  year?: number | null | undefined;
  kind: "movie" | "tv";
}

/** A streaming provider that can be picked as a filter. */
export interface Provider {
  id: number;
  name: string;
  logoPath: string | null;
}

/** One title in a search or discovery list. */
export interface ListItem {
  key: TitleKey;
  kind: "movie" | "tv";
  title: string;
  year: number | null;
  overview: string;
  posterPath: string | null;
  /** The wide image, for a banner (Discover's front). */
  backdropPath?: string | null;
  voteAverage: number | null;
}

/** A person found by a search. */
export interface PersonItem {
  id: number;
  name: string;
  profilePath: string | null;
  knownFor: string | null;
}

/** One page of a list, with a cursor for the next. */
export interface Page {
  items: ListItem[];
  /** Search only: people whose name matched, from the same TMDB answer. */
  people?: PersonItem[];
  nextCursor?: string | undefined;
}

const cursorSchema = z.object({ page: z.number().int().min(1).max(500) });
/** TMDB serves at most 500 pages. */
const MAX_PAGE = 500;

function pageOf(cursor: string | undefined): number | undefined {
  if (!cursor) return 1;
  return decodeCursor(cursor, cursorSchema)?.page;
}

/** A cursor that does not decode to a page number. */
export class BadCursor extends Error {}

function toItem(r: z.infer<typeof tmdbListItem>, fallbackKind?: "movie" | "tv"): ListItem | null {
  const kind = r.media_type === "movie" || r.media_type === "tv" ? r.media_type : fallbackKind;
  if (!kind) return null; // people and anything else
  const date = kind === "movie" ? r.release_date : r.first_air_date;
  return {
    key: titleKey(kind, r.id),
    kind,
    title: (kind === "movie" ? r.title : r.name) ?? "",
    year: date ? Number(date.slice(0, 4)) || null : null,
    overview: r.overview ?? "",
    posterPath: r.poster_path,
    backdropPath: r.backdrop_path ?? null,
    voteAverage: r.vote_average ?? null,
  };
}

function finish(p: z.infer<typeof tmdbPage>, kind?: "movie" | "tv"): Page {
  const items = p.results.map((r) => toItem(r, kind)).filter((x): x is ListItem => x !== null);
  const more = p.page < Math.min(p.total_pages, MAX_PAGE);
  return { items, nextCursor: more ? encodeCursor({ page: p.page + 1 }) : undefined };
}

/** The filters the discovery screen can combine. */
export interface DiscoverFilters {
  list: "trending" | "popular" | "upcoming" | "anticipated" | "top_rated";
  kind: "movie" | "tv" | "all";
  genre?: number | undefined;
  /** A TMDB network (series) or production company (films): Discover's network and studio tiles. */
  network?: number | undefined;
  year?: number | undefined;
  minRating?: number | undefined;
  /** Original language, ISO 639-1. */
  language?: string | undefined;
  provider?: string | undefined;
  country?: string | undefined;
  cursor?: string | undefined;
}

const GENRE_TTL = 24 * 3_600_000;
const LOGO_TTL = 7 * 24 * 3_600_000;
const brandSchema = z.object({ logo_path: z.string().nullable().optional() });

export function createBrowse(tmdb: Tmdb, languages: () => string[], now: () => number = Date.now) {
  const genreCache = new Map<string, { at: number; list: { id: number; name: string }[] }>();
  const primary = () => languages()[0] ?? "en-US";

  async function genres(kind: "movie" | "tv", lang = primary()) {
    const cacheKey = `${kind}:${lang}`;
    const hit = genreCache.get(cacheKey);
    if (hit && now() - hit.at < GENRE_TTL) return hit.list;
    const r = await tmdb.get(`/genre/${kind}/list`, { language: lang }, genreList);
    genreCache.set(cacheKey, { at: now(), list: r.genres });
    return r.genres;
  }

  const artCache = new Map<string, { at: number; art: Record<string, string> }>();

  /**
   * A picture per genre for the browse tiles: the wide image of its most popular title, each
   * image used once so neighbouring tiles differ. One TMDB call per genre, kept for a day.
   */
  async function genreArt(kind: "movie" | "tv"): Promise<Record<string, string>> {
    const language = primary();
    const cacheKey = `${kind}:${language}`;
    const hit = artCache.get(cacheKey);
    if (hit && now() - hit.at < GENRE_TTL) return hit.art;
    const list = await genres(kind, language);
    const pages = await Promise.all(
      list.map(async (g) => ({
        id: g.id,
        p: await tmdb
          .get(
            `/discover/${kind}`,
            { language, include_adult: false, with_genres: g.id, sort_by: "popularity.desc" },
            tmdbPage,
          )
          .catch(() => null),
      })),
    );
    const used = new Set<string>();
    const art: Record<string, string> = {};
    for (const { id, p } of pages) {
      const pick = p?.results.find((r) => r.backdrop_path && !used.has(r.backdrop_path));
      if (pick?.backdrop_path) {
        used.add(pick.backdrop_path);
        art[String(id)] = pick.backdrop_path;
      }
    }
    artCache.set(cacheKey, { at: now(), art });
    return art;
  }

  const logoCache = new Map<string, { at: number; logo: string | null }>();

  /**
   * The logos of networks (series) and studios (films), by "tv:213" or "movie:41077": one TMDB call
   * each the first time, then kept for a week. Unknown ones get null.
   */
  async function logos(refs: string[]): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    await Promise.all(
      refs.map(async (ref) => {
        const hit = logoCache.get(ref);
        if (hit && now() - hit.at < LOGO_TTL) {
          out[ref] = hit.logo;
          return;
        }
        const [kind, id] = ref.split(":");
        const path = kind === "tv" ? `/network/${id}` : `/company/${id}`;
        const r = await tmdb.get(path, {}, brandSchema).catch(() => null);
        const logo = r?.logo_path ?? null;
        logoCache.set(ref, { at: now(), logo });
        out[ref] = logo;
      }),
    );
    return out;
  }

  const providerCache = new Map<string, { at: number; list: Provider[] }>();

  /** Streaming services available in a country, most used first; films and series merged. */
  async function providers(country: string): Promise<Provider[]> {
    const hit = providerCache.get(country);
    if (hit && now() - hit.at < GENRE_TTL) return hit.list;
    const language = primary();
    const [movies, shows] = await Promise.all(
      (["movie", "tv"] as const).map((kind) =>
        tmdb.get(`/watch/providers/${kind}`, { watch_region: country, language }, providerList),
      ),
    );
    const byId = new Map<number, Provider & { priority: number }>();
    for (const p of [...(movies?.results ?? []), ...(shows?.results ?? [])]) {
      const priority = p.display_priorities?.[country] ?? 1000;
      const known = byId.get(p.provider_id);
      if (known) known.priority = Math.min(known.priority, priority);
      else
        byId.set(p.provider_id, {
          id: p.provider_id,
          name: p.provider_name,
          logoPath: p.logo_path,
          priority,
        });
    }
    const list = [...byId.values()]
      .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
      .slice(0, 60)
      .map(({ id, name, logoPath }) => ({ id, name, logoPath }));
    providerCache.set(country, { at: now(), list });
    return list;
  }

  const recommendationCache = cache<ListItem[]>(GENRE_TTL, 500, now);
  const collectionCache = cache<Collection>(GENRE_TTL, 200, now);

  /** "More like this": TMDB's recommendations for a title, first page. */
  function recommendations(kind: "movie" | "tv", id: number): Promise<ListItem[]> {
    const language = primary();
    return recommendationCache(`${kind}:${id}:${language}`, async () => {
      const r = await tmdb.get(`/${kind}/${id}/recommendations`, { language }, tmdbPage);
      return finish(r, kind).items;
    });
  }

  /** The recommendations already in memory, or null: for a page that must not wait for TMDB. */
  const knownRecommendations = (kind: "movie" | "tv", id: number) =>
    recommendationCache.peek(`${kind}:${id}:${primary()}`);

  /** A film series (TMDB collection) with its parts in release order. */
  function collection(id: number): Promise<Collection> {
    const language = primary();
    return collectionCache(`${id}:${language}`, async () => {
      const c = await tmdb.get(`/collection/${id}`, { language }, tmdbCollection);
      const parts = c.parts
        .map((p) => toItem(p, "movie"))
        .filter((x): x is ListItem => x !== null)
        .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
      return {
        id: c.id,
        name: c.name,
        overview: c.overview ?? "",
        posterPath: c.poster_path,
        parts,
      };
    });
  }

  /**
   * What an importer needs: the TMDB title for an IMDb or TVDB ID, or for a name and a year.
   * `failed` marks an answer TMDB never gave, apart from a title it does not know.
   */
  async function resolve(
    items: ResolveItem[],
  ): Promise<{ ref: string; key: TitleKey | null; failed?: true }[]> {
    const language = primary();
    const norm = (t: string) =>
      t
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
    return Promise.all(
      items.map(async (it) => {
        try {
          if (it.imdb) {
            const r = await tmdb.get(
              `/find/${it.imdb}`,
              { external_source: "imdb_id" },
              findResult,
            );
            const hit = it.kind === "movie" ? r.movie_results[0] : r.tv_results[0];
            // A film IMDb calls a series, or the other way round, is still the same title.
            const other = it.kind === "movie" ? r.tv_results[0] : r.movie_results[0];
            if (hit) return { ref: it.ref, key: titleKey(it.kind, hit.id) };
            if (other)
              return { ref: it.ref, key: titleKey(it.kind === "movie" ? "tv" : "movie", other.id) };
            // An IMDb ID TMDB does not know: a TVDB ID or the name (Simkl gives all) may still find it.
          }
          if (it.tvdb) {
            const r = await tmdb.get(
              `/find/${it.tvdb}`,
              { external_source: "tvdb_id" },
              findResult,
            );
            const hit = r.tv_results[0] ?? r.movie_results[0];
            if (hit)
              return { ref: it.ref, key: titleKey(r.tv_results[0] ? "tv" : "movie", hit.id) };
            // TVDB IDs TMDB does not know: the name still may find it.
          }
          if (!it.title) return { ref: it.ref, key: null };
          const q: Record<string, string | number | boolean | undefined> = {
            query: it.title,
            language,
            include_adult: false,
            ...(it.year
              ? it.kind === "movie"
                ? { year: it.year }
                : { first_air_date_year: it.year }
              : {}),
          };
          const r = await tmdb.get(`/search/${it.kind}`, q, tmdbPage);
          const wanted = norm(it.title);
          const year = (x: z.infer<typeof tmdbListItem>) =>
            Number((it.kind === "movie" ? x.release_date : x.first_air_date)?.slice(0, 4)) || null;
          const near = r.results.filter((x) => !it.year || Math.abs((year(x) ?? 0) - it.year) <= 1);
          // The exact name first; otherwise TMDB's own first answer for that year.
          const exact = near.find(
            (x) => norm((it.kind === "movie" ? x.title : x.name) ?? "") === wanted,
          );
          const hit = exact ?? (it.year ? near[0] : undefined);
          return { ref: it.ref, key: hit ? titleKey(it.kind, hit.id) : null };
        } catch (e) {
          // A key that does not work stops the import with a clear message; other failures leave
          // this title unmatched, and a second run tries again.
          if (e instanceof TmdbAuthError) throw e;
          return { ref: it.ref, key: null, ...(isTmdbOutage(e) ? { failed: true as const } : {}) };
        }
      }),
    );
  }

  /**
   * The series TMDB has under exactly this name, with the year each began: a revival TMDB keeps as
   * its own show (a server files its seasons under the first one).
   */
  async function showsNamed(title: string): Promise<{ key: TitleKey; year: number | null }[]> {
    const norm = (t: string) =>
      t
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
    const wanted = norm(title);
    if (!wanted) return [];
    const r = await tmdb.get(
      "/search/tv",
      { query: title, language: primary(), include_adult: false },
      tmdbPage,
    );
    return r.results
      .filter((x) => norm(x.name ?? "") === wanted)
      .map((x) => ({
        key: titleKey("tv", x.id),
        year: Number(x.first_air_date?.slice(0, 4)) || null,
      }));
  }

  async function search(q: string, cursor?: string): Promise<Page> {
    const page = pageOf(cursor);
    if (page === undefined) throw new BadCursor();
    const r = await tmdb.get(
      "/search/multi",
      { query: q, page, language: primary(), include_adult: false },
      tmdbPage,
    );
    const people = r.results
      .filter((x) => x.media_type === "person" && x.name)
      .map((x) => ({
        id: x.id,
        name: x.name as string,
        profilePath: x.profile_path,
        knownFor: x.known_for_department ?? null,
      }));
    return { ...finish(r), people };
  }

  async function discover(f: DiscoverFilters): Promise<Page> {
    const page = pageOf(f.cursor);
    if (page === undefined) throw new BadCursor();
    const language = primary();

    if (f.list === "trending") {
      const path = f.kind === "all" ? "/trending/all/week" : `/trending/${f.kind}/week`;
      const r = await tmdb.get(path, { page, language }, tmdbPage);
      return finish(r, f.kind === "all" ? undefined : f.kind);
    }

    // Popular and upcoming use /discover so that the same filters apply to both. "All" is films
    // and series side by side: two calls, merged by popularity.
    const kinds = f.kind === "all" ? (["movie", "tv"] as const) : ([f.kind] as const);
    const today = new Date(now()).toISOString().slice(0, 10);
    const pages = await Promise.all(
      kinds.map(async (kind) => {
        const dateField = kind === "movie" ? "primary_release_date" : "first_air_date";
        const q: Record<string, string | number | boolean | undefined> = {
          page,
          language,
          include_adult: false,
          with_genres: f.genre,
          with_original_language: f.language,
          [kind === "tv" ? "with_networks" : "with_companies"]: f.network,
          "vote_average.gte": f.minRating,
          // Top rated needs enough votes, or a film with three perfect ratings wins.
          "vote_count.gte": f.list === "top_rated" ? 300 : f.minRating ? 50 : undefined,
          [kind === "movie" ? "primary_release_year" : "first_air_date_year"]: f.year,
          with_watch_providers: f.provider,
          watch_region: f.provider ? f.country : undefined,
          sort_by:
            f.list === "upcoming"
              ? `${dateField}.asc`
              : f.list === "top_rated"
                ? "vote_average.desc"
                : "popularity.desc",
          [`${dateField}.gte`]:
            f.list === "upcoming" || f.list === "anticipated" ? today : undefined,
        };
        return { kind, p: await tmdb.get(`/discover/${kind}`, q, tmdbPage) };
      }),
    );
    if (pages.length === 1 && pages[0]) return finish(pages[0].p, pages[0].kind);
    const merged = pages.flatMap(({ kind, p }) => p.results.map((r) => ({ r, kind })));
    merged.sort((a, b) => (b.r.popularity ?? 0) - (a.r.popularity ?? 0));
    const items = merged
      .map(({ r, kind }) => toItem(r, kind))
      .filter((x): x is ListItem => x !== null);
    const more = pages.some(({ p }) => p.page < Math.min(p.total_pages, MAX_PAGE));
    return { items, nextCursor: more ? encodeCursor({ page: page + 1 }) : undefined };
  }

  /** Share to add: an IMDb link carries an ID, not a name; TMDB can look the title up by it. */
  async function findByImdb(imdbId: string): Promise<TitleKey | null> {
    const r = await tmdb.get(`/find/${imdbId}`, { external_source: "imdb_id" }, findResult);
    const tv = r.tv_results[0];
    const movie = r.movie_results[0];
    if (tv) return titleKey("tv", tv.id);
    if (movie) return titleKey("movie", movie.id);
    return null;
  }

  return {
    search,
    discover,
    genres,
    genreArt,
    logos,
    providers,
    recommendations,
    knownRecommendations,
    collection,
    resolve,
    showsNamed,
    findByImdb,
  };
}

export type Browse = ReturnType<typeof createBrowse>;
