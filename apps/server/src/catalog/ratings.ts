// External scores (IMDb, Rotten Tomatoes and others) from MDBList, refreshed slowly.

import { parseTitleKey, type TitleKey } from "@dimfall/core";
import { asc, eq, lte } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { z } from "zod";
import { externalRatings } from "../db/schema/catalog.ts";

/** The MDBList API address. */
export const MDBLIST_API = "https://api.mdblist.com";

/** The scores we show; MDBList returns more (Trakt, TMDB, Roger Ebert, MyAnimeList). */
export const RATING_SOURCES = ["imdb", "tomatoes", "popcorn", "metacritic", "letterboxd"] as const;
/** One of the sources we show. */
export type RatingSource = (typeof RATING_SOURCES)[number];

/** One score for a title. */
export interface ExternalRating {
  source: RatingSource;
  /** As the source shows it: IMDb out of 10, Rotten Tomatoes and Metacritic in %, Letterboxd out of 5. */
  value: number;
  votes: number | null;
}

const DAY = 86_400_000;
/** Scores change slowly; once a week is plenty (S5) and keeps us far under the free limit. */
const REFRESH_MS = 7 * DAY;
/** A title MDBList does not know is asked again after a month. */
const MISSING_MS = 30 * DAY;
/** Stop for the day before the limit is reached, so other apps on the same key keep some room. */
const KEEP_REMAINING = 25;

const mdblistSchema = z.object({
  ratings: z
    .array(
      z.object({
        source: z.string(),
        value: z.number().nullish(),
        votes: z.number().nullish(),
      }),
    )
    .default([]),
});

/**
 * What the ratings service needs: the database, a key and optional overrides for tests.
 */
export interface RatingsOptions {
  db: NodeSQLiteDatabase;
  apiKey: () => string | undefined;
  now?: () => number;
  fetch?: typeof fetch;
  baseUrl?: string;
  log?: (line: string) => void;
}

/**
 * External scores (IMDb, Rotten Tomatoes, Metacritic, Letterboxd) through MDBList, with the
 * instance's own key (S5). Pages only read the cache; a job fetches what is missing or due,
 * one title at a time, and stops for the day when MDBList says the limit is near.
 */
export function createRatings(o: RatingsOptions) {
  const now = o.now ?? Date.now;
  const doFetch = o.fetch ?? globalThis.fetch;
  const base = o.baseUrl ?? MDBLIST_API;
  /** Until when MDBList asked us to wait (rate limit). */
  let pausedUntil = 0;

  const enabled = () => Boolean(o.apiKey());

  /** What the title page shows: null when there is no key or nothing fetched yet. */
  function get(key: TitleKey): ExternalRating[] | null {
    if (!enabled()) return null;
    const row = o.db.select().from(externalRatings).where(eq(externalRatings.titleKey, key)).get();
    return row?.ratings ?? null;
  }

  /** A page asked for this title: make sure the job fetches it soon. Never calls MDBList itself. */
  function want(key: TitleKey) {
    if (!enabled()) return;
    o.db
      .insert(externalRatings)
      .values({ titleKey: key, ratings: null, fetchedAt: null, refreshAt: 0 })
      .onConflictDoNothing()
      .run();
  }

  async function fetchOne(key: TitleKey, apiKey: string): Promise<"done" | "stop"> {
    const { kind, tmdbId } = parseTitleKey(key);
    const url = new URL(`${base}/tmdb/${kind === "tv" ? "show" : "movie"}/${tmdbId}`);
    url.searchParams.set("apikey", apiKey);
    const res = await doFetch(url, { signal: AbortSignal.timeout(10_000) });
    const t = now();
    if (res.status === 429) {
      const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
      const retry = Number(res.headers.get("retry-after")) * 1000;
      pausedUntil = reset > t ? reset : t + (retry > 0 ? retry : DAY);
      o.log?.("MDBList: daily limit reached, pausing until it resets.");
      return "stop";
    }
    if (res.status === 401 || res.status === 403) {
      pausedUntil = t + DAY;
      o.log?.("MDBList: the API key was refused. Check MDBLIST_API_KEY.");
      return "stop";
    }
    if (res.status === 404) {
      write(key, [], t, t + MISSING_MS);
      return "done";
    }
    if (!res.ok) throw new Error(`MDBList answered ${res.status}`);
    const body = mdblistSchema.parse(await res.json());
    const ratings: ExternalRating[] = [];
    for (const source of RATING_SOURCES) {
      const r = body.ratings.find((x) => x.source === source);
      // A score of 0 with no votes means the source has none yet.
      if (r?.value != null && (r.value > 0 || (r.votes ?? 0) > 0)) {
        ratings.push({ source, value: r.value, votes: r.votes ?? null });
      }
    }
    write(key, ratings, t, t + REFRESH_MS);
    const remaining = Number(res.headers.get("x-ratelimit-remaining"));
    if (res.headers.has("x-ratelimit-remaining") && remaining <= KEEP_REMAINING) {
      const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
      pausedUntil = reset > t ? reset : t + DAY;
      return "stop";
    }
    return "done";
  }

  function write(key: TitleKey, ratings: ExternalRating[], at: number, refreshAt: number) {
    o.db
      .insert(externalRatings)
      .values({ titleKey: key, ratings, fetchedAt: at, refreshAt })
      .onConflictDoUpdate({
        target: externalRatings.titleKey,
        set: { ratings, fetchedAt: at, refreshAt },
      })
      .run();
  }

  /** The job: up to `limit` titles that are missing or due, oldest first. */
  async function refreshDue(limit: number): Promise<number> {
    const apiKey = o.apiKey();
    if (!apiKey || now() < pausedUntil) return 0;
    const due = o.db
      .select({ key: externalRatings.titleKey })
      .from(externalRatings)
      .where(lte(externalRatings.refreshAt, now()))
      .orderBy(asc(externalRatings.refreshAt))
      .limit(limit)
      .all();
    let n = 0;
    for (const { key } of due) {
      try {
        if ((await fetchOne(key as TitleKey, apiKey)) === "stop") break;
        n++;
      } catch (e) {
        // One bad answer must not stop the rest; try this title again tomorrow.
        o.log?.(`MDBList: ${key} failed: ${(e as Error).message}`);
        o.db
          .update(externalRatings)
          .set({ refreshAt: now() + DAY })
          .where(eq(externalRatings.titleKey, key))
          .run();
      }
    }
    return n;
  }

  return { enabled, get, want, refreshDue };
}

export type Ratings = ReturnType<typeof createRatings>;
