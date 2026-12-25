// The title catalog: fetches titles from TMDB, stores them with their seasons and episodes,
// and refreshes them on a schedule.

import { parseTitleKey, showState, type TitleKey, titleKey } from "@dimfall/core";
import { and, asc, eq, gt, inArray, lte, notInArray } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import {
  availability,
  type CastMember,
  episodes,
  episodeTexts,
  seasons,
  titles,
  titleTexts,
} from "../db/schema/catalog.ts";
import { movieExtras, tvExtras } from "./extras.ts";
import {
  type Tmdb,
  type TmdbMovie,
  type TmdbSeason,
  type TmdbTv,
  tmdbMovieSchema,
  tmdbSeasonSchema,
  tmdbTvSchema,
} from "./tmdb.ts";

const DAY = 86_400_000;
/** TMDB allows 20 sub-requests per call. */
const SEASONS_PER_CALL = 20;
const DEFAULT_EPISODE_MINUTES = 45;
const CAST_SIZE = 15;

/**
 * What the catalog needs: the database, a TMDB client, the metadata languages and an update hook.
 */
export interface CatalogOptions {
  /** Titles only known from a media server, which nobody tracks. */
  libraryOnly?: () => ReadonlySet<string>;
  db: NodeSQLiteDatabase;
  tmdb: Tmdb;
  /** Metadata languages, first one primary (e.g. ["nl-BE", "en-US"]). */
  languages: () => string[];
  now?: () => number;
  /** Called after a title was stored or refreshed (derived tracking rows depend on it). */
  onUpdated?: (key: TitleKey) => void;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * When to look again (ADR 0005): running and upcoming series daily, upcoming films weekly,
 * everything else monthly. The daily `/changes` job pulls a title forward when TMDB edits it.
 */
export function nextRefresh(kind: "movie" | "tv", state: string, now: number): number {
  if (kind === "tv" && (state === "returning" || state === "upcoming")) return now + DAY;
  if (kind === "movie" && state === "upcoming") return now + 7 * DAY;
  return now + 30 * DAY;
}

function castOf(
  credits:
    | {
        cast: {
          id: number;
          name: string;
          character?: string | null;
          profile_path: string | null;
        }[];
      }
    | undefined,
): CastMember[] {
  return (credits?.cast ?? []).slice(0, CAST_SIZE).map((c) => ({
    personId: c.id,
    name: c.name,
    character: c.character ?? "",
    profilePath: c.profile_path,
  }));
}

/** How often a title is refreshed that is only known from someone's media server. */
const LIBRARY_ONLY_MS = 30 * DAY;

export function createCatalog(o: CatalogOptions) {
  const { db, tmdb } = o;
  const now = o.now ?? Date.now;
  const inflight = new Map<TitleKey, Promise<void>>();

  function writeProviders(key: TitleKey, data: TmdbMovie["watch/providers"]) {
    db.delete(availability).where(eq(availability.titleKey, key)).run();
    const rows: (typeof availability.$inferInsert)[] = [];
    for (const [country, offer] of Object.entries(data?.results ?? {})) {
      for (const type of ["flatrate", "free", "ads", "rent", "buy"] as const) {
        for (const p of offer[type] ?? []) {
          rows.push({
            titleKey: key,
            country,
            providerId: p.provider_id,
            providerName: p.provider_name,
            logoPath: p.logo_path,
            type,
            priority: p.display_priority,
          });
        }
      }
    }
    if (rows.length) db.insert(availability).values(rows).onConflictDoNothing().run();
  }

  const refreshAfter = (key: TitleKey, kind: "movie" | "tv", state: string, t: number) =>
    o.libraryOnly?.().has(key) ? t + LIBRARY_ONLY_MS : nextRefresh(kind, state, t);

  function writeTexts(
    key: TitleKey,
    lang: string,
    name: string | null,
    overview?: string | null,
    tagline?: string | null,
  ) {
    db.insert(titleTexts)
      .values({ titleKey: key, lang, name, overview: overview || null, tagline: tagline || null })
      .onConflictDoUpdate({
        target: [titleTexts.titleKey, titleTexts.lang],
        set: { name, overview: overview || null, tagline: tagline || null },
      })
      .run();
  }

  async function fetchMovie(tmdbId: number) {
    const [primary = "en-US", ...others] = o.languages();
    const m = await tmdb.get(
      `/movie/${tmdbId}`,
      { language: primary, append_to_response: "credits,watch/providers,videos" },
      tmdbMovieSchema,
    );
    const extra = await Promise.all(
      others.map((lang) =>
        tmdb
          .get(`/movie/${tmdbId}`, { language: lang }, tmdbMovieSchema)
          .then((r) => ({ lang, r })),
      ),
    );
    const key = titleKey("movie", tmdbId);
    const t = now();
    const state = showState("movie", m.status, m.release_date, isoDay(t));
    db.transaction(() => {
      db.insert(titles)
        .values({
          key,
          kind: "movie",
          tmdbId,
          imdbId: m.imdb_id,
          tvdbId: null,
          originalTitle: m.original_title,
          originalLanguage: m.original_language ?? null,
          firstDate: m.release_date,
          lastAirDate: null,
          nextEpisodeAirDate: null,
          tmdbStatus: m.status ?? null,
          genreIds: m.genres.map((g) => g.id),
          runtime: m.runtime || null,
          posterPath: m.poster_path,
          backdropPath: m.backdrop_path,
          collectionId: m.belongs_to_collection?.id ?? null,
          voteAverage: m.vote_average ?? null,
          voteCount: m.vote_count ?? null,
          seasonCount: null,
          cast: castOf(m.credits),
          extras: movieExtras(m, primary),
          fetchedAt: t,
          refreshAt: refreshAfter(key, "movie", state, t),
        })
        .onConflictDoUpdate({
          target: titles.key,
          set: {
            imdbId: m.imdb_id,
            originalTitle: m.original_title,
            firstDate: m.release_date,
            tmdbStatus: m.status ?? null,
            genreIds: m.genres.map((g) => g.id),
            runtime: m.runtime || null,
            posterPath: m.poster_path,
            backdropPath: m.backdrop_path,
            collectionId: m.belongs_to_collection?.id ?? null,
            voteAverage: m.vote_average ?? null,
            voteCount: m.vote_count ?? null,
            cast: castOf(m.credits),
            extras: movieExtras(m, primary),
            fetchedAt: t,
            refreshAt: refreshAfter(key, "movie", state, t),
          },
        })
        .run();
      writeTexts(key, primary, m.title, m.overview, m.tagline);
      for (const { lang, r } of extra) writeTexts(key, lang, r.title, r.overview, r.tagline);
      writeProviders(key, m["watch/providers"]);
    });
  }

  async function fetchTv(tmdbId: number) {
    const [primary = "en-US", ...others] = o.languages();
    const base = await tmdb.get(
      `/tv/${tmdbId}`,
      { language: primary, append_to_response: "credits,watch/providers,external_ids,videos" },
      tmdbTvSchema,
    );
    // Season details (with episodes), in batches of appended sub-requests.
    const numbers = base.seasons.map((s) => s.season_number);
    const details = new Map<string, TmdbSeason[]>();
    const titleTextsByLang = new Map<
      string,
      { name: string; overview?: string | null; tagline?: string | null }
    >();
    for (const lang of [primary, ...others]) {
      const list: TmdbSeason[] = [];
      for (let i = 0; i < numbers.length; i += SEASONS_PER_CALL) {
        const chunk = numbers.slice(i, i + SEASONS_PER_CALL);
        const r = await tmdb.get(
          `/tv/${tmdbId}`,
          { language: lang, append_to_response: chunk.map((n) => `season/${n}`).join(",") },
          tmdbTvSchema,
        );
        for (const n of chunk) {
          const parsed = tmdbSeasonSchema.safeParse(r[`season/${n}`]);
          if (parsed.success) list.push(parsed.data);
          // A season missing from the main language would make its episodes look deleted:
          // refuse the whole write and keep what is cached. Other languages only lose texts.
          else if (lang === primary)
            throw new Error(`TMDB returned no usable season ${n} for tv:${tmdbId}`);
        }
        if (lang !== primary && i === 0) {
          titleTextsByLang.set(lang, { name: r.name, overview: r.overview, tagline: r.tagline });
        }
      }
      details.set(lang, list);
    }
    writeTv(tmdbId, base, primary, details, titleTextsByLang);
  }

  function writeTv(
    tmdbId: number,
    s: TmdbTv,
    primary: string,
    details: Map<string, TmdbSeason[]>,
    otherTexts: Map<string, { name: string; overview?: string | null; tagline?: string | null }>,
  ) {
    const key = titleKey("tv", tmdbId);
    const t = now();
    const state = showState("tv", s.status, s.first_air_date, isoDay(t));
    const seriesMinutes = s.episode_run_time[0] ?? null;
    const primarySeasons = details.get(primary) ?? [];
    const keepIds: number[] = [];

    db.transaction(() => {
      const values = {
        imdbId: s.external_ids?.imdb_id ?? null,
        tvdbId: s.external_ids?.tvdb_id ?? null,
        originalTitle: s.original_name,
        originalLanguage: s.original_language ?? null,
        firstDate: s.first_air_date,
        lastAirDate: s.last_air_date,
        nextEpisodeAirDate: s.next_episode_to_air?.air_date ?? null,
        tmdbStatus: s.status ?? null,
        genreIds: s.genres.map((g) => g.id),
        runtime: seriesMinutes,
        posterPath: s.poster_path,
        backdropPath: s.backdrop_path,
        voteAverage: s.vote_average ?? null,
        voteCount: s.vote_count ?? null,
        seasonCount: s.number_of_seasons ?? null,
        cast: castOf(s.credits),
        extras: tvExtras(s, primary),
        fetchedAt: t,
        refreshAt: refreshAfter(key, "tv", state, t),
      };
      db.insert(titles)
        .values({ key, kind: "tv", tmdbId, collectionId: null, ...values })
        .onConflictDoUpdate({ target: titles.key, set: values })
        .run();
      writeTexts(key, primary, s.name, s.overview, s.tagline);
      for (const [lang, x] of otherTexts) writeTexts(key, lang, x.name, x.overview, x.tagline);
      writeProviders(key, s["watch/providers"]);

      db.delete(seasons).where(eq(seasons.titleKey, key)).run();
      for (const season of s.seasons) {
        db.insert(seasons)
          .values({
            titleKey: key,
            number: season.season_number,
            tmdbId: season.id ?? null,
            name: season.name ?? null,
            airDate: season.air_date,
            episodeCount: season.episode_count ?? 0,
            posterPath: season.poster_path,
          })
          .run();
      }
      for (const season of primarySeasons) {
        for (const e of season.episodes ?? []) {
          keepIds.push(e.id);
          const runtime = e.runtime ?? seriesMinutes ?? DEFAULT_EPISODE_MINUTES;
          const runtimeSource = e.runtime ? "exact" : seriesMinutes ? "series" : "default";
          const row = {
            titleKey: key,
            season: e.season_number,
            number: e.episode_number,
            airDate: e.air_date,
            runtime,
            runtimeSource,
            stillPath: e.still_path,
          } as const;
          db.insert(episodes)
            .values({ id: e.id, ...row })
            .onConflictDoUpdate({ target: episodes.id, set: row })
            .run();
        }
      }
      for (const [lang, list] of details) {
        for (const season of list) {
          for (const e of season.episodes ?? []) {
            const text = { name: e.name || null, overview: e.overview || null };
            db.insert(episodeTexts)
              .values({ episodeId: e.id, lang, ...text })
              .onConflictDoUpdate({
                target: [episodeTexts.episodeId, episodeTexts.lang],
                set: text,
              })
              .run();
          }
        }
      }
      // Episodes TMDB no longer lists. Events keep their own copy of the numbers (ADR 0017).
      if (keepIds.length) {
        const gone = db
          .select({ id: episodes.id })
          .from(episodes)
          .where(and(eq(episodes.titleKey, key), notInArray(episodes.id, keepIds)))
          .all()
          .map((e) => e.id);
        if (gone.length) db.delete(episodeTexts).where(inArray(episodeTexts.episodeId, gone)).run();
        db.delete(episodes)
          .where(and(eq(episodes.titleKey, key), notInArray(episodes.id, keepIds)))
          .run();
      }
    });
  }

  /** Fetches a title from TMDB and stores it. Concurrent calls for one title share the request. */
  function refresh(key: TitleKey): Promise<void> {
    const running = inflight.get(key);
    if (running) return running;
    const { kind, tmdbId } = parseTitleKey(key);
    const p = (kind === "movie" ? fetchMovie(tmdbId) : fetchTv(tmdbId))
      .then(() => o.onUpdated?.(key))
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  function stored(key: TitleKey) {
    return db.select().from(titles).where(eq(titles.key, key)).get();
  }

  /**
   * The title, fetched when unknown. A known title is served from the cache even when TMDB is
   * unreachable; refreshing it is the job's work, not the request's.
   */
  async function ensure(key: TitleKey) {
    const row = stored(key);
    if (row) return row;
    await refresh(key);
    return stored(key);
  }

  /** Fetches a series again when its copy is more than a day old. Says whether it did. */
  async function renew(key: TitleKey): Promise<boolean> {
    const row = stored(key);
    if (!row || row.fetchedAt > now() - DAY) return false;
    try {
      await refresh(key);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Titles that were only on a media server and that someone tracks now: they come off the slow
   * pace, and what TMDB changed in the meantime was skipped, so a stale copy is due at once.
   */
  function hurryTracked() {
    if (!o.libraryOnly) return;
    const t = now();
    const slow = db
      .select({
        key: titles.key,
        kind: titles.kind,
        status: titles.tmdbStatus,
        first: titles.firstDate,
        at: titles.fetchedAt,
      })
      .from(titles)
      .where(and(gt(titles.refreshAt, t), lte(titles.fetchedAt, t - DAY)))
      .all()
      .filter((r) => {
        const state = showState(r.kind, r.status, r.first, isoDay(t));
        return nextRefresh(r.kind, state, r.at) <= t;
      });
    if (!slow.length) return;
    const skip = o.libraryOnly();
    const keys = slow.filter((r) => !skip.has(r.key)).map((r) => r.key);
    for (let i = 0; i < keys.length; i += 500) {
      db.update(titles)
        .set({ refreshAt: t })
        .where(inArray(titles.key, keys.slice(i, i + 500)))
        .run();
    }
  }

  /** Titles that are due, oldest first (the hourly refresh job). */
  async function refreshDue(limit = 200): Promise<number> {
    hurryTracked();
    const due = db
      .select({ key: titles.key })
      .from(titles)
      .where(lte(titles.refreshAt, now()))
      .orderBy(asc(titles.refreshAt))
      .limit(limit)
      .all();
    for (const { key } of due) {
      try {
        await refresh(key as TitleKey);
      } catch {
        // Try again in an hour; the cached copy keeps serving.
        db.update(titles)
          .set({ refreshAt: now() + 3_600_000 })
          .where(eq(titles.key, key))
          .run();
      }
    }
    return due.length;
  }

  /** Pulls titles that TMDB changed since `since` forward in the refresh queue. */
  function markChanged(kind: "movie" | "tv", tmdbIds: number[]) {
    // Changes do not hurry titles nobody tracks: they keep their own slow pace.
    const skip = o.libraryOnly?.();
    const keys = tmdbIds.map((id) => titleKey(kind, id)).filter((k) => !skip?.has(k));
    for (let i = 0; i < keys.length; i += 500) {
      db.update(titles)
        .set({ refreshAt: now() })
        .where(inArray(titles.key, keys.slice(i, i + 500)))
        .run();
    }
  }

  return { ensure, refresh, renew, refreshDue, markChanged, stored, languages: o.languages };
}

export type Catalog = ReturnType<typeof createCatalog>;
