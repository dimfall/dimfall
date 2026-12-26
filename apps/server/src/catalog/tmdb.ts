// The TMDB client: rate limited, with a typed answer per call, plus the schemas of the answers we use.

import { z } from "zod";
import { tmdbCompanySchema, tmdbCrewSchema, tmdbVideosSchema } from "./extras.ts";

/** The TMDB API address. */
export const TMDB_API = "https://api.themoviedb.org/3";
/** The TMDB image address. */
export const TMDB_IMAGES = "https://image.tmdb.org/t/p";

/** A TMDB request that failed; `status` is the HTTP status. */
export class TmdbError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** TMDB refused the credential: the instance keeps serving its cache and asks for an own key. */
export class TmdbAuthError extends TmdbError {}

/** Whether a failure says nothing about the title: TMDB away, refusing, or too busy. */
export function isTmdbOutage(e: unknown): boolean {
  if (e instanceof TmdbError) return e.status !== 404;
  const name = (e as Error | undefined)?.name;
  return e instanceof TypeError || name === "TimeoutError" || name === "AbortError";
}

/** What the client needs: a credential and optional overrides for tests. */
export interface TmdbOptions {
  /** The current credential (ADR 0005 order is resolved by the caller). Undefined: no key yet. */
  credential: () => string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Requests per second; TMDB allows about 40, we stay well below (ADR 0005). */
  ratePerSecond?: number;
  /** Overrides the TMDB API address (tests and mirrors). */
  baseUrl?: string;
  timeoutMs?: number;
}

/** A v4 Read Access Token is a JWT; anything else is a v3 API key (ADR 0017). */
export function isReadAccessToken(credential: string): boolean {
  return credential.startsWith("eyJ") && credential.split(".").length === 3;
}

/** A token bucket: `rate` tokens per second, bursts up to `rate`. */
export function createLimiter(
  rate: number,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
) {
  let tokens = rate;
  let last = now();
  let queue = Promise.resolve();
  const take = async () => {
    for (;;) {
      const t = now();
      tokens = Math.min(rate, tokens + ((t - last) / 1000) * rate);
      last = t;
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      await sleep(Math.ceil(((1 - tokens) / rate) * 1000));
    }
  };
  // Serialise waiters so they are served in order.
  return () => {
    const turn = queue.then(take);
    queue = turn.catch(() => {});
    return turn;
  };
}

/** Query parameters of a TMDB call; undefined values are left out. */
export type Query = Record<string, string | number | boolean | undefined>;

/** Creates the TMDB client. */
export function createTmdb(o: TmdbOptions) {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const limit = createLimiter(o.ratePerSecond ?? 20, now, sleep);
  const timeoutMs = o.timeoutMs ?? 10_000;

  async function get<T>(path: string, query: Query, schema: z.ZodType<T>): Promise<T> {
    const credential = o.credential();
    if (!credential) throw new TmdbAuthError(401, "No TMDB key configured");
    const url = new URL(`${o.baseUrl ?? TMDB_API}${path}`);
    for (const [k, v] of Object.entries(query))
      if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: "application/json" };
    if (isReadAccessToken(credential)) headers.authorization = `Bearer ${credential}`;
    else url.searchParams.set("api_key", credential);

    for (let attempt = 0; ; attempt++) {
      await limit();
      const res = await f(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429 && attempt < 2) {
        const wait = Number(res.headers.get("retry-after") ?? "1");
        await sleep(Math.min(10, Number.isFinite(wait) ? wait : 1) * 1000);
        continue;
      }
      if (res.status === 401) throw new TmdbAuthError(401, "TMDB refused the key");
      if (!res.ok) throw new TmdbError(res.status, `TMDB ${path} answered ${res.status}`);
      // External payloads are parsed before use (server rules).
      return schema.parse(await res.json());
    }
  }

  return { get };
}

export type Tmdb = ReturnType<typeof createTmdb>;

// ---------------------------------------------------------------- response schemas (trimmed)

const nullableString = z
  .string()
  .nullish()
  .transform((v) => v ?? null);

/** A cast entry in a TMDB credits answer. */
export const tmdbCastSchema = z.object({
  id: z.number(),
  name: z.string(),
  character: z.string().nullish(),
  profile_path: nullableString,
  order: z.number().optional(),
});

const tmdbProvider = z.object({
  provider_id: z.number(),
  provider_name: z.string(),
  logo_path: nullableString,
  display_priority: z.number(),
});

/** The watch providers of a TMDB title, by country. */
export const tmdbProvidersSchema = z.object({
  results: z
    .record(
      z.string(),
      z.object({
        flatrate: z.array(tmdbProvider).optional(),
        free: z.array(tmdbProvider).optional(),
        ads: z.array(tmdbProvider).optional(),
        rent: z.array(tmdbProvider).optional(),
        buy: z.array(tmdbProvider).optional(),
      }),
    )
    .default({}),
});

/** An episode in a TMDB season answer. */
export const tmdbEpisodeSchema = z.object({
  id: z.number(),
  season_number: z.number(),
  episode_number: z.number(),
  name: z.string().nullish(),
  overview: z.string().nullish(),
  air_date: nullableString,
  runtime: z.number().nullish(),
  still_path: nullableString,
});

/** A TMDB season with its episodes. */
export const tmdbSeasonSchema = z.object({
  id: z.number().optional(),
  season_number: z.number(),
  name: z.string().nullish(),
  air_date: nullableString,
  episode_count: z.number().optional(),
  poster_path: nullableString,
  episodes: z.array(tmdbEpisodeSchema).optional(),
});

const common = {
  id: z.number(),
  overview: z.string().nullish(),
  tagline: z.string().nullish(),
  genres: z.array(z.object({ id: z.number() })).default([]),
  original_language: z.string().nullish(),
  poster_path: nullableString,
  backdrop_path: nullableString,
  status: z.string().nullish(),
  vote_average: z.number().nullish(),
  vote_count: z.number().nullish(),
  credits: z
    .object({
      cast: z.array(tmdbCastSchema).default([]),
      crew: z.array(tmdbCrewSchema).default([]),
    })
    .optional(),
  videos: tmdbVideosSchema.optional(),
  "watch/providers": tmdbProvidersSchema.optional(),
};

/** A TMDB film with the sub-answers we ask for. */
export const tmdbMovieSchema = z.object({
  ...common,
  title: z.string(),
  original_title: z.string(),
  release_date: nullableString,
  runtime: z.number().nullish(),
  imdb_id: nullableString,
  belongs_to_collection: z.object({ id: z.number() }).nullish(),
  production_companies: z.array(tmdbCompanySchema).default([]),
});

/** A TMDB series with the sub-answers we ask for. */
export const tmdbTvSchema = z
  .object({
    ...common,
    name: z.string(),
    original_name: z.string(),
    first_air_date: nullableString,
    last_air_date: nullableString,
    next_episode_to_air: z.object({ air_date: nullableString }).nullish(),
    episode_run_time: z.array(z.number()).default([]),
    number_of_seasons: z.number().nullish(),
    seasons: z.array(tmdbSeasonSchema).default([]),
    external_ids: z.object({ imdb_id: nullableString, tvdb_id: z.number().nullish() }).optional(),
    created_by: z.array(z.object({ name: z.string() })).default([]),
    networks: z.array(tmdbCompanySchema).default([]),
  })
  // `append_to_response=season/1,...` adds keys like "season/1".
  .catchall(z.unknown());

export type TmdbMovie = z.infer<typeof tmdbMovieSchema>;
export type TmdbTv = z.infer<typeof tmdbTvSchema>;
export type TmdbSeason = z.infer<typeof tmdbSeasonSchema>;
