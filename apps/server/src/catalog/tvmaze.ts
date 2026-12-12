// The TVmaze client, used only for exact episode air times.

import { z } from "zod";
import { createLimiter } from "./tmdb.ts";

/** The TVmaze API address. */
export const TVMAZE_API = "https://api.tvmaze.com";

/** A TVmaze request that failed; `status` is the HTTP status. */
export class TvmazeError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** What the client needs: optional overrides for tests and the request rate. */
export interface TvmazeOptions {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** TVmaze allows 20 requests per 10 s per address; we stay far below (ADR 0005). */
  ratePerSecond?: number;
  /** Overrides the TVmaze address (tests and mirrors). */
  baseUrl?: string;
  timeoutMs?: number;
}

const showSchema = z.object({ id: z.number() });

/** Trimmed: specials have no number, and a time may be missing for episodes not yet scheduled. */
const episodeSchema = z.object({
  season: z.number(),
  number: z.number().nullable(),
  airstamp: z.string().nullish(),
});
const episodesSchema = z.array(episodeSchema);

/** An episode as TVmaze lists it. */
export type TvmazeEpisode = z.infer<typeof episodeSchema>;

/**
 * TVmaze supplies exact air times, looked up by IMDb or TVDB ID (ADR 0005). It needs no key
 * and sends nothing about the user: only the public IDs of the series.
 */
export function createTvmaze(o: TvmazeOptions) {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const limit = createLimiter(o.ratePerSecond ?? 4, now, sleep);
  const timeoutMs = o.timeoutMs ?? 10_000;
  const base = o.baseUrl ?? TVMAZE_API;

  /** The parsed body, or null for a 404 ("TVmaze does not know it"). */
  async function get<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
    for (let attempt = 0; ; attempt++) {
      await limit();
      const res = await f(`${base}${path}`, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429 && attempt < 2) {
        const wait = Number(res.headers.get("retry-after") ?? "2");
        await sleep(Math.min(10, Number.isFinite(wait) ? wait : 2) * 1000);
        continue;
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new TvmazeError(res.status, `TVmaze ${path} answered ${res.status}`);
      return schema.parse(await res.json());
    }
  }

  /** TVmaze's ID for a show: by IMDb ID first, then by TVDB ID. */
  async function findShow(ids: {
    imdbId: string | null;
    tvdbId: number | null;
  }): Promise<number | null> {
    if (ids.imdbId) {
      const s = await get(`/lookup/shows?imdb=${encodeURIComponent(ids.imdbId)}`, showSchema);
      if (s) return s.id;
    }
    if (ids.tvdbId) {
      const s = await get(`/lookup/shows?thetvdb=${ids.tvdbId}`, showSchema);
      if (s) return s.id;
    }
    return null;
  }

  async function episodes(showId: number): Promise<TvmazeEpisode[]> {
    return (await get(`/shows/${showId}/episodes`, episodesSchema)) ?? [];
  }

  return { findShow, episodes };
}

export type Tvmaze = ReturnType<typeof createTvmaze>;
