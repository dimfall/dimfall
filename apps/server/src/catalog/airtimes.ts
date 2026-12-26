// Exact air times for series, taken from TVmaze and stored on the TMDB episodes.

import { matchAirstamps, type TitleKey } from "@dimfall/core";
import { and, eq, notInArray } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { episodes, titles } from "../db/schema/catalog.ts";
import type { Tvmaze } from "./tvmaze.ts";

const DAY = 86_400_000;
/** A series TVmaze does not know is asked about again after a week. */
const UNMATCHED_RETRY_MS = 7 * DAY;
const LIBRARY_ONLY_MS = 30 * DAY;
/** Series TMDB has closed need no more air times. */
const DONE = ["Ended", "Canceled"];

/** What the air-time sync needs: the database, a TVmaze client and an optional clock. */
export interface AirtimesOptions {
  db: NodeSQLiteDatabase;
  tvmaze: Tvmaze;
  now?: () => number;
  /** Series only known from a media server, which nobody tracks: monthly, and after the rest. */
  libraryOnly?: () => ReadonlySet<string>;
}

/**
 * Exact air times from TVmaze for the series we hold (ADR 0005). TMDB stays the owner of the
 * episode list; TVmaze only fills `airstamp` where season and number line up.
 */
export function createAirtimes(o: AirtimesOptions) {
  const { db, tvmaze } = o;
  const now = o.now ?? Date.now;
  const listeners: ((key: TitleKey) => void)[] = [];

  /** Looks up one series and stores its air times. False when TVmaze does not know it. */
  async function sync(key: TitleKey): Promise<boolean> {
    const title = db.select().from(titles).where(eq(titles.key, key)).get();
    if (title?.kind !== "tv") return false;
    const showId =
      title.tvmazeId ?? (await tvmaze.findShow({ imdbId: title.imdbId, tvdbId: title.tvdbId }));
    if (showId === null) {
      db.update(titles)
        .set({ tvmazeId: null, tvmazeCheckedAt: now() })
        .where(eq(titles.key, key))
        .run();
      return false;
    }
    const remote = await tvmaze.episodes(showId);
    const local = db
      .select({
        id: episodes.id,
        season: episodes.season,
        number: episodes.number,
        airDate: episodes.airDate,
      })
      .from(episodes)
      .where(eq(episodes.titleKey, key))
      .all();
    const stamps = matchAirstamps(remote, local);
    db.transaction(() => {
      for (const [id, airstamp] of stamps) {
        db.update(episodes).set({ airstamp }).where(eq(episodes.id, id)).run();
      }
      db.update(titles)
        .set({ tvmazeId: showId, tvmazeCheckedAt: now() })
        .where(eq(titles.key, key))
        .run();
    });
    for (const fn of listeners) fn(key);
    return true;
  }

  /** Series that are due: never asked, matched ones daily, unmatched ones weekly. */
  function due(limit: number): TitleKey[] {
    const t = now();
    const extra = o.libraryOnly?.() ?? new Set<string>();
    const rank = (r: { key: string }) => (extra.has(r.key) ? 1 : 0);
    return db
      .select({
        key: titles.key,
        status: titles.tmdbStatus,
        id: titles.tvmazeId,
        checked: titles.tvmazeCheckedAt,
      })
      .from(titles)
      .where(and(eq(titles.kind, "tv"), notInArray(titles.tmdbStatus, DONE)))
      .all()
      .filter((r) => {
        if (r.checked === null) return true;
        if (rank(r)) return t - r.checked >= LIBRARY_ONLY_MS;
        return t - r.checked >= (r.id === null ? UNMATCHED_RETRY_MS : DAY);
      })
      .sort((a, b) => rank(a) - rank(b) || (a.checked ?? 0) - (b.checked ?? 0))
      .slice(0, limit)
      .map((r) => r.key as TitleKey);
  }

  /** The hourly job: one failing series does not stop the others. Returns how many matched. */
  async function refreshDue(limit = 50): Promise<number> {
    let done = 0;
    for (const key of due(limit)) {
      try {
        if (await sync(key)) done += 1;
      } catch (e) {
        console.error(`Air times for ${key} failed: ${(e as Error).message}`);
      }
    }
    return done;
  }

  return {
    sync,
    refreshDue,
    onChanged: (fn: (key: TitleKey) => void) => {
      listeners.push(fn);
    },
  };
}

export type Airtimes = ReturnType<typeof createAirtimes>;
