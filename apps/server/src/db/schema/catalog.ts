import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { TitleExtras } from "../../catalog/extras.ts";
import type { ExternalRating } from "../../catalog/ratings.ts";

/**
 * catalog.db (ADR 0003): shared metadata and the jobs table. No personal data; job payloads carry
 * user IDs and file references only. The catalog is a cache that can be refetched from TMDB, so
 * app.db refers to it by TMDB keys only (ADR 0017).
 */
export const jobs = sqliteTable(
  "jobs",
  {
    id: integer().primaryKey(),
    kind: text().notNull(),
    /** Dedupe key: at most one job per key (used for periodic jobs). */
    key: text().unique(),
    user: text(),
    payload: text({ mode: "json" }).$type<unknown>(),
    runAt: integer("run_at").notNull(),
    attempts: integer().notNull().default(0),
    lockedUntil: integer("locked_until"),
    lastError: text("last_error"),
    failedAt: integer("failed_at"),
  },
  (t) => [index("jobs_due").on(t.runAt)],
);

export interface CastMember {
  personId: number;
  name: string;
  character: string;
  profilePath: string | null;
}

/** A film or a series. `key` is `movie:<tmdbId>` or `tv:<tmdbId>`. */
export const titles = sqliteTable(
  "titles",
  {
    key: text().primaryKey(),
    kind: text().$type<"movie" | "tv">().notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    imdbId: text("imdb_id"),
    tvdbId: integer("tvdb_id"),
    /** TVmaze's ID for exact air times; null when it does not know the series. */
    tvmazeId: integer("tvmaze_id"),
    /** When TVmaze was last asked, matched or not. */
    tvmazeCheckedAt: integer("tvmaze_checked_at"),
    originalTitle: text("original_title").notNull(),
    originalLanguage: text("original_language"),
    /** Release date (film) or first air date (series), ISO date. */
    firstDate: text("first_date"),
    lastAirDate: text("last_air_date"),
    nextEpisodeAirDate: text("next_episode_air_date"),
    tmdbStatus: text("tmdb_status"),
    genreIds: text("genre_ids", { mode: "json" }).$type<number[]>().notNull(),
    /** Minutes: the film's runtime, or the series' typical episode length. */
    runtime: integer(),
    posterPath: text("poster_path"),
    backdropPath: text("backdrop_path"),
    collectionId: integer("collection_id"),
    voteAverage: real("vote_average"),
    voteCount: integer("vote_count"),
    seasonCount: integer("season_count"),
    cast: text({ mode: "json" }).$type<CastMember[]>().notNull(),
    /** Crew, companies or networks, and the trailer; null until the title is next fetched. */
    extras: text({ mode: "json" }).$type<TitleExtras>(),
    fetchedAt: integer("fetched_at").notNull(),
    refreshAt: integer("refresh_at").notNull(),
  },
  (t) => [index("titles_refresh").on(t.refreshAt)],
);

/** Texts per language (ADR 0005: the user's language, then English, then the original). */
export const titleTexts = sqliteTable(
  "title_texts",
  {
    titleKey: text("title_key").notNull(),
    lang: text().notNull(),
    name: text(),
    overview: text(),
    tagline: text(),
  },
  (t) => [primaryKey({ columns: [t.titleKey, t.lang] })],
);

export const seasons = sqliteTable(
  "seasons",
  {
    titleKey: text("title_key").notNull(),
    number: integer().notNull(),
    tmdbId: integer("tmdb_id"),
    name: text(),
    airDate: text("air_date"),
    episodeCount: integer("episode_count").notNull(),
    posterPath: text("poster_path"),
  },
  (t) => [primaryKey({ columns: [t.titleKey, t.number] })],
);

/** Episodes are referred to by their TMDB episode ID (ADR 0017). */
export const episodes = sqliteTable(
  "episodes",
  {
    id: integer().primaryKey(),
    titleKey: text("title_key").notNull(),
    season: integer().notNull(),
    number: integer().notNull(),
    airDate: text("air_date"),
    /** Exact UTC air time from TVmaze when known (phase 2). */
    airstamp: integer(),
    runtime: integer(),
    runtimeSource: text("runtime_source").$type<"exact" | "series" | "default">().notNull(),
    stillPath: text("still_path"),
  },
  (t) => [index("episodes_title").on(t.titleKey, t.season, t.number)],
);

export const episodeTexts = sqliteTable(
  "episode_texts",
  {
    episodeId: integer("episode_id").notNull(),
    lang: text().notNull(),
    name: text(),
    overview: text(),
  },
  (t) => [primaryKey({ columns: [t.episodeId, t.lang] })],
);

/** Where to watch, per country (TMDB data from JustWatch, shown with attribution). */
export const availability = sqliteTable(
  "availability",
  {
    titleKey: text("title_key").notNull(),
    country: text().notNull(),
    providerId: integer("provider_id").notNull(),
    providerName: text("provider_name").notNull(),
    logoPath: text("logo_path"),
    type: text().$type<"flatrate" | "free" | "ads" | "rent" | "buy">().notNull(),
    priority: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.titleKey, t.country, t.providerId, t.type] })],
);

/** The poster and backdrop cache under DATA_DIR/images, with an LRU size limit (ADR 0005). */
export const imageCache = sqliteTable(
  "image_cache",
  {
    path: text().primaryKey(),
    bytes: integer().notNull(),
    lastUsedAt: integer("last_used_at").notNull(),
  },
  (t) => [index("image_cache_lru").on(t.lastUsedAt)],
);

/**
 * Scores from MDBList (IMDb, Rotten Tomatoes, Metacritic, Letterboxd), per title, refreshed weekly
 * by a job (S5). `ratings` is null until the first fetch; an empty list means none known.
 */
export const externalRatings = sqliteTable(
  "external_ratings",
  {
    titleKey: text("title_key").primaryKey(),
    ratings: text({ mode: "json" }).$type<ExternalRating[]>(),
    fetchedAt: integer("fetched_at"),
    refreshAt: integer("refresh_at").notNull(),
  },
  (t) => [index("external_ratings_refresh").on(t.refreshAt)],
);
