// "On my server": what a person can choose from among the titles on their own media server.

import {
  type Choice,
  type ChoiceFilter,
  type ChoiceSort,
  EMPTY_LOOK,
  fits,
  INCOMPLETE_LOOK,
  leftOut,
  MOODS,
  type Mood,
  meanScore,
  moodsOf,
  type ReasonCode,
  type SeriesStatus,
  sortChoices,
  suggest,
  weightedScore,
} from "@dimfall/core";
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import type { Browse } from "../catalog/browse.ts";
import { createNames } from "../catalog/names.ts";
import type { Databases } from "../db/open.ts";
import { opinions, userPreferences } from "../db/schema/app.ts";
import { episodes } from "../db/schema/catalog.ts";
import type { MediaServers } from "../integrations/mediaservers.ts";
import { isoDateIn } from "./tracking.ts";

const RAIL = 20;
const TOP = 10;
const SEEDS = 3;
/** How long a read of someone's server is kept, as long as nothing was written. */
const KEEP_MS = 30_000;
const KEEP_PEOPLE = 5;
/** 4 stars or more, as the For you rails. */
const LIKED = 8;

export type MyServerState = "none" | "building" | "ready" | "down";

export interface MyServerItem {
  key: string;
  kind: "movie" | "tv";
  title: string;
  year: number | null;
  posterPath: string | null;
  /** TMDB's score out of 10; null without votes. */
  score: number | null;
  /** A film's length, or one episode's. */
  minutes: number | null;
  addedAt: string | null;
  /** A series I started: the share of aired episodes seen. */
  progress: number | null;
  /** A series I started: the episode to watch next, and whether its season is on the server. */
  next: { episodeId: number; season: number; number: number; onServer: boolean } | null;
  onWatchlist: boolean;
}

export interface MyServerReason {
  code: ReasonCode;
  /** For `liked`: the title I rated, and how many stars. */
  because: { key: string; title: string; stars: number } | null;
  /** For `watchlist`: since when. */
  since: string | null;
}

interface Head {
  state: MyServerState;
  /** When the server was last read completely. */
  asOf: string | null;
  servers: string[];
  /** How many titles fit the filters. */
  count: number;
}

export interface MyServerList extends Head {
  items: MyServerItem[];
  nextCursor: string | null;
}

export interface MyServerHome extends Head {
  suggestions: { item: MyServerItem; reason: MyServerReason; backdropPath: string | null }[];
  rails: {
    top: MyServerItem[];
    watchlist: MyServerItem[];
    started: MyServerItem[];
    new: MyServerItem[];
    because: { because: { key: string; title: string; stars: number }; items: MyServerItem[] }[];
  };
  moods: Mood[];
}

interface Row {
  key: string;
  name: string;
  year: number | null;
  added: number | null;
  seasons: string;
  genres: string | null;
  runtime: number | null;
  poster: string | null;
  score: number | null;
  votes: number | null;
  status: string | null;
  manualAt: number | null;
  trackedAt: number | null;
  viewings: number | null;
  watched: number | null;
  aired: number | null;
  nextId: number | null;
  lastAt: number | null;
}

/** A choice with what the answer shows of it. */
interface Entry extends Choice {
  item: Omit<MyServerItem, "next">;
  nextId: number | null;
  seasons: Set<number>;
  since: number | null;
  lastAt: number | null;
  backdrop: string | null;
}

const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

export function createMyServer(o: {
  dbs: Databases;
  browse: Browse;
  /** Absent where there are no media servers. */
  media: MediaServers | undefined;
  now: () => number;
  languages: () => string[];
}) {
  const app = o.dbs.appDb;
  const names = createNames(o.dbs.catalogDb, o.languages);
  /** Recommendations being fetched for a next visit. */
  const fetching = new Set<string>();

  function state(userId: string) {
    const links = (o.media?.library.status(userId) ?? []).filter((s) => s.supported);
    const unreachable = (e: string | null) =>
      e !== null && e !== EMPTY_LOOK && e !== INCOMPLETE_LOOK;
    const looked = links.flatMap((l) => (l.completeAt === null ? [] : [l.completeAt]));
    const value: MyServerState = !links.length
      ? "none"
      : links.every((l) => unreachable(l.error))
        ? "down"
        : looked.length
          ? "ready"
          : "building";
    return {
      state: value,
      asOf: iso(looked.length ? Math.min(...looked) : null),
      servers: links.map((l) => l.name),
    };
  }

  const kept = new Map<string, { changes: number; until: number; entries: Entry[] }>();

  /**
   * `read`, kept for a moment: a page and its rails ask for the same thing within a second, and with
   * thousands of titles that is most of the work. Any write to the database makes it stale.
   */
  function load(userId: string): Entry[] {
    const { changes } = o.dbs.app.prepare("SELECT total_changes() AS changes").get() as {
      changes: number;
    };
    const t = o.now();
    const had = kept.get(userId);
    if (had && had.changes === changes && had.until > t) return had.entries;
    const entries = read(userId);
    kept.delete(userId);
    kept.set(userId, { changes, until: t + KEEP_MS, entries });
    for (const id of kept.keys()) {
      if (kept.size <= KEEP_PEOPLE) break;
      kept.delete(id);
    }
    return entries;
  }

  /** Everything on the person's servers that is left to watch: two queries and the names. */
  function read(userId: string): Entry[] {
    const rows = o.dbs.app
      .prepare(
        `SELECT i.title_key AS key, i.name AS name, i.year AS year, i.added_at AS added,
           a.seasons AS seasons, t.genre_ids AS genres, t.runtime AS runtime,
           t.poster_path AS poster, t.vote_average AS score, t.vote_count AS votes,
           u.status AS status, u.manual_status_at AS manualAt, u.added_at AS trackedAt,
           u.viewing_count AS viewings, u.watched_count AS watched, u.aired_count AS aired,
           u.next_episode_id AS nextId, u.last_viewing_at AS lastAt
         FROM media_index_access a
         JOIN media_index_items i ON i.server_id = a.server_id AND i.item_id = a.item_id
         LEFT JOIN catalog.titles t ON t.key = i.title_key
         LEFT JOIN user_titles u
           ON u.user_id = a.user_id AND u.title_key = i.title_key AND u.deleted_at IS NULL
         WHERE a.user_id = ? AND i.title_key IS NOT NULL`,
      )
      .all(userId) as unknown as Row[];

    // Several versions or servers of one title make one entry.
    const merged = new Map<string, { row: Row; added: number | null; seasons: Set<number> }>();
    for (const row of rows) {
      const m = merged.get(row.key) ?? { row, added: null, seasons: new Set<number>() };
      if (row.added !== null) m.added = Math.min(m.added ?? row.added, row.added);
      for (const s of JSON.parse(row.seasons) as number[]) m.seasons.add(s);
      merged.set(row.key, m);
    }
    const all = [...merged.values()];
    const mean = meanScore(all.map(({ row }) => ({ score: row.score, votes: row.votes ?? 0 })));
    const left = all.filter(
      ({ row }) =>
        !leftOut({
          kind: row.key.startsWith("tv:") ? "tv" : "movie",
          status: row.status as SeriesStatus | "watched" | null,
          viewings: row.viewings ?? 0,
        }),
    );
    const info = names.titleNames(left.map((m) => m.row.key));
    return left.map(({ row, added, seasons }) => {
      const kind = row.key.startsWith("tv:") ? ("tv" as const) : ("movie" as const);
      const n = info.get(row.key);
      const votes = row.votes ?? 0;
      const score = votes > 0 ? row.score : null;
      const started = kind === "tv" && (row.watched ?? 0) > 0;
      const onWatchlist = row.status === "want";
      const title = n?.title ?? row.name;
      const minutes = row.runtime || null;
      return {
        key: row.key,
        kind,
        title,
        genreIds: row.genres ? (JSON.parse(row.genres) as number[]) : [],
        minutes,
        rank: weightedScore(score, votes, mean),
        addedAt: added,
        onWatchlist,
        started,
        seasons,
        since: onWatchlist ? (row.manualAt ?? row.trackedAt) : null,
        lastAt: row.lastAt,
        backdrop: n?.backdropPath ?? null,
        nextId: started ? row.nextId : null,
        item: {
          key: row.key,
          kind,
          title,
          year: n?.year ?? row.year,
          posterPath: n?.posterPath ?? null,
          score,
          minutes,
          addedAt: iso(added),
          progress: started && row.aired ? Math.min(1, (row.watched ?? 0) / row.aired) : null,
          onWatchlist,
        },
      };
    });
  }

  /** Adds the next episodes, in one query for all that are shown. */
  function show(entries: Entry[]): MyServerItem[] {
    const ids = [...new Set(entries.flatMap((e) => (e.nextId === null ? [] : [e.nextId])))];
    const found = new Map<number, { season: number; number: number }>();
    for (let i = 0; i < ids.length; i += 400) {
      for (const r of o.dbs.catalogDb
        .select({ id: episodes.id, season: episodes.season, number: episodes.number })
        .from(episodes)
        .where(inArray(episodes.id, ids.slice(i, i + 400)))
        .all()) {
        found.set(r.id, r);
      }
    }
    return entries.map((e) => {
      const n = e.nextId === null ? undefined : found.get(e.nextId);
      return {
        ...e.item,
        next: n
          ? {
              episodeId: e.nextId as number,
              season: n.season,
              number: n.number,
              onServer: e.seasons.has(n.season),
            }
          : null,
      };
    });
  }

  function list(
    userId: string,
    q: ChoiceFilter & { sort: ChoiceSort; offset: number; limit: number },
  ): MyServerList {
    const head = state(userId);
    const fit = head.state === "none" ? [] : load(userId).filter((e) => fits(e, q));
    const page = sortChoices(fit, q.sort).slice(q.offset, q.offset + q.limit);
    const end = q.offset + page.length;
    return {
      ...head,
      count: fit.length,
      items: show(page),
      nextCursor: end < fit.length ? String(end) : null,
    };
  }

  /** Titles I rated highly, the latest first. */
  function likedBy(userId: string) {
    const out = new Map<string, number>();
    for (const r of app
      .select({ key: opinions.titleKey, halves: opinions.ratingHalves })
      .from(opinions)
      .where(
        and(
          eq(opinions.userId, userId),
          isNotNull(opinions.ratingHalves),
          gte(opinions.ratingHalves, LIKED),
        ),
      )
      .orderBy(desc(opinions.ratingAt))
      .all()) {
      if (!out.has(r.key)) out.set(r.key, (r.halves as number) / 2);
      if (out.size >= SEEDS * 3) break;
    }
    return out;
  }

  /**
   * What TMDB recommends for titles I liked, as far as it is on my server. Only what is already in
   * memory; the rest is fetched without waiting, for the next visit.
   */
  function because(userId: string, fit: Map<string, Entry>) {
    const seeds = likedBy(userId);
    const info = names.titleNames([...seeds.keys()]);
    const rails: { because: { key: string; title: string; stars: number }; entries: Entry[] }[] =
      [];
    const shown = new Set<string>();
    for (const [key, stars] of seeds) {
      if (rails.length >= SEEDS || !fit.size) break;
      const [kind, id] = key.split(":") as ["movie" | "tv", string];
      const recs = o.browse.knownRecommendations(kind, Number(id));
      if (!recs) {
        if (!fetching.has(key)) {
          fetching.add(key);
          void o.browse
            .recommendations(kind, Number(id))
            .catch(() => {})
            .finally(() => fetching.delete(key));
        }
        continue;
      }
      const entries = recs
        .flatMap((r) => (shown.has(r.key) ? [] : (fit.get(r.key) ?? [])))
        .slice(0, RAIL);
      if (!entries.length) continue;
      for (const e of entries) shown.add(e.key);
      rails.push({ because: { key, title: info.get(key)?.title ?? key, stars }, entries });
    }
    return rails;
  }

  function home(userId: string, f: ChoiceFilter): MyServerHome {
    const head = state(userId);
    const everything = head.state === "none" ? [] : load(userId);
    // The moods on offer do not depend on the one that is chosen.
    const open = everything.filter((e) => fits(e, { ...f, mood: undefined }));
    const fit = open.filter((e) => fits(e, f));
    const have = new Set(open.flatMap((e) => moodsOf(e.genreIds)));
    const liked = because(userId, new Map(fit.map((e) => [e.key, e])));
    const why = new Map(liked.flatMap((r) => r.entries.map((e) => [e.key, r.because] as const)));
    const timezone =
      app
        .select({ zone: userPreferences.timezone })
        .from(userPreferences)
        .where(eq(userPreferences.userId, userId))
        .get()?.zone ?? null;
    const picks = suggest(fit, {
      seed: `${userId}:${isoDateIn(o.now(), timezone)}`,
      now: o.now(),
      maxMinutes: f.maxMinutes,
      liked: new Set(why.keys()),
    });
    const newest = sortChoices(
      fit.filter((e) => e.addedAt !== null),
      "new",
    );
    const shownPicks = show(picks.map((p) => p.choice));
    return {
      ...head,
      count: fit.length,
      suggestions: picks.map((p, i) => ({
        item: shownPicks[i] as MyServerItem,
        backdropPath: p.choice.backdrop,
        reason: {
          code: p.reason,
          because: p.reason === "liked" ? (why.get(p.choice.key) ?? null) : null,
          since: p.reason === "watchlist" ? iso(p.choice.since) : null,
        },
      })),
      rails: {
        top: show(
          sortChoices(
            fit.filter((e) => e.rank !== null),
            "top",
          ).slice(0, TOP),
        ),
        watchlist: show(
          fit
            .filter((e) => e.onWatchlist)
            .sort((a, b) => (b.since ?? 0) - (a.since ?? 0))
            .slice(0, RAIL),
        ),
        started: show(
          fit
            .filter((e) => e.started)
            .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
            .slice(0, RAIL),
        ),
        new: show(newest.slice(0, RAIL)),
        because: liked.map((r) => ({ because: r.because, items: show(r.entries) })),
      },
      moods: MOODS.filter((m) => have.has(m)),
    };
  }

  return { list, home, state };
}

export type MyServer = ReturnType<typeof createMyServer>;
