// Statistics: the figures, rankings and recaps computed from a person's viewings.

import {
  type Advanced,
  advanced,
  type EventLike,
  filterRows,
  type Period,
  type RatingRow,
  type SeriesOutcomeKind,
  type StatFilter,
  type StatPerson,
  type StatRow,
  type Stats,
  summarize,
  type TitleRating,
  viewings,
} from "@dimfall/core";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { createNames } from "../catalog/names.ts";
import type { Databases } from "../db/open.ts";
import { opinions, togetherRequests, user, userTitles, watchEvents } from "../db/schema/app.ts";
import { seasons, titles } from "../db/schema/catalog.ts";
import { isoDateIn, type Tracking, viewingClock } from "./tracking.ts";

/** The top-billed cast of a title counts for "people you watched most". */
const CAST = 5;

/** One title in a ranking, with the time spent on it. */
export interface TitleStat {
  titleKey: string;
  title: string;
  posterPath: string | null;
  kind: "movie" | "tv";
  minutes: number;
  count: number;
}

/** What the Advanced view asks for on top of the year or month. */
export interface StatsQuery {
  /** A custom range of days; replaces the year and month. */
  from?: string | undefined;
  to?: string | undefined;
  filter?: StatFilter | undefined;
  /** Adds the comparison and the extra insights. */
  advanced?: boolean | undefined;
  compare?: { from: string; to: string } | undefined;
}

interface NamedItem {
  titleKey: string;
  title: string;
  posterPath: string | null;
}

/**
 * Statistics for one person: their viewings with a date, folded as in the diary (a
 * rewatch counts, a double tap does not), added up by `summarize` in packages/core.
 */
export function createStats(o: { dbs: Databases; tracking: Tracking; languages: () => string[] }) {
  const app = o.dbs.appDb;
  const names = createNames(o.dbs.catalogDb, o.languages);

  function forUser(
    userId: string,
    year: number | null,
    now: number,
    month: string | null = null,
    q: StatsQuery = {},
  ) {
    const wantAdvanced = q.advanced === true;
    const filter = q.filter ?? {};
    // Only the columns the numbers need: for someone with years of history, reading every column
    // of every event was most of the time this took.
    const events = app
      .select({
        id: watchEvents.id,
        itemId: watchEvents.itemId,
        titleKey: watchEvents.titleKey,
        watchedAt: watchEvents.watchedAt,
        precision: watchEvents.precision,
        deletedAt: watchEvents.deletedAt,
        runtimeMinutes: watchEvents.runtimeMinutes,
        source: watchEvents.source,
        season: watchEvents.season,
        togetherGroup: watchEvents.togetherGroup,
      })
      .from(watchEvents)
      .where(and(eq(watchEvents.userId, userId), isNull(watchEvents.deletedAt)))
      .all();
    const tz = o.tracking.prefs(userId).timezone;
    const clock = viewingClock(tz);

    // Most items were seen once and are their own viewing; only the rest are folded (a rewatch
    // counts, a double tap does not). Fewer objects matter under the heap cap of a small LXC.
    type Ev = (typeof events)[number];
    const perItem = new Map<string, number>();
    for (const e of events) perItem.set(e.itemId, (perItem.get(e.itemId) ?? 0) + 1);
    const dated: { at: number; e: Ev; rewatch: boolean }[] = [];
    const repeated: Ev[] = [];
    let undated = 0;
    for (const e of events) {
      if ((perItem.get(e.itemId) ?? 0) > 1) repeated.push(e);
      else if (e.watchedAt === null) undated++;
      else dated.push({ at: e.watchedAt, e, rewatch: false });
    }
    if (repeated.length) {
      const byId = new Map(repeated.map((e) => [e.id, e]));
      for (const list of viewings(repeated as EventLike[]).values()) {
        for (const v of list) {
          const e = byId.get(v.eventIds[0] as string);
          // Without a date a viewing belongs to no day, month or year; it is left out of the numbers.
          if (v.watchedAt === null || !e) undated++;
          else dated.push({ at: v.watchedAt, e, rewatch: v.rewatchNo > 1 });
        }
      }
    }
    const keys = [...new Set(dated.map((d) => d.e.titleKey))];
    const titleRows = keys.length
      ? o.dbs.catalogDb
          .select({
            key: titles.key,
            genreIds: titles.genreIds,
            cast: titles.cast,
            extras: titles.extras,
            language: titles.originalLanguage,
            voteAverage: titles.voteAverage,
            voteCount: titles.voteCount,
          })
          .from(titles)
          .where(inArray(titles.key, keys.filter(Boolean)))
          .all()
      : [];
    const genres = new Map(titleRows.map((g) => [g.key as string, g.genreIds]));
    const people = new Map<string, StatPerson[]>(
      titleRows.map((t) => [
        t.key,
        t.cast
          .slice(0, CAST)
          .map((c) => ({ id: c.personId, name: c.name, profilePath: c.profilePath })),
      ]),
    );
    const networks = new Map(
      titleRows.map((t) => [t.key, (t.extras?.networks ?? []).map((n) => n.name)]),
    );
    const language = new Map(titleRows.map((t) => [t.key, t.language]));
    const directors = new Map(
      titleRows.map((t) => [
        t.key,
        [...(t.extras?.directors ?? []), ...(t.extras?.creators ?? [])],
      ]),
    );

    // Watched together: my own viewings I asked a friend about, and the viewings a friend shared
    // with me, both only once approved. Friends are reached only through these.
    const needTogether = wantAdvanced || !!filter.withId;
    const withOfEvent = new Map<string, string[]>();
    const friends = new Map<string, string>();
    if (needTogether) {
      const groups = [
        ...new Set(events.flatMap((e) => (e.togetherGroup ? [e.togetherGroup] : []))),
      ];
      const asks = app
        .select({
          from: togetherRequests.fromUser,
          to: togetherRequests.toUser,
          source: togetherRequests.sourceEventId,
        })
        .from(togetherRequests)
        .where(
          and(
            eq(togetherRequests.status, "approved"),
            or(
              eq(togetherRequests.fromUser, userId),
              and(
                eq(togetherRequests.toUser, userId),
                groups.length ? inArray(togetherRequests.sourceEventId, groups) : undefined,
              ),
            ),
          ),
        )
        .all();
      const mine = new Set(events.map((e) => e.id));
      const byGroup = new Map<string, string[]>();
      for (const a of asks) {
        const friend = a.from === userId ? a.to : a.from;
        if (a.from === userId && !mine.has(a.source)) continue;
        friends.set(friend, "");
        const list = a.from === userId ? withOfEvent : byGroup;
        const l = list.get(a.source) ?? [];
        l.push(friend);
        list.set(a.source, l);
      }
      for (const e of events) {
        if (e.togetherGroup && byGroup.has(e.togetherGroup)) {
          withOfEvent.set(e.id, [
            ...(withOfEvent.get(e.id) ?? []),
            ...(byGroup.get(e.togetherGroup) ?? []),
          ]);
        }
      }
      if (friends.size) {
        for (const p of app
          .select({ id: user.id, name: user.name })
          .from(user)
          .where(inArray(user.id, [...friends.keys()]))
          .all()) {
          friends.set(p.id, p.name);
        }
      }
    }

    const noGenres: number[] = [];
    const noPeople: StatPerson[] = [];
    const noNetworks: string[] = [];
    const none: string[] = [];
    const rows: StatRow[] = dated.map(({ at, e, rewatch }) => {
      const c = clock(at, e.precision);
      const tv = e.itemId.startsWith("episode:");
      return {
        day: c.day,
        hour: c.hour,
        weekday: c.weekday,
        kind: tv ? ("tv" as const) : ("movie" as const),
        titleKey: e.titleKey,
        minutes: e.runtimeMinutes,
        genreIds: genres.get(e.titleKey) ?? noGenres,
        people: people.get(e.titleKey) ?? noPeople,
        networks: networks.get(e.titleKey) ?? noNetworks,
        source: e.source,
        language: language.get(e.titleKey) ?? null,
        withIds: withOfEvent.get(e.id) ?? none,
        rewatch,
        itemId: e.itemId,
        season: tv ? e.season : null,
        at: c.hour === null ? null : at,
        directors: directors.get(e.titleKey) ?? none,
      };
    });

    const ratingRows = app
      .select({
        target: opinions.target,
        titleKey: opinions.titleKey,
        halves: opinions.ratingHalves,
        at: opinions.ratingAt,
      })
      .from(opinions)
      .where(eq(opinions.userId, userId))
      .all();
    const ratings: RatingRow[] = ratingRows.flatMap((r) =>
      r.halves && r.at ? [{ day: isoDateIn(r.at, tz), stars: r.halves / 2 }] : [],
    );

    const period: Period = { year, month, from: q.from ?? null, to: q.to ?? null };
    const today = isoDateIn(now, tz);
    const filtered = filterRows(rows, filter);
    const stats: Stats = summarize(filtered, { ...period, today, ratings });
    // The years offered are those of all history, whatever the filters leave.
    stats.years = [...new Set(rows.map((r) => Number(r.day.slice(0, 4))))].sort((a, b) => b - a);

    const extra = wantAdvanced
      ? advancedFor({
          rows: filtered,
          all: rows,
          period,
          stats,
          today,
          ratingRows,
          titleRows,
          friends,
          compare: q.compare,
          userId,
        })
      : null;

    const info = names.titleNames([
      ...stats.topTitles.map((t) => t.titleKey),
      ...(stats.first ? [stats.first.titleKey] : []),
      ...(extra?.keys ?? []),
    ]);
    const named = <T extends { titleKey: string }>(t: T): T & NamedItem => ({
      ...t,
      title: info.get(t.titleKey)?.title ?? t.titleKey,
      posterPath: info.get(t.titleKey)?.posterPath ?? null,
    });
    const topTitles: TitleStat[] = stats.topTitles.map((t) => ({
      ...named(t),
      kind: t.titleKey.startsWith("movie:") ? "movie" : "tv",
    }));
    const first = stats.first ? named(stats.first) : null;
    return {
      ...stats,
      topTitles,
      first,
      /** Viewings with no date: counted nowhere above. */
      undated,
      ...(extra
        ? {
            advanced: {
              ...extra.value,
              sessions: extra.value.sessions.map(named),
              rewatched: extra.value.rewatched.map(named),
              vsTmdb: {
                ...extra.value.vsTmdb,
                above: extra.value.vsTmdb.above.map(named),
                below: extra.value.vsTmdb.below.map(named),
              },
              facets: extra.facets,
            },
          }
        : {}),
    };
  }

  function advancedFor(a: {
    rows: StatRow[];
    all: StatRow[];
    period: Period;
    stats: Stats;
    today: string;
    ratingRows: { target: string; titleKey: string; halves: number | null }[];
    titleRows: { key: string; voteAverage: number | null; voteCount: number | null }[];
    friends: Map<string, string>;
    compare: StatsQuery["compare"];
    userId: string;
  }) {
    const tvKeys = [...new Set(a.rows.filter((r) => r.kind === "tv").map((r) => r.titleKey))];
    const sizes = new Map<string, number>();
    const outcomes = new Map<string, SeriesOutcomeKind>();
    if (tvKeys.length) {
      for (const s of o.dbs.catalogDb
        .select({ k: seasons.titleKey, n: seasons.number, c: seasons.episodeCount })
        .from(seasons)
        .where(inArray(seasons.titleKey, tvKeys))
        .all()) {
        if (s.n > 0) sizes.set(`${s.k}:${s.n}`, s.c);
      }
      for (const t of app
        .select({ k: userTitles.titleKey, m: userTitles.manualStatus, s: userTitles.status })
        .from(userTitles)
        .where(
          and(
            eq(userTitles.userId, a.userId),
            isNull(userTitles.deletedAt),
            inArray(userTitles.titleKey, tvKeys),
          ),
        )
        .all()) {
        const st = t.m ?? t.s;
        outcomes.set(
          t.k,
          st === "completed"
            ? "finished"
            : st === "stopped" || st === "dropped"
              ? "stopped"
              : "watching",
        );
      }
    }
    const vote = new Map(
      a.titleRows.flatMap((t) =>
        t.voteAverage && t.voteCount ? [[t.key, t.voteAverage / 2] as const] : [],
      ),
    );
    const ratings: TitleRating[] = a.ratingRows.flatMap((r) => {
      const tmdb = vote.get(r.titleKey);
      return r.halves && r.target === r.titleKey && tmdb !== undefined
        ? [{ titleKey: r.titleKey, stars: r.halves / 2, tmdb: Math.round(tmdb * 100) / 100 }]
        : [];
    });
    const value: Advanced = advanced({
      rows: a.rows,
      period: a.period,
      compare: a.compare ? { year: null, from: a.compare.from, to: a.compare.to } : null,
      today: a.today,
      months: a.stats.perMonth.map((m) => m.month),
      seasonSizes: sizes,
      outcomes,
      ratings,
    });
    const uniq = <T>(xs: T[]) => [...new Set(xs)].sort();
    const facets = {
      sources: uniq(a.all.map((r) => r.source ?? "manual")),
      genres: uniq(a.all.flatMap((r) => r.genreIds)).sort((x, y) => x - y),
      networks: uniq(a.all.flatMap((r) => r.networks ?? [])),
      languages: uniq(a.all.flatMap((r) => (r.language ? [r.language] : []))),
      friends: [...a.friends].map(([id, name]) => ({ id, name })),
    };
    return {
      value,
      facets,
      keys: [
        ...value.sessions.map((s) => s.titleKey),
        ...value.rewatched.map((s) => s.titleKey),
        ...value.vsTmdb.above.map((s) => s.titleKey),
        ...value.vsTmdb.below.map((s) => s.titleKey),
      ],
    };
  }

  return { forUser };
}

export type StatsService = ReturnType<typeof createStats>;
