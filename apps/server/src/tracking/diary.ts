// The Watched diary: viewings in date order, folded from the watch events.

import { type EventLike, type Viewing, viewings } from "@dimfall/core";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { createNames } from "../catalog/names.ts";
import type { Databases } from "../db/open.ts";
import { opinions, togetherRequests, user, watchEvents } from "../db/schema/app.ts";
import { type Tracking, viewingClock } from "./tracking.ts";

/** The filters and paging of a diary request. */
export interface DiaryQuery {
  kind: "all" | "movie" | "tv";
  /** `all`, or where the viewings came from (manual, an import, a media server). */
  source: string;
  limit: number;
  offset: number;
}

/** One viewing in the diary. */
export interface DiaryRow {
  /** The first event of the viewing; the others are folded into it (ADR 0004). */
  id: string;
  eventIds: string[];
  titleKey: string;
  kind: "movie" | "tv";
  title: string;
  posterPath: string | null;
  episodeId: number | null;
  season: number | null;
  number: number | null;
  episodeName: string | null;
  watchedAt: number | null;
  precision: "exact" | "day" | "unknown";
  source: string;
  rewatchNo: number;
  rating: number | null;
  reaction: string | null;
  /** Friends this was watched with: those I asked (and how they answered), or who asked me. */
  with: { name: string; status: "pending" | "approved" | "declined" }[];
}

/**
 * The diary (Library → Watched): every viewing, newest first, with a summary per month.
 * Viewings are the folded events of ADR 0004, so a double tap is one row and a rewatch is two.
 */
export function createDiary(o: { dbs: Databases; tracking: Tracking; languages: () => string[] }) {
  const app = o.dbs.appDb;
  const names = createNames(o.dbs.catalogDb, o.languages);

  function list(userId: string, q: DiaryQuery) {
    // Every viewing is folded and sorted, but only a page is shown: the fold reads the few columns
    // it needs, and the page's events are read in full afterwards.
    const events = app
      .select({
        id: watchEvents.id,
        itemId: watchEvents.itemId,
        watchedAt: watchEvents.watchedAt,
        precision: watchEvents.precision,
        deletedAt: watchEvents.deletedAt,
        source: watchEvents.source,
      })
      .from(watchEvents)
      .where(and(eq(watchEvents.userId, userId), isNull(watchEvents.deletedAt)))
      .all();
    const sourceOf = new Map(events.map((e) => [e.id, e.source]));
    const folded = viewings(events as EventLike[]);

    // A viewing's source is its first event's, looked up rather than copied onto 20,000 objects.
    type V = Viewing;
    const sourceOfV = (v: V) => sourceOf.get(v.eventIds[0] as string) ?? "manual";
    const all: V[] = [...folded.values()].flat();
    const sources = [...new Set(all.map(sourceOfV))].sort();
    const kindOf = (v: V) => (v.itemId.startsWith("episode:") ? "tv" : "movie");
    const shown = all.filter(
      (v) =>
        (q.kind === "all" || kindOf(v) === q.kind) &&
        (q.source === "all" || sourceOfV(v) === q.source),
    );

    // One clock for all viewings: the zone's offset is looked up per day, not per viewing.
    const clock = viewingClock(o.tracking.prefs(userId).timezone);
    const months = new Map<string, { episodes: number; films: number }>();
    const unknownDate = { episodes: 0, films: 0 };
    for (const v of shown) {
      let bucket = unknownDate;
      if (v.watchedAt !== null) {
        const month = clock(v.watchedAt, v.precision).day.slice(0, 7);
        const known = months.get(month) ?? { episodes: 0, films: 0 };
        months.set(month, known);
        bucket = known;
      }
      if (kindOf(v) === "tv") bucket.episodes += 1;
      else bucket.films += 1;
    }

    // Newest first; viewings without a date at the end.
    const firstId = (v: V) => v.eventIds[0] ?? "";
    shown.sort((a, b) => {
      if (a.watchedAt === null && b.watchedAt === null) return firstId(b).localeCompare(firstId(a));
      if (a.watchedAt === null) return 1;
      if (b.watchedAt === null) return -1;
      return b.watchedAt - a.watchedAt || firstId(b).localeCompare(firstId(a));
    });
    const page = shown.slice(q.offset, q.offset + q.limit);
    const pageEventIds = page.flatMap((v) => v.eventIds);
    const byId = new Map(
      pageEventIds.length
        ? app
            .select({
              id: watchEvents.id,
              titleKey: watchEvents.titleKey,
              episodeId: watchEvents.episodeId,
              season: watchEvents.season,
              episodeNumber: watchEvents.episodeNumber,
              togetherGroup: watchEvents.togetherGroup,
            })
            .from(watchEvents)
            .where(and(eq(watchEvents.userId, userId), inArray(watchEvents.id, pageEventIds)))
            .all()
            .map((e) => [e.id, e])
        : [],
    );

    const info = names.titleNames(
      page.map((v) => byId.get(v.eventIds[0] as string)?.titleKey ?? ""),
    );
    const targets = page.map((v) => v.itemId);
    const ops = targets.length
      ? app
          .select()
          .from(opinions)
          .where(and(eq(opinions.userId, userId), inArray(opinions.target, targets)))
          .all()
      : [];
    const opinionOf = new Map(ops.map((r) => [r.target, r]));

    // Watched together: requests I sent from these viewings, and the viewings friends shared.
    const pageIds = pageEventIds;
    const groups = page.flatMap((v) =>
      v.eventIds.flatMap((id) => {
        const g = byId.get(id)?.togetherGroup;
        return g ? [g] : [];
      }),
    );
    const asks = pageIds.length
      ? app
          .select()
          .from(togetherRequests)
          .where(
            or(
              and(
                eq(togetherRequests.fromUser, userId),
                inArray(togetherRequests.sourceEventId, pageIds),
              ),
              groups.length
                ? and(
                    eq(togetherRequests.toUser, userId),
                    inArray(togetherRequests.sourceEventId, groups),
                  )
                : undefined,
            ),
          )
          .all()
      : [];
    const people = new Map(
      asks.length
        ? app
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(inArray(user.id, [...new Set(asks.flatMap((a) => [a.fromUser, a.toUser]))]))
            .all()
            .map((p) => [p.id, p.name])
        : [],
    );
    const withOf = (eventIds: string[]) => {
      const mine = new Set(eventIds);
      const grp = new Set(eventIds.flatMap((id) => byId.get(id)?.togetherGroup ?? []));
      return asks.flatMap((a) => {
        if (a.fromUser === userId && mine.has(a.sourceEventId)) {
          const name = people.get(a.toUser);
          return name ? [{ name, status: a.status }] : [];
        }
        if (a.toUser === userId && grp.has(a.sourceEventId) && a.status === "approved") {
          const name = people.get(a.fromUser);
          return name ? [{ name, status: a.status }] : [];
        }
        return [];
      });
    };

    const episodeNames = names.episodeNames(
      page.flatMap((v) => {
        const id = byId.get(v.eventIds[0] as string)?.episodeId;
        return id ? [id] : [];
      }),
    );
    const items: DiaryRow[] = page.map((v) => {
      const e = byId.get(v.eventIds[0] as string);
      const titleKey = e?.titleKey ?? "";
      const op = opinionOf.get(v.itemId);
      return {
        id: v.eventIds[0] as string,
        eventIds: v.eventIds,
        titleKey,
        kind: kindOf(v),
        title: info.get(titleKey)?.title ?? titleKey,
        posterPath: info.get(titleKey)?.posterPath ?? null,
        episodeId: e?.episodeId ?? null,
        season: e?.season ?? null,
        number: e?.episodeNumber ?? null,
        episodeName: e?.episodeId ? (episodeNames.get(e.episodeId) ?? null) : null,
        watchedAt: v.watchedAt,
        precision: v.precision,
        source: sourceOfV(v),
        rewatchNo: v.rewatchNo,
        rating: op?.ratingHalves == null ? null : op.ratingHalves / 2,
        reaction: op?.reaction ?? null,
        with: withOf(v.eventIds),
      };
    });

    return {
      items,
      months: [...months.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([month, c]) => ({ month, ...c })),
      unknownDate,
      sources,
      next: q.offset + q.limit < shown.length ? q.offset + q.limit : null,
    };
  }

  return { list };
}

export type Diary = ReturnType<typeof createDiary>;
