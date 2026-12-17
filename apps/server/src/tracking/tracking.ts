// Watch tracking, the core of the server: watch events and every row derived from them.
// Order of the file: time zone helpers, then `createTracking` with, in turn, the derived-row
// recompute and its sweep, event writes (add, delete, restore, update), library status, Up Next
// and new episodes, and the change feed for sync. Pure rules live in `packages/core`.

import {
  type CatalogEpisode,
  DEFAULT_EPISODE_MINUTES,
  DEFAULT_FILM_MINUTES,
  type EventLike,
  type FilmStatus,
  filmStatus,
  newEpisodes as findNewEpisodes,
  lastViewingAt,
  startWatching as orderStartWatching,
  upNext as orderUpNext,
  type Precision,
  progress,
  type SeriesStatus,
  seasonLeft,
  seriesStatus,
  showState,
  type TitleKey,
  viewings,
} from "@dimfall/core";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Catalog } from "../catalog/catalog.ts";
import type { Databases } from "../db/open.ts";
import {
  eventTombstones,
  newEpisodeDismissals,
  userPreferences,
  userTitles,
  watchEvents,
} from "../db/schema/app.ts";
import { episodes, titles } from "../db/schema/catalog.ts";
import { currentSyncSeq, nextSyncSeq } from "../db/seq.ts";
import { createOpinions } from "./opinions.ts";

/** The library statuses a series can have. */
export const SERIES_STATUSES = [
  "want",
  "watching",
  "up_to_date",
  "completed",
  "paused",
  "stopped",
] as const;
/** The library statuses a film can have. */
export const FILM_STATUSES = ["want", "watched"] as const;
/** A device clock may run a little ahead; anything further in the future is a mistake. */
const MAX_FUTURE_MS = 24 * 3_600_000;

/** A watch event as a client sends it. */
export interface NewEvent {
  id: string;
  titleKey: TitleKey;
  episodeId: number | null;
  watchedAt: number | null;
  precision: Precision;
  source?: string | undefined;
  /** Imports from a media server: which one (so reading a link again knows its viewings). */
  sourceRef?: string | undefined;
  /** Links a "watched together" copy to the friend's viewing it came from. */
  togetherGroup?: string | undefined;
  /** Imports: the ID an earlier app version gave it; mine or deleted under it counts too. */
  legacyId?: string | undefined;
}

/** An event that was not stored, with the reason. */
export interface Rejected {
  id: string;
  code:
    | "unknown_episode"
    | "episode_for_film"
    | "missing_episode"
    | "id_conflict"
    | "bad_date"
    | "unknown_title"
    /** Too many new titles in one request: the same events can be sent again, shortly. */
    | "title_pending"
    | "deleted";
}

import { TrackingError } from "./errors.ts";

export { TrackingError };

/**
 * One formatter per time zone and kind, made once: making one costs far more than using it, and
 * statistics and the diary format a date for every viewing.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();
/** The cached formatter for a kind and time zone. */
export function formatterFor(
  kind: string,
  timeZone: string,
  make: (timeZone: string) => Intl.DateTimeFormat,
): Intl.DateTimeFormat {
  const key = `${kind} ${timeZone}`;
  let f = formatters.get(key);
  if (!f) {
    f = make(timeZone);
    formatters.set(key, f);
  }
  return f;
}

/** The calendar date in a time zone; an invalid zone falls back to UTC. */
export function isoDateIn(ms: number, timeZone: string | null | undefined): string {
  try {
    return formatterFor(
      "date",
      timeZone || "UTC",
      (tz) =>
        new Intl.DateTimeFormat("en-CA", {
          timeZone: tz,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }),
    ).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

const DAY_MS = 86_400_000;

/**
 * A clock for one time zone, for many moments at once (statistics): the local date, weekday and
 * hour. The zone's offset is looked up once per day: when it is the same at the start and the end
 * of a UTC day, it holds for the whole day; a day with a clock change is looked up per moment. An
 * invalid zone counts as UTC.
 */
export function zoneClock(timeZone: string | null | undefined) {
  let format: Intl.DateTimeFormat | null = null;
  try {
    format = formatterFor(
      "offset",
      timeZone || "UTC",
      (tz) =>
        new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          hourCycle: "h23",
          year: "numeric",
          month: "numeric",
          day: "numeric",
          hour: "numeric",
          minute: "numeric",
          second: "numeric",
        }),
    );
  } catch {
    format = null;
  }
  const offsetAt = (ms: number) => {
    if (!format) return 0;
    const parts = format.formatToParts(ms);
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const local = Date.UTC(
      n("year"),
      n("month") - 1,
      n("day"),
      n("hour"),
      n("minute"),
      n("second"),
    );
    return local - Math.floor(ms / 1000) * 1000;
  };
  const days = new Map<number, number | null>();
  /** The local date and weekday of each local day, worked out once. */
  const names = new Map<number, { day: string; weekday: number }>();
  return (ms: number) => {
    const d = Math.floor(ms / DAY_MS);
    let offset = days.get(d);
    if (offset === undefined) {
      const start = offsetAt(d * DAY_MS);
      offset = start === offsetAt(d * DAY_MS + DAY_MS - 1) ? start : null;
      days.set(d, offset);
    }
    const local = ms + (offset ?? offsetAt(ms));
    const localDay = Math.floor(local / DAY_MS);
    let date = names.get(localDay);
    if (date === undefined) {
      const at = new Date(localDay * DAY_MS);
      date = { day: at.toISOString().slice(0, 10), weekday: at.getUTCDay() };
      names.set(localDay, date);
    }
    return { ...date, hour: Math.floor((local - localDay * DAY_MS) / 3_600_000) };
  };
}

/**
 * The clock for viewings: an exact time falls on a day and hour in the zone; a viewing known only
 * by its day (stored as noon UTC) is that day wherever the person is, and has no hour.
 */
export function viewingClock(timeZone: string | null | undefined) {
  const clock = zoneClock(timeZone);
  return (ms: number, precision: string): { day: string; weekday: number; hour: number | null } => {
    if (precision === "exact") return clock(ms);
    const at = new Date(ms);
    return { day: at.toISOString().slice(0, 10), weekday: at.getUTCDay(), hour: null };
  };
}

/** True for a time zone name the runtime knows. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const itemOf = (key: TitleKey, episodeId: number | null) =>
  episodeId === null ? key : `episode:${episodeId}`;

type TitleRow = typeof titles.$inferSelect;
type Episode = CatalogEpisode & {
  runtime: number | null;
  runtimeSource: string;
  /** The exact air time when TVmaze knows it (ms). */
  airstamp?: number | null;
};

/**
 * The air date as the person's own calendar has it: an episode with an exact air time aired on
 * the local day of that time, so a US premiere is not "aired" in Europe the evening before
 * (the calendar and notifications already go by it).
 */
function localAirDates<E extends { airDate: string | null; airstamp?: number | null }>(
  list: E[],
  timeZone: string | null | undefined,
): E[] {
  return list.map((e) =>
    e.airstamp == null ? e : { ...e, airDate: isoDateIn(e.airstamp, timeZone) },
  );
}
type Prefs = typeof userPreferences.$inferSelect;

/** A viewing that was added, removed or brought back, for those who follow changes (write back). */
export interface ViewingChange {
  titleKey: TitleKey;
  episodeId: number | null;
  /** Added or brought back (true), or removed (false). */
  played: boolean;
  watchedAt: number | null;
  source: string;
}

export interface TrackingOptions {
  dbs: Databases;
  catalog: Catalog;
  now?: () => number;
  /** Called after a change is written; it must not throw or take long (it queues work). */
  onChange?: (userId: string, changes: ViewingChange[]) => void;
  /**
   * Asks for one person's derived rows to be rebuilt in the background (`rebuildInBatches`), after
   * a preference that changes them. Without it the rebuild runs inside the request.
   */
  queueRebuild?: (userId: string) => void;
}

/**
 * Watch events and everything derived from them (ADR 0004, ADR 0017). Derived rows in
 * `user_titles` are updated after every change, swept hourly for date-driven changes, and can be
 * rebuilt from the events at any time.
 */
export function createTracking(o: TrackingOptions) {
  const app = o.dbs.appDb;
  const cat = o.dbs.catalogDb;
  const now = o.now ?? Date.now;

  /** The next change sequence (`db/seq.ts`). */
  const nextSeq = () => nextSyncSeq(app);

  const opinionStore = createOpinions({ dbs: o.dbs, catalog: o.catalog, nextSeq, now });

  function prefs(userId: string): Prefs {
    return (
      app.select().from(userPreferences).where(eq(userPreferences.userId, userId)).get() ?? {
        userId,
        spoilerShield: true,
        country: null,
        timezone: null,
        stoppedAfterMonths: 6,
        services: [],
        lastSeenNewAt: null,
        notifySince: null,
        onboardedAt: null,
        findableByEmail: false,
        shareActivity: false,
        switchPinHash: null,
        showcase: { movies: [], series: [] },
        updatedAt: 0,
        seq: 0,
      }
    );
  }

  function catalogEpisodes(key: TitleKey): Episode[] {
    return cat
      .select({
        id: episodes.id,
        season: episodes.season,
        number: episodes.number,
        airDate: episodes.airDate,
        runtime: episodes.runtime,
        runtimeSource: episodes.runtimeSource,
        airstamp: episodes.airstamp,
      })
      .from(episodes)
      .where(eq(episodes.titleKey, key))
      .all();
  }

  function titleRow(key: TitleKey): TitleRow | undefined {
    return cat.select().from(titles).where(eq(titles.key, key)).get();
  }

  /** What one recompute needs from the catalog; loaded once when many users share a title. */
  interface CatalogPart {
    title: TitleRow | undefined;
    episodes: Episode[];
  }
  const catalogPart = (key: TitleKey): CatalogPart => ({
    title: titleRow(key),
    episodes: key.startsWith("tv:") ? catalogEpisodes(key) : [],
  });

  /** Recomputes one user's derived row for one title. Writes only when something changed. */
  function recompute(
    userId: string,
    key: TitleKey,
    part: CatalogPart = catalogPart(key),
    p = prefs(userId),
  ) {
    const t = now();
    const row = app
      .select()
      .from(userTitles)
      .where(and(eq(userTitles.userId, userId), eq(userTitles.titleKey, key)))
      .get();
    const rows = app
      .select({
        id: watchEvents.id,
        itemId: watchEvents.itemId,
        watchedAt: watchEvents.watchedAt,
        precision: watchEvents.precision,
        deletedAt: watchEvents.deletedAt,
        createdAt: watchEvents.createdAt,
      })
      .from(watchEvents)
      .where(and(eq(watchEvents.userId, userId), eq(watchEvents.titleKey, key)))
      .all();
    const views = viewings(rows as EventLike[]);
    const all = [...views.values()].flat();
    const kind = part.title?.kind ?? (key.startsWith("tv:") ? "tv" : "movie");
    const manual =
      row?.manualStatus && row.manualStatusAt !== null
        ? { status: row.manualStatus, at: row.manualStatusAt }
        : null;
    const last = all.reduce<number | null>(
      (m, v) => (v.watchedAt !== null && (m === null || v.watchedAt > m) ? v.watchedAt : m),
      null,
    );
    // When the latest still-valid mark was made: decides between it and a status set by hand.
    const lastMarkedAt = rows.reduce<number | null>(
      (m, r) => (r.deletedAt === null && (m === null || r.createdAt > m) ? r.createdAt : m),
      null,
    );
    const today = isoDateIn(t, p.timezone);

    let derived: {
      status: string | null;
      watchedCount: number;
      airedCount: number;
      totalCount: number;
      nextEpisodeId: number | null;
    };
    if (kind === "tv") {
      const watched = new Set<number>();
      for (const v of all) {
        if (v.itemId.startsWith("episode:")) watched.add(Number(v.itemId.slice(8)));
      }
      const prog = progress(localAirDates(part.episodes, p.timezone), watched, {
        today,
        includeSpecials: row?.includeSpecials ?? false,
      });
      const state = part.title
        ? showState("tv", part.title.tmdbStatus, part.title.firstDate, today)
        : "returning";
      derived = {
        status: seriesStatus({
          progress: prog,
          showState: state,
          lastViewingAt: last,
          lastMarkedAt,
          manual: manual as { status: SeriesStatus; at: number } | null,
          now: t,
          stoppedAfterMonths: p.stoppedAfterMonths,
        }),
        watchedCount: prog.watched,
        airedCount: prog.aired,
        totalCount: prog.total,
        nextEpisodeId: prog.next?.id ?? null,
      };
    } else {
      const n = views.get(key)?.length ?? 0;
      derived = {
        status: filmStatus({
          viewings: n,
          manual: manual as { status: FilmStatus; at: number } | null,
        }),
        watchedCount: n > 0 ? 1 : 0,
        airedCount: 1,
        totalCount: 1,
        nextEpisodeId: null,
      };
    }
    const values = { ...derived, viewingCount: all.length, lastViewingAt: last };
    const tracked =
      values.status !== null || all.length > 0 || (row?.manualStatus ?? null) !== null;

    if (!row) {
      if (!tracked) return;
      app
        .insert(userTitles)
        .values({
          userId,
          titleKey: key,
          kind,
          addedAt: t,
          updatedAt: t,
          deletedAt: null,
          seq: nextSeq(),
          ...values,
        })
        .run();
      return;
    }
    const deletedAt = tracked ? null : (row.deletedAt ?? t);
    const same =
      row.status === values.status &&
      row.watchedCount === values.watchedCount &&
      row.airedCount === values.airedCount &&
      row.totalCount === values.totalCount &&
      row.nextEpisodeId === values.nextEpisodeId &&
      row.viewingCount === values.viewingCount &&
      row.lastViewingAt === values.lastViewingAt &&
      row.deletedAt === deletedAt;
    if (same) return;
    app
      .update(userTitles)
      .set({
        ...values,
        deletedAt,
        updatedAt: t,
        seq: nextSeq(),
        ...(row.deletedAt && tracked ? { addedAt: t } : {}),
      })
      .where(and(eq(userTitles.userId, userId), eq(userTitles.titleKey, key)))
      .run();
  }

  /** After a catalog refresh: new episodes change progress for everyone tracking the title. */
  function recomputeForTitle(key: TitleKey) {
    const users = app
      .select({ userId: userTitles.userId })
      .from(userTitles)
      .where(eq(userTitles.titleKey, key))
      .all();
    if (!users.length) return;
    const part = catalogPart(key);
    app.transaction(() => {
      for (const { userId } of users) recompute(userId, key, part);
    });
  }

  /** Recomputes derived rows from the events (the `rebuild-derived` command, ADR 0004). */
  function rebuild(userId?: string) {
    const pairs = pairsToRebuild(userId);
    const parts = new Map<TitleKey, CatalogPart>();
    let n = 0;
    app.transaction(() => {
      for (const [u, keys] of pairs) {
        const p = prefs(u);
        for (const k of keys) {
          let part = parts.get(k);
          if (!part) {
            part = catalogPart(k);
            parts.set(k, part);
          }
          recompute(u, k, part, p);
          n++;
        }
      }
    });
    return n;
  }

  /** Titles per write when a person's rows are rebuilt in the background. */
  const REBUILD_BATCH = 500;

  /**
   * The same rebuild for one person, in batches of about 500 titles with a yield between them, so
   * other requests are served meanwhile. The settings are read again for every batch, and the
   * pass runs again if they changed while it ran.
   */
  async function rebuildInBatches(userId: string) {
    const signature = () => {
      const p = prefs(userId);
      return `${p.timezone ?? ""}|${p.stoppedAfterMonths}`;
    };
    for (;;) {
      const before = signature();
      const keys = [...(pairsToRebuild(userId).get(userId) ?? [])].sort();
      for (let i = 0; i < keys.length; i += REBUILD_BATCH) {
        const p = prefs(userId);
        app.transaction(() => {
          for (const k of keys.slice(i, i + REBUILD_BATCH)) recompute(userId, k, catalogPart(k), p);
        });
        await new Promise((r) => setImmediate(r));
      }
      if (signature() === before) return keys.length;
    }
  }

  function pairsToRebuild(userId?: string) {
    const pairs = new Map<string, Set<TitleKey>>();
    const add = (u: string, k: string) => {
      const set = pairs.get(u) ?? new Set<TitleKey>();
      set.add(k as TitleKey);
      pairs.set(u, set);
    };
    for (const r of app
      .selectDistinct({ u: watchEvents.userId, k: watchEvents.titleKey })
      .from(watchEvents)
      .where(userId ? eq(watchEvents.userId, userId) : undefined)
      .all()) {
      add(r.u, r.k);
    }
    for (const r of app
      .select({ u: userTitles.userId, k: userTitles.titleKey })
      .from(userTitles)
      .where(userId ? eq(userTitles.userId, userId) : undefined)
      .all()) {
      add(r.u, r.k);
    }
    return pairs;
  }

  /**
   * The hourly sweep: rows whose state depends on the date (a new episode airing, a series
   * going quiet) change without any event. Only series that can still move are visited.
   */
  function sweep() {
    const rows = app
      .select({ u: userTitles.userId, k: userTitles.titleKey })
      .from(userTitles)
      .where(
        and(
          eq(userTitles.kind, "tv"),
          isNull(userTitles.deletedAt),
          inArray(userTitles.status, ["watching", "up_to_date", "stopped"]),
        ),
      )
      .all();
    const parts = new Map<TitleKey, CatalogPart>();
    const prefsByUser = new Map<string, Prefs>();
    app.transaction(() => {
      for (const { u, k } of rows) {
        const key = k as TitleKey;
        let part = parts.get(key);
        if (!part) {
          part = catalogPart(key);
          parts.set(key, part);
        }
        let p = prefsByUser.get(u);
        if (!p) {
          p = prefs(u);
          prefsByUser.set(u, p);
        }
        recompute(u, key, part, p);
      }
    });
    return rows.length;
  }

  /** Titles TMDB answered 404 to: not asked again for a while, so a list of them costs one call each. */
  const notOnTmdb = new Map<TitleKey, number>();
  const MAX_NEW_TITLES_PER_REQUEST = 40;
  const NOT_ON_TMDB_MS = 10 * 60_000;

  /**
   * `unlimited` is for server-side callers (an import): no person is waiting on the answer and
   * nobody can resend the rest, so every unknown title is fetched, not only the first 40.
   */
  async function addEvents(userId: string, list: NewEvent[], opts: { unlimited?: boolean } = {}) {
    const rejected: Rejected[] = [];
    const existing: string[] = [];
    const byTitle = new Map<TitleKey, NewEvent[]>();
    // One ID once per batch, whatever title it claims.
    const seen = new Set<string>();
    for (const e of list) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const l = byTitle.get(e.titleKey) ?? [];
      l.push(e);
      byTitle.set(e.titleKey, l);
    }

    // Fetch unknown titles first; everything after this point is synchronous. One request asks
    // TMDB for a limited number of titles it has not seen: a person cannot make the server call
    // TMDB thousands of times. The rest is answered `title_pending` and sent again by the client.
    const fetched = new Map<TitleKey, TitleRow | undefined>();
    const pending = new Set<TitleKey>();
    let asked = 0;
    for (const key of byTitle.keys()) {
      const known = o.catalog.stored(key);
      if (known) {
        fetched.set(key, known);
        continue;
      }
      const gone = notOnTmdb.get(key);
      if (gone !== undefined && gone > now()) {
        fetched.set(key, undefined);
        continue;
      }
      if (!opts.unlimited && asked >= MAX_NEW_TITLES_PER_REQUEST) {
        pending.add(key);
        continue;
      }
      asked += 1;
      try {
        fetched.set(key, await o.catalog.ensure(key));
      } catch (e) {
        if (e instanceof Error && "status" in e && (e as { status: number }).status === 404) {
          if (notOnTmdb.size >= 5000) notOnTmdb.clear();
          notOnTmdb.set(key, now() + NOT_ON_TMDB_MS);
          fetched.set(key, undefined);
          continue;
        }
        throw e;
      }
    }

    // Read the clock after the awaits, so stored times follow the write, not the request.
    const t = now();
    const legacy = new Map(
      list.flatMap((e) => (e.legacyId && e.legacyId !== e.id ? [[e.id, e.legacyId]] : [])),
    );
    const ids = [...seen, ...legacy.values()];
    const owners = new Map<string, string>();
    const tombstoned = new Set<string>();
    // My own viewings I deleted after they arrived (deleted rows stay, with a time).
    const removed = new Set<string>();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      for (const r of app
        .select({ id: watchEvents.id, userId: watchEvents.userId, gone: watchEvents.deletedAt })
        .from(watchEvents)
        .where(inArray(watchEvents.id, chunk))
        .all()) {
        owners.set(r.id, r.userId);
        if (r.gone !== null && r.userId === userId) removed.add(r.id);
      }
      for (const r of app
        .select({ id: eventTombstones.id })
        .from(eventTombstones)
        .where(and(eq(eventTombstones.userId, userId), inArray(eventTombstones.id, chunk)))
        .all()) {
        tombstoned.add(r.id);
      }
    }

    const rows: (typeof watchEvents.$inferInsert)[] = [];
    for (const [key, events] of byTitle) {
      if (pending.has(key)) {
        for (const ev of events) rejected.push({ id: ev.id, code: "title_pending" });
        continue;
      }
      const title = fetched.get(key);
      if (!title) {
        for (const ev of events) rejected.push({ id: ev.id, code: "unknown_title" });
        continue;
      }
      const eps =
        title.kind === "tv"
          ? new Map(catalogEpisodes(key).map((x) => [x.id, x]))
          : new Map<number, Episode>();
      for (const ev of events) {
        const old = legacy.get(ev.id);
        if (old !== undefined && !owners.has(ev.id)) {
          // Imported before under its old ID: mine already, or deleted then.
          if (tombstoned.has(old) || removed.has(old)) {
            rejected.push({ id: ev.id, code: "deleted" });
            continue;
          }
          if (owners.get(old) === userId) {
            existing.push(ev.id);
            continue;
          }
        }
        const owner = owners.get(ev.id);
        if (owner !== undefined) {
          if (owner === userId) existing.push(ev.id);
          else rejected.push({ id: ev.id, code: "id_conflict" });
          continue;
        }
        if (tombstoned.has(ev.id)) {
          rejected.push({ id: ev.id, code: "deleted" });
          continue;
        }
        if (
          (ev.watchedAt === null) !== (ev.precision === "unknown") ||
          (ev.watchedAt !== null && ev.watchedAt > t + MAX_FUTURE_MS)
        ) {
          rejected.push({ id: ev.id, code: "bad_date" });
          continue;
        }
        if (title.kind === "movie" && ev.episodeId !== null) {
          rejected.push({ id: ev.id, code: "episode_for_film" });
          continue;
        }
        if (title.kind === "tv" && ev.episodeId === null) {
          rejected.push({ id: ev.id, code: "missing_episode" });
          continue;
        }
        const episode = ev.episodeId !== null ? eps.get(ev.episodeId) : undefined;
        if (title.kind === "tv" && !episode) {
          rejected.push({ id: ev.id, code: "unknown_episode" });
          continue;
        }
        const runtime = episode
          ? (episode.runtime ?? title.runtime ?? DEFAULT_EPISODE_MINUTES)
          : (title.runtime ?? DEFAULT_FILM_MINUTES);
        const estimated = episode ? episode.runtimeSource === "default" : !title.runtime;
        rows.push({
          id: ev.id,
          userId,
          itemId: itemOf(key, ev.episodeId),
          titleKey: key,
          episodeId: ev.episodeId,
          season: episode?.season ?? null,
          episodeNumber: episode?.number ?? null,
          watchedAt: ev.watchedAt,
          precision: ev.precision,
          source: ev.source ?? "manual",
          sourceRef: ev.sourceRef ?? null,
          togetherGroup: ev.togetherGroup ?? null,
          runtimeMinutes: runtime,
          runtimeEstimated: estimated,
          createdAt: t,
          updatedAt: t,
          deletedAt: null,
        });
      }
    }

    const created: string[] = [];
    const changes: ViewingChange[] = [];
    const touched = new Set<TitleKey>();
    app.transaction(() => {
      for (const r of rows) {
        const hit = app
          .insert(watchEvents)
          .values({ ...r, seq: nextSeq() })
          .onConflictDoNothing()
          .returning({ id: watchEvents.id, titleKey: watchEvents.titleKey })
          .get();
        if (hit) {
          created.push(hit.id);
          touched.add(hit.titleKey as TitleKey);
          changes.push({
            titleKey: r.titleKey as TitleKey,
            episodeId: r.episodeId ?? null,
            played: true,
            watchedAt: r.watchedAt ?? null,
            source: r.source ?? "manual",
          });
        } else {
          existing.push(r.id);
        }
      }
      const p = prefs(userId);
      for (const key of touched) recompute(userId, key, catalogPart(key), p);
    });
    if (changes.length) o.onChange?.(userId, changes);
    return { created, existing, rejected };
  }

  /**
   * Undo and "remove from history": tombstones, so the delete syncs to other devices. An ID the
   * server has not seen yet is remembered, so its create (still queued somewhere) is refused.
   */
  function deleteEvents(userId: string, ids: string[]) {
    const t = now();
    const touched = new Set<TitleKey>();
    const deleted: string[] = [];
    const changes: ViewingChange[] = [];
    app.transaction(() => {
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const known = new Set(
          app
            .select({ id: watchEvents.id })
            .from(watchEvents)
            .where(inArray(watchEvents.id, chunk))
            .all()
            .map((r) => r.id),
        );
        for (const id of chunk) {
          if (known.has(id)) continue;
          app
            .insert(eventTombstones)
            .values({ id, userId, deletedAt: t })
            .onConflictDoNothing()
            .run();
        }
        for (const id of chunk) {
          const hit = app
            .update(watchEvents)
            .set({ deletedAt: t, updatedAt: t, seq: nextSeq() })
            .where(
              and(
                eq(watchEvents.userId, userId),
                eq(watchEvents.id, id),
                isNull(watchEvents.deletedAt),
              ),
            )
            .returning({
              id: watchEvents.id,
              titleKey: watchEvents.titleKey,
              episodeId: watchEvents.episodeId,
              watchedAt: watchEvents.watchedAt,
              source: watchEvents.source,
            })
            .get();
          if (hit) {
            deleted.push(hit.id);
            touched.add(hit.titleKey as TitleKey);
            changes.push({
              titleKey: hit.titleKey as TitleKey,
              episodeId: hit.episodeId,
              played: false,
              watchedAt: hit.watchedAt,
              source: hit.source,
            });
          }
        }
      }
      const p = prefs(userId);
      for (const key of touched) recompute(userId, key, catalogPart(key), p);
    });
    if (changes.length) o.onChange?.(userId, changes);
    return { deleted };
  }

  /**
   * Undo of a removal: viewings the person removed come back as they were (the same events, no
   * longer deleted, with a new change number so sync sends them again; ADR 0004), and the derived
   * rows follow. A removal that reached the server before its viewing (offline order) left only a
   * tombstone; that is cleared too, so the viewing is accepted when it arrives. A title whose only
   * viewings come back counts as added again now. Returns the IDs that came back.
   */
  function restoreEvents(userId: string, ids: string[]) {
    const t = now();
    const touched = new Set<TitleKey>();
    const restored: string[] = [];
    const changes: ViewingChange[] = [];
    app.transaction(() => {
      for (const id of ids) {
        app
          .delete(eventTombstones)
          .where(and(eq(eventTombstones.userId, userId), eq(eventTombstones.id, id)))
          .run();
        const hit = app
          .update(watchEvents)
          .set({ deletedAt: null, updatedAt: t, seq: nextSeq() })
          .where(
            and(
              eq(watchEvents.userId, userId),
              eq(watchEvents.id, id),
              isNotNull(watchEvents.deletedAt),
            ),
          )
          .returning({
            id: watchEvents.id,
            titleKey: watchEvents.titleKey,
            episodeId: watchEvents.episodeId,
            watchedAt: watchEvents.watchedAt,
            source: watchEvents.source,
          })
          .get();
        if (hit) {
          restored.push(hit.id);
          touched.add(hit.titleKey as TitleKey);
          changes.push({
            titleKey: hit.titleKey as TitleKey,
            episodeId: hit.episodeId,
            played: true,
            watchedAt: hit.watchedAt,
            source: hit.source,
          });
        }
      }
      const p = prefs(userId);
      for (const key of touched) recompute(userId, key, catalogPart(key), p);
    });
    if (changes.length) o.onChange?.(userId, changes);
    return { restored };
  }

  /**
   * Changes when viewings happened (the diary's bulk edit). Only the person's own, living
   * events; the derived rows follow. Returns the IDs that were changed.
   */
  function updateEvents(
    userId: string,
    ids: string[],
    change: { watchedAt: number | null; precision: Precision },
  ) {
    if (change.watchedAt !== null && change.watchedAt > now() + MAX_FUTURE_MS) {
      throw new TrackingError("bad_date", "That date is in the future");
    }
    if ((change.watchedAt === null) !== (change.precision === "unknown")) {
      throw new TrackingError("bad_date", "An unknown date has no time, and a known one has");
    }
    const t = now();
    const touched = new Set<TitleKey>();
    const updated: string[] = [];
    app.transaction(() => {
      for (const id of ids) {
        const hit = app
          .update(watchEvents)
          .set({
            watchedAt: change.watchedAt,
            precision: change.precision,
            updatedAt: t,
            seq: nextSeq(),
          })
          .where(
            and(
              eq(watchEvents.userId, userId),
              eq(watchEvents.id, id),
              isNull(watchEvents.deletedAt),
            ),
          )
          .returning({ id: watchEvents.id, titleKey: watchEvents.titleKey })
          .get();
        if (hit) {
          updated.push(hit.id);
          touched.add(hit.titleKey as TitleKey);
        }
      }
      const p = prefs(userId);
      for (const key of touched) recompute(userId, key, catalogPart(key), p);
    });
    return { updated };
  }

  /**
   * Gives viewings that had no date the date a complete history knows (a media server's, ADR 0008):
   * each its own exact moment, in batches of 500, each title recomputed once per batch. Only a
   * viewing that still has no date changes, so one the person dated by hand in the meantime keeps
   * theirs.
   */
  function dateViewings(
    userId: string,
    list: { id: string; watchedAt: number }[],
    /** Also a viewing that has only a day: a session log knows the moment (ADR 0007). */
    o2: { day?: boolean } = {},
  ) {
    const limit = now() + MAX_FUTURE_MS;
    const updated: string[] = [];
    for (let i = 0; i < list.length; i += 500) {
      const chunk = list.slice(i, i + 500).filter((x) => x.watchedAt <= limit);
      const t = now();
      const touched = new Set<TitleKey>();
      app.transaction(() => {
        for (const x of chunk) {
          const hit = app
            .update(watchEvents)
            .set({ watchedAt: x.watchedAt, precision: "exact", updatedAt: t, seq: nextSeq() })
            .where(
              and(
                eq(watchEvents.userId, userId),
                eq(watchEvents.id, x.id),
                o2.day
                  ? or(isNull(watchEvents.watchedAt), eq(watchEvents.precision, "day"))
                  : isNull(watchEvents.watchedAt),
                isNull(watchEvents.deletedAt),
              ),
            )
            .returning({ id: watchEvents.id, titleKey: watchEvents.titleKey })
            .get();
          if (hit) {
            updated.push(hit.id);
            touched.add(hit.titleKey as TitleKey);
          }
        }
        const p = prefs(userId);
        for (const key of touched) recompute(userId, key, catalogPart(key), p);
      });
    }
    return { updated };
  }

  /** Sets the status the user chose (null clears it) and per-title options. */
  async function setLibrary(
    userId: string,
    key: TitleKey,
    change: { status?: string | null | undefined; includeSpecials?: boolean | undefined },
  ) {
    const title = await o.catalog.ensure(key);
    if (!title) throw new TrackingError("title_not_found", "No such title");
    if (change.status !== undefined && change.status !== null) {
      const allowed: readonly string[] = title.kind === "tv" ? SERIES_STATUSES : FILM_STATUSES;
      if (!allowed.includes(change.status)) {
        throw new TrackingError("invalid_status", "That status does not fit this title");
      }
    }
    const t = now();
    app.transaction(() => {
      const row = app
        .select()
        .from(userTitles)
        .where(and(eq(userTitles.userId, userId), eq(userTitles.titleKey, key)))
        .get();
      const set: Partial<typeof userTitles.$inferInsert> = { updatedAt: t, seq: nextSeq() };
      if (change.status !== undefined) {
        set.manualStatus = change.status;
        set.manualStatusAt = change.status === null ? null : t;
      }
      if (change.includeSpecials !== undefined) set.includeSpecials = change.includeSpecials;
      if (row) {
        app
          .update(userTitles)
          .set(set)
          .where(and(eq(userTitles.userId, userId), eq(userTitles.titleKey, key)))
          .run();
      } else {
        app
          .insert(userTitles)
          .values({ userId, titleKey: key, kind: title.kind, addedAt: t, updatedAt: t, ...set })
          .run();
      }
      recompute(userId, key);
    });
    return titleState(userId, key);
  }

  function titleState(userId: string, key: TitleKey) {
    const row = app
      .select()
      .from(userTitles)
      .where(
        and(
          eq(userTitles.userId, userId),
          eq(userTitles.titleKey, key),
          isNull(userTitles.deletedAt),
        ),
      )
      .get();
    const events = app
      .select()
      .from(watchEvents)
      .where(and(eq(watchEvents.userId, userId), eq(watchEvents.titleKey, key)))
      .all();
    const views = viewings(events as EventLike[]);
    const items: Record<
      string,
      {
        count: number;
        lastWatchedAt: number | null;
        eventIds: string[];
        viewings: { watchedAt: number | null; precision: string }[];
      }
    > = {};
    for (const [itemId, list] of views) {
      items[itemId] = {
        count: list.length,
        lastWatchedAt: lastViewingAt(list),
        eventIds: list.flatMap((v) => v.eventIds),
        viewings: list.map((v) => ({ watchedAt: v.watchedAt, precision: v.precision })),
      };
    }
    return {
      titleKey: key,
      status: row?.status ?? null,
      manualStatus: row?.manualStatus ?? null,
      includeSpecials: row?.includeSpecials ?? false,
      watchedCount: row?.watchedCount ?? 0,
      airedCount: row?.airedCount ?? 0,
      totalCount: row?.totalCount ?? 0,
      nextEpisodeId: row?.nextEpisodeId ?? null,
      lastViewingAt: row?.lastViewingAt ?? null,
      items,
    };
  }

  function libraryRows(userId: string) {
    return app
      .select()
      .from(userTitles)
      .where(and(eq(userTitles.userId, userId), isNull(userTitles.deletedAt)))
      .all();
  }

  function upNextFor(userId: string) {
    const rows = libraryRows(userId).filter((r) => r.kind === "tv");
    return orderUpNext(
      rows.map((r) => ({
        ...r,
        status: r.status as SeriesStatus | null,
        next: r.nextEpisodeId === null ? null : { id: r.nextEpisodeId },
      })),
    );
  }

  const todayFor = (userId: string) => isoDateIn(now(), prefs(userId).timezone);

  /** Episodes of a series I have watched at least once, by TMDB episode ID. */
  function watchedEpisodes(userId: string, key: TitleKey): Set<number> {
    const rows = app
      .select({ episodeId: watchEvents.episodeId })
      .from(watchEvents)
      .where(
        and(
          eq(watchEvents.userId, userId),
          eq(watchEvents.titleKey, key),
          isNull(watchEvents.deletedAt),
        ),
      )
      .all();
    return new Set(rows.flatMap((r) => (r.episodeId === null ? [] : [r.episodeId])));
  }

  /** The episodes of many series that aired after `since`, up to and including `today`. */
  function airedBetween(
    keys: string[],
    since: string,
    today: string,
    timeZone: string | null | undefined,
  ): Map<string, Episode[]> {
    const out = new Map<string, Episode[]>();
    // The stored date is the network's; the local one can be a day either side of it.
    const shift = (d: string, n: number) =>
      new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    for (let i = 0; i < keys.length; i += 400) {
      const rows = cat
        .select({
          titleKey: episodes.titleKey,
          id: episodes.id,
          season: episodes.season,
          number: episodes.number,
          airDate: episodes.airDate,
          runtime: episodes.runtime,
          runtimeSource: episodes.runtimeSource,
          airstamp: episodes.airstamp,
        })
        .from(episodes)
        .where(
          and(
            inArray(episodes.titleKey, keys.slice(i, i + 400)),
            gt(episodes.airDate, shift(since, -1)),
            lte(episodes.airDate, shift(today, 1)),
          ),
        )
        .all();
      for (const { titleKey, ...e } of localAirDates(rows, timeZone)) {
        if (e.airDate === null || e.airDate <= since || e.airDate > today) continue;
        const list = out.get(titleKey) ?? [];
        list.push(e);
        out.set(titleKey, list);
      }
    }
    return out;
  }

  const titleRows = (keys: string[]): Map<string, TitleRow> => {
    const out = new Map<string, TitleRow>();
    for (let i = 0; i < keys.length; i += 400) {
      for (const t of cat
        .select()
        .from(titles)
        .where(inArray(titles.key, keys.slice(i, i + 400)))
        .all()) {
        out.set(t.key, t);
      }
    }
    return out;
  };

  /**
   * Which of these episodes a person has watched: one query, however many there are. Reads only
   * the person's own rows, so Up Next does not load their whole history.
   */
  function watchedAmong(userId: string, ids: number[]): Set<number> {
    if (!ids.length) return new Set();
    const rows = app
      .select({ episodeId: watchEvents.episodeId })
      .from(watchEvents)
      .where(
        and(
          eq(watchEvents.userId, userId),
          isNull(watchEvents.deletedAt),
          sql`${watchEvents.episodeId} in (select value from json_each(${JSON.stringify(ids)}))`,
        ),
      )
      .all();
    return new Set(rows.map((r) => r.episodeId as number));
  }

  /**
   * The episodes of the season each next episode is in, by series (air dates as the person's own
   * calendar has them): what "left in this season" and "season finished" count, instead of every
   * episode of every series.
   */
  function seasonsOfNext(
    nextIds: number[],
    timeZone: string | null | undefined,
  ): Map<string, Episode[]> {
    const out = new Map<string, Episode[]>();
    if (!nextIds.length) return out;
    const next = alias(episodes, "next");
    const rows = cat
      .select({
        titleKey: episodes.titleKey,
        id: episodes.id,
        season: episodes.season,
        number: episodes.number,
        airDate: episodes.airDate,
        runtime: episodes.runtime,
        runtimeSource: episodes.runtimeSource,
        airstamp: episodes.airstamp,
      })
      .from(next)
      .innerJoin(
        episodes,
        and(eq(episodes.titleKey, next.titleKey), eq(episodes.season, next.season)),
      )
      .where(sql`${next.id} in (select value from json_each(${JSON.stringify(nextIds)}))`)
      .all();
    for (const { titleKey, ...e } of localAirDates(rows, timeZone)) {
      const list = out.get(titleKey) ?? [];
      list.push(e);
      out.set(titleKey, list);
    }
    return out;
  }

  /** What Continue rows show beyond the next episode: the state of the show, season left. */
  function upNextExtras(
    userId: string,
    list: { titleKey: string; nextEpisodeId: number | null }[],
  ) {
    const today = todayFor(userId);
    const out = new Map<string, { state: string; seasonLeft: number; seasonComplete: boolean }>();
    const keys = list.map((x) => x.titleKey);
    const nextIds = list.flatMap((x) => (x.nextEpisodeId === null ? [] : [x.nextEpisodeId]));
    const seasonOf = new Map(
      nextIds.length
        ? cat
            .select({ id: episodes.id, season: episodes.season })
            .from(episodes)
            .where(sql`${episodes.id} in (select value from json_each(${JSON.stringify(nextIds)}))`)
            .all()
            .map((e) => [e.id, e.season])
        : [],
    );
    const eps = seasonsOfNext(nextIds, prefs(userId).timezone);
    const watched = watchedAmong(
      userId,
      [...eps.values()].flatMap((l) => l.map((e) => e.id)),
    );
    const rows = titleRows(keys);
    for (const x of list) {
      const season = x.nextEpisodeId === null ? undefined : seasonOf.get(x.nextEpisodeId);
      const t = rows.get(x.titleKey);
      out.set(x.titleKey, {
        state: showState("tv", t?.tmdbStatus, t?.firstDate, today),
        seasonLeft:
          season === undefined ? 0 : seasonLeft(eps.get(x.titleKey) ?? [], season, watched, today),
        // Every episode of the season has aired: only then can finishing it be celebrated.
        seasonComplete:
          season !== undefined &&
          (eps.get(x.titleKey) ?? [])
            .filter((e) => e.season === season)
            .every((e) => e.airDate !== null && e.airDate <= today),
      });
    }
    return out;
  }

  /** The first aired date of each series, specials left out: one grouped query, not every episode. */
  function firstAirDates(keys: string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (let i = 0; i < keys.length; i += 400) {
      const rows = cat
        .select({ titleKey: episodes.titleKey, first: sql<string>`min(${episodes.airDate})` })
        .from(episodes)
        .where(
          and(
            inArray(episodes.titleKey, keys.slice(i, i + 400)),
            gt(episodes.season, 0),
            isNotNull(episodes.airDate),
          ),
        )
        .groupBy(episodes.titleKey)
        .all();
      for (const r of rows) if (r.first) out.set(r.titleKey, r.first);
    }
    return out;
  }

  /** Wanted series not started, just-premiered ones first. */
  function startWatchingFor(userId: string) {
    const today = todayFor(userId);
    const rows = libraryRows(userId).filter((r) => r.kind === "tv");
    const wanted = rows.filter((r) => r.status === "want").map((r) => r.titleKey);
    const firstAired = firstAirDates(wanted);
    const titleByKey = titleRows(wanted);
    const list = rows.map((r) => {
      const key = r.titleKey as TitleKey;
      const first = firstAired.get(key);
      return {
        ...r,
        next: r.nextEpisodeId === null ? null : { id: r.nextEpisodeId },
        premiereDate: first ?? titleByKey.get(key)?.firstDate ?? null,
      };
    });
    const ordered = orderStartWatching(list, today);
    const states = titleRows(ordered.map((x) => x.titleKey));
    return ordered.map((x) => {
      const t = states.get(x.titleKey);
      return { ...x, state: showState("tv", t?.tmdbStatus, t?.firstDate, today) };
    });
  }

  /** How far back "since my last visit" reaches at most. */
  const NEW_EPISODES_DAYS = 14;

  /** Episodes of series I follow that aired since my last visit, by series. */
  function newEpisodesFor(userId: string) {
    const p = prefs(userId);
    const today = todayFor(userId);
    const floor = isoDateIn(now() - NEW_EPISODES_DAYS * 86_400_000, p.timezone);
    const seen = p.lastSeenNewAt === null ? floor : isoDateIn(p.lastSeenNewAt, p.timezone);
    // biome-ignore lint/complexity/useMathMinMax: ISO date strings, which Math.max would turn into NaN
    const since = seen > floor ? seen : floor;
    const dismissed = new Set(
      app
        .select({ id: newEpisodeDismissals.episodeId })
        .from(newEpisodeDismissals)
        .where(eq(newEpisodeDismissals.userId, userId))
        .all()
        .map((r) => r.id),
    );
    const following = libraryRows(userId).filter(
      (r) => r.kind === "tv" && (r.status === "watching" || r.status === "up_to_date"),
    );
    const keys = following.map((r) => r.titleKey);
    const epsByTitle = airedBetween(keys, since, today, p.timezone);
    const watched = watchedAmong(
      userId,
      [...epsByTitle.values()].flatMap((l) => l.map((e) => e.id)),
    );
    const titleByKey = titleRows(keys);
    return following.flatMap((r) => {
      const key = r.titleKey as TitleKey;
      const fresh = findNewEpisodes(epsByTitle.get(key) ?? [], {
        since,
        today,
        watched,
        dismissed,
        includeSpecials: r.includeSpecials,
      });
      const t = titleByKey.get(key);
      return fresh.length
        ? [
            {
              titleKey: key,
              state: showState("tv", t?.tmdbStatus, t?.firstDate, today),
              episodes: fresh,
            },
          ]
        : [];
    });
  }

  /** A visit to Up Next: later, only episodes that aired after now are new. */
  function markNewSeen(userId: string) {
    const t = now();
    app
      .insert(userPreferences)
      .values({ userId, lastSeenNewAt: t, updatedAt: t, seq: 0 })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { lastSeenNewAt: t } })
      .run();
    return t;
  }

  function dismissNewEpisodes(userId: string, ids: number[]) {
    const t = now();
    app.transaction(() => {
      for (const episodeId of ids) {
        app
          .insert(newEpisodeDismissals)
          .values({ userId, episodeId, dismissedAt: t })
          .onConflictDoNothing()
          .run();
      }
    });
    return ids;
  }

  /** Undo of a dismissal: the new episode is back in Up Next. */
  function undismissNewEpisode(userId: string, episodeId: number) {
    app
      .delete(newEpisodeDismissals)
      .where(
        and(eq(newEpisodeDismissals.userId, userId), eq(newEpisodeDismissals.episodeId, episodeId)),
      )
      .run();
  }

  /**
   * Where the server is now, as a sync cursor with no rows: every table's sequence comes from one
   * counter, so its current value is past every row there is.
   */
  function syncHead() {
    const seq = currentSyncSeq(app);
    return { e: seq, u: seq, p: seq, o: seq };
  }

  /** Rows changed after the cursor, by change sequence (ADR 0004, engineering §4). */
  function changesSince(
    userId: string,
    after: { e: number; u: number; p: number; o: number },
    limit = 500,
  ) {
    const events = app
      .select()
      .from(watchEvents)
      .where(and(eq(watchEvents.userId, userId), gt(watchEvents.seq, after.e)))
      .orderBy(asc(watchEvents.seq))
      .limit(limit)
      .all();
    const changedTitles = app
      .select()
      .from(userTitles)
      .where(and(eq(userTitles.userId, userId), gt(userTitles.seq, after.u)))
      .orderBy(asc(userTitles.seq))
      .limit(limit)
      .all();
    const p = prefs(userId);
    const ops = opinionStore.changesSince(userId, after.o, limit);
    return {
      events,
      titles: changedTitles,
      opinions: ops.rows,
      preferences: p.seq > after.p ? p : null,
      cursor: {
        e: events.at(-1)?.seq ?? after.e,
        u: changedTitles.at(-1)?.seq ?? after.u,
        p: Math.max(after.p, p.seq),
        o: ops.cursor,
      },
      more: events.length === limit || changedTitles.length === limit || ops.more,
    };
  }

  function setPreferences(
    userId: string,
    input: Partial<{
      spoilerShield: boolean;
      country: string | null;
      timezone: string | null;
      stoppedAfterMonths: number;
      services: number[];
      /** True marks the welcome step done (the first time only); false asks for it again. */
      onboarded: boolean;
      /** Public instance: whether my exact e-mail address finds me for a friend request. */
      findableByEmail: boolean;
      /** Whether friends see what I watched lately in their feed. */
      shareActivity: boolean;
      /** Four favourite films and four favourite series, in order. */
      showcase: { movies: string[]; series: string[] };
    }>,
  ) {
    const current = prefs(userId);
    const { onboarded, ...rest } = input;
    const change: Partial<Prefs> = { ...rest };
    if (onboarded === true && current.onboardedAt === null) change.onboardedAt = now();
    if (onboarded === false && current.onboardedAt !== null) change.onboardedAt = null;
    const differs = (Object.keys(change) as (keyof typeof change)[]).some(
      (k) => change[k] !== undefined && JSON.stringify(change[k]) !== JSON.stringify(current[k]),
    );
    if (!differs) return current;
    const t = now();
    const seq = nextSeq();
    app
      .insert(userPreferences)
      .values({ ...current, ...change, userId, updatedAt: t, seq })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { ...change, updatedAt: t, seq } })
      .run();
    // Time zone and the stopped rule change derived statuses; only rebuild when they changed.
    if (
      (change.timezone !== undefined && change.timezone !== current.timezone) ||
      (change.stoppedAfterMonths !== undefined &&
        change.stoppedAfterMonths !== current.stoppedAfterMonths)
    ) {
      if (o.queueRebuild) o.queueRebuild(userId);
      else rebuild(userId);
    }
    return prefs(userId);
  }

  /**
   * My viewings as stored, by ID (what sharing and marking on a server must go by: a resent ID may
   * come with other contents than the one it first made, and those are never used).
   */
  function storedEvents(userId: string, ids: string[]) {
    const out: {
      id: string;
      titleKey: TitleKey;
      episodeId: number | null;
      watchedAt: number | null;
      precision: Precision;
    }[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      for (const r of app
        .select({
          id: watchEvents.id,
          titleKey: watchEvents.titleKey,
          episodeId: watchEvents.episodeId,
          watchedAt: watchEvents.watchedAt,
          precision: watchEvents.precision,
        })
        .from(watchEvents)
        .where(
          and(
            eq(watchEvents.userId, userId),
            inArray(watchEvents.id, ids.slice(i, i + 500)),
            isNull(watchEvents.deletedAt),
          ),
        )
        .all()) {
        out.push({ ...r, titleKey: r.titleKey as TitleKey });
      }
    }
    return out;
  }

  return {
    prefs,
    setPreferences,
    storedEvents,
    recompute,
    recomputeForTitle,
    rebuild,
    sweep,
    addEvents,
    deleteEvents,
    restoreEvents,
    updateEvents,
    dateViewings,
    setLibrary,
    titleState,
    libraryRows,
    upNext: upNextFor,
    upNextExtras,
    watchedEpisodes,
    watchedAmong,
    today: todayFor,
    startWatching: startWatchingFor,
    rebuildInBatches,
    newEpisodes: newEpisodesFor,
    markNewSeen,
    dismissNewEpisodes,
    undismissNewEpisode,
    changesSince,
    syncHead,
    opinions: opinionStore,
  };
}

export type Tracking = ReturnType<typeof createTracking>;
