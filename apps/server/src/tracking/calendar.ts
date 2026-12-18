// The calendar: the agenda of upcoming episodes and releases, and the private iCal feed.

import { createHash, randomBytes } from "node:crypto";
import { buildIcs, type CalendarEntry, entryDay, flagEpisodes, type TitleKey } from "@dimfall/core";
import { and, eq, gte, inArray, isNotNull, lte, max, min } from "drizzle-orm";
import { createNames } from "../catalog/names.ts";
import type { Databases } from "../db/open.ts";
import { calendarFeeds, user } from "../db/schema/app.ts";
import { episodes, titles } from "../db/schema/catalog.ts";
import { TrackingError } from "./errors.ts";
import type { Tracking } from "./tracking.ts";

const DAY = 86_400_000;
/** The feed shows the next 90 days (ADR 0019). */
export const FEED_DAYS = 90;
/** The agenda answers at most this many days at once. */
export const MAX_RANGE_DAYS = 100;

/** Which titles the calendar covers. */
export type CalendarFilter = "all" | "watching" | "watchlist";
/** One calendar entry, with its poster and whether it was watched. */
export type CalendarItem = CalendarEntry & {
  posterPath: string | null;
  watched: boolean;
};

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
/** A real day: 2026-02-30 does not roll over into March. */
const valid = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(dayMs(d)) && isoDay(dayMs(d)) === d;

/** An episode in the range asked for. */
interface NearEpisode {
  titleKey: string;
  id: number;
  season: number;
  number: number;
  airDate: string | null;
  airstamp: number | null;
  runtime: number | null;
}

/** What the calendar needs: the databases, tracking and the metadata languages. */
export interface CalendarOptions {
  dbs: Databases;
  tracking: Tracking;
  languages: () => string[];
  now?: () => number;
}

/** The agenda and the private feed (ADR 0019). */
export function createCalendar(o: CalendarOptions) {
  const app = o.dbs.appDb;
  const cat = o.dbs.catalogDb;
  const now = o.now ?? Date.now;
  const names = createNames(cat, o.languages);

  /** Episodes and films in a range of days (my time zone), for the titles that match the filter. */
  function entries(
    userId: string,
    range: { from: string; to: string; filter: CalendarFilter },
  ): CalendarItem[] {
    if (!valid(range.from) || !valid(range.to) || range.from > range.to) {
      throw new TrackingError("invalid_range", "Give a from and a to day, from first");
    }
    if (dayMs(range.to) - dayMs(range.from) > MAX_RANGE_DAYS * DAY) {
      throw new TrackingError("range_too_long", `At most ${MAX_RANGE_DAYS} days at once`);
    }
    const tz = o.tracking.prefs(userId).timezone;
    const rows = o.tracking.libraryRows(userId);
    const wanted = (status: string | null) =>
      range.filter === "all"
        ? status === "watching" || status === "up_to_date" || status === "want"
        : range.filter === "watching"
          ? status === "watching" || status === "up_to_date"
          : status === "want";
    const series = rows.filter((r) => r.kind === "tv" && wanted(r.status));
    const films = rows.filter((r) => r.kind === "movie" && r.status === "want" && wanted("want"));
    const info = names.titleNames([...series, ...films].map((r) => r.titleKey));
    const out: CalendarItem[] = [];

    // Air dates and exact times differ by at most a day or two; the zone decides the rest.
    const lo = isoDay(dayMs(range.from) - 2 * DAY);
    const hi = isoDay(dayMs(range.to) + 2 * DAY);
    const seriesKeys = series.map((r) => r.titleKey);
    // The episodes in the range, and per season the first and last number: all that the premiere
    // and finale flags need, so no series is read in full.
    const nearBy = new Map<string, NearEpisode[]>();
    const seasonsBy = new Map<string, { season: number; number: number }[]>();
    for (let i = 0; i < seriesKeys.length; i += 400) {
      const chunk = seriesKeys.slice(i, i + 400);
      for (const e of cat
        .select({
          titleKey: episodes.titleKey,
          id: episodes.id,
          season: episodes.season,
          number: episodes.number,
          airDate: episodes.airDate,
          airstamp: episodes.airstamp,
          runtime: episodes.runtime,
        })
        .from(episodes)
        .where(
          and(
            inArray(episodes.titleKey, chunk),
            gte(episodes.airDate, lo),
            lte(episodes.airDate, hi),
          ),
        )
        .all()) {
        nearBy.set(e.titleKey, [...(nearBy.get(e.titleKey) ?? []), e]);
      }
      for (const s of cat
        .select({
          titleKey: episodes.titleKey,
          season: episodes.season,
          first: min(episodes.number),
          last: max(episodes.number),
        })
        .from(episodes)
        .where(inArray(episodes.titleKey, chunk))
        .groupBy(episodes.titleKey, episodes.season)
        .all()) {
        const l = seasonsBy.get(s.titleKey) ?? [];
        l.push(
          { season: s.season, number: s.first ?? 0 },
          { season: s.season, number: s.last ?? 0 },
        );
        seasonsBy.set(s.titleKey, l);
      }
    }
    const nearOf = (r: (typeof series)[number]) =>
      (nearBy.get(r.titleKey) ?? []).filter((e) => r.includeSpecials || e.season !== 0);
    const allNear = series.flatMap(nearOf);
    const watchedIds = o.tracking.watchedAmong(
      userId,
      allNear.map((e) => e.id),
    );
    const episodeNames = names.episodeNames(allNear.map((e) => e.id));
    for (const r of series) {
      const key = r.titleKey as TitleKey;
      const near = nearOf(r);
      if (!near.length) continue;
      const all = seasonsBy.get(r.titleKey) ?? [];
      for (const e of near) {
        const item: CalendarItem = {
          kind: "episode",
          titleKey: key,
          title: info.get(key)?.title ?? key,
          posterPath: info.get(key)?.posterPath ?? null,
          episodeId: e.id,
          season: e.season,
          number: e.number,
          episodeName: episodeNames.get(e.id) ?? `Episode ${e.number}`,
          airstamp: e.airstamp,
          airDate: e.airDate as string,
          runtime: e.runtime,
          watched: watchedIds.has(e.id),
          ...flagEpisodes(e, all),
        };
        const day = entryDay(item, tz);
        if (day >= range.from && day <= range.to) out.push(item);
      }
    }
    if (films.length) {
      const dates = cat
        .select({ key: titles.key, firstDate: titles.firstDate, runtime: titles.runtime })
        .from(titles)
        .where(
          and(
            inArray(
              titles.key,
              films.map((f) => f.titleKey),
            ),
            isNotNull(titles.firstDate),
            gte(titles.firstDate, range.from),
            lte(titles.firstDate, range.to),
          ),
        )
        .all();
      for (const f of dates) {
        out.push({
          kind: "film",
          titleKey: f.key,
          title: info.get(f.key)?.title ?? f.key,
          posterPath: info.get(f.key)?.posterPath ?? null,
          episodeId: null,
          airstamp: null,
          airDate: f.firstDate as string,
          runtime: f.runtime,
          watched: false,
          premiere: null,
          finale: false,
        });
      }
    }
    return out.sort(
      (a, b) =>
        entryDay(a, tz).localeCompare(entryDay(b, tz)) ||
        (a.airstamp ?? Number.MAX_SAFE_INTEGER) - (b.airstamp ?? Number.MAX_SAFE_INTEGER) ||
        a.title.localeCompare(b.title) ||
        (a.number ?? 0) - (b.number ?? 0),
    );
  }

  // ------------------------------------------------------------------ the private feed

  function feedStatus(userId: string) {
    const row = app.select().from(calendarFeeds).where(eq(calendarFeeds.userId, userId)).get();
    return { enabled: row !== undefined, createdAt: row?.createdAt ?? null };
  }

  /** Turns the feed on, or replaces the link. The token is shown once; only its hash is kept. */
  function createFeed(userId: string) {
    const token = randomBytes(32).toString("base64url");
    const t = now();
    app
      .insert(calendarFeeds)
      .values({ userId, tokenHash: hash(token), createdAt: t })
      .onConflictDoUpdate({
        target: calendarFeeds.userId,
        set: { tokenHash: hash(token), createdAt: t },
      })
      .run();
    return { token, createdAt: t };
  }

  function deleteFeed(userId: string) {
    app.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId)).run();
  }

  /** The calendar text for a link; null when the link is not (or no longer) valid. */
  function feedFor(token: string): string | null {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = app
      .select()
      .from(calendarFeeds)
      .where(eq(calendarFeeds.tokenHash, hash(token)))
      .get();
    if (!row) return null;
    const userId = row.userId;
    // A blocked account's link stops working too: the link is a credential of that account.
    const who = app.select({ banned: user.banned }).from(user).where(eq(user.id, userId)).get();
    if (!who || who.banned) return null;
    const today = o.tracking.today(userId);
    const list = entries(userId, {
      from: today,
      to: isoDay(dayMs(today) + (FEED_DAYS - 1) * DAY),
      filter: "all",
    }).filter((e) => !e.watched);
    return buildIcs(list, { now: now(), shield: o.tracking.prefs(userId).spoilerShield });
  }

  return { entries, feedStatus, createFeed, deleteFeed, feedFor };
}

export type Calendar = ReturnType<typeof createCalendar>;
