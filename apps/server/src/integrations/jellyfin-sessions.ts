import {
  coveredBy,
  pluginId,
  SESSION_SLACK_MS,
  SLIP_MS,
  type Span,
  sessionViewingIds,
  stillPlaying,
} from "@dimfall/core";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or } from "drizzle-orm";
import type { Databases } from "../db/open.ts";
import { jellyfinEvents, jellyfinPlugins, mediaItemState, watchEvents } from "../db/schema/app.ts";

/**
 * What the poll, the import and write back read and note about the Jellyfin plugin's events
 * (ADR 0024). Apart from the plugin's own module, which is built on top of the media servers.
 */

type App = Databases["appDb"];

/** A Jellyfin ID as it is compared: without dashes, in lower case. */
export const jellyfinId = (id: string) => pluginId(id) ?? id.toLowerCase();

const mine = (serverId: string, userId: string) =>
  and(eq(jellyfinEvents.serverId, serverId), eq(jellyfinEvents.userId, userId));

/** The sessions that decide about a date, by item: counted or not, but not those a mark lifted. */
export function sessionSpans(app: App, serverId: string, userId: string) {
  const out = new Map<string, (Span & { id: string; counted: boolean })[]>();
  for (const r of app
    .select()
    .from(jellyfinEvents)
    .where(and(mine(serverId, userId), eq(jellyfinEvents.type, "session")))
    .all()) {
    if (r.lifted || r.startedAt === null) continue;
    const list = out.get(r.itemId) ?? [];
    list.push({ id: r.id, startedAt: r.startedAt, endedAt: r.at, counted: r.counted });
    out.set(r.itemId, list);
  }
  return out;
}

/** The items the plugin lists as playing for a Jellyfin user, while the poll still waits. */
export function playingItems(app: App, serverId: string, remoteUserId: string, now: number) {
  const p = app.select().from(jellyfinPlugins).where(eq(jellyfinPlugins.serverId, serverId)).get();
  const user = jellyfinId(remoteUserId);
  return new Set(
    (p?.playing ?? [])
      .filter((x) => x.userId === user && stillPlaying(x.startedAt, p?.statusAt ?? null, now))
      .map((x) => x.itemId),
  );
}

/** Marks by hand the poll has not looked at yet. */
export function openMarks(app: App, serverId: string, userId: string, now: number) {
  return app
    .select({ id: jellyfinEvents.id, itemId: jellyfinEvents.itemId, lifted: jellyfinEvents.lifted })
    .from(jellyfinEvents)
    .where(
      and(
        mine(serverId, userId),
        eq(jellyfinEvents.type, "marked"),
        isNull(jellyfinEvents.handledAt),
        gte(jellyfinEvents.at, now - SLIP_MS),
      ),
    )
    .all();
}

export function noteMark(app: App, serverId: string, id: string, viewings: string[], now: number) {
  app
    .update(jellyfinEvents)
    .set({ handledAt: now, viewings })
    .where(and(eq(jellyfinEvents.serverId, serverId), eq(jellyfinEvents.id, id)))
    .run();
}

/** Drops what the poll remembered of an item, so it looks again. */
function forget(app: App, serverId: string, userId: string, itemId: string) {
  app
    .delete(mediaItemState)
    .where(
      and(
        eq(mediaItemState.serverId, serverId),
        eq(mediaItemState.userId, userId),
        eq(mediaItemState.itemId, itemId),
      ),
    )
    .run();
}

/**
 * A mark by hand after an unfinished session overrides it, and what the poll remembered of the
 * item goes, so it looks again. True when there was such a session.
 */
export function liftUnfinished(app: App, serverId: string, userId: string, itemId: string) {
  const last = app
    .select()
    .from(jellyfinEvents)
    .where(
      and(
        mine(serverId, userId),
        eq(jellyfinEvents.itemId, itemId),
        eq(jellyfinEvents.type, "session"),
      ),
    )
    .orderBy(desc(jellyfinEvents.at))
    .get();
  if (!last || last.counted || last.lifted) return false;
  app
    .update(jellyfinEvents)
    .set({ lifted: true })
    .where(and(eq(jellyfinEvents.serverId, serverId), eq(jellyfinEvents.id, last.id)))
    .run();
  forget(app, serverId, userId, itemId);
  return true;
}

/**
 * Whether an unfinished session was overridden while it ran: the last thing done by hand in it was
 * a mark, not an unmark or our own write back. A mark the poll already passed over is opened again.
 */
export function markedMeanwhile(
  app: App,
  serverId: string,
  userId: string,
  itemId: string,
  span: Span,
) {
  const last = app
    .select()
    .from(jellyfinEvents)
    .where(
      and(
        mine(serverId, userId),
        eq(jellyfinEvents.itemId, itemId),
        ne(jellyfinEvents.type, "session"),
        gte(jellyfinEvents.at, span.startedAt),
        lte(jellyfinEvents.at, span.endedAt),
        // An echo is handled at once and never gets viewings.
        or(isNull(jellyfinEvents.handledAt), isNotNull(jellyfinEvents.viewings)),
      ),
    )
    .orderBy(desc(jellyfinEvents.at))
    .get();
  if (last?.type !== "marked") return false;
  if (last.viewings?.length) return true;
  app
    .update(jellyfinEvents)
    .set({ lifted: true, handledAt: null })
    .where(and(eq(jellyfinEvents.serverId, serverId), eq(jellyfinEvents.id, last.id)))
    .run();
  forget(app, serverId, userId, itemId);
  return true;
}

/** Notes what write back is about to write, so the plugin's echo of it is known. */
export function noteWritten(
  app: App,
  serverId: string,
  userId: string,
  itemId: string,
  played: boolean,
  now: number,
) {
  const set = { writtenAt: now, writtenPlayed: played };
  app
    .insert(mediaItemState)
    .values({ serverId, userId, itemId, playCount: 0, lastPlayedAt: null, ...set })
    .onConflictDoUpdate({
      target: [mediaItemState.serverId, mediaItemState.userId, mediaItemState.itemId],
      set,
    })
    .run();
}

/**
 * The viewings of counted sessions that are in the history already: a viewing of the same film or
 * episode from this server, deleted ones too, with a date inside the session (the poll was there
 * first). Returns the session viewings to leave out, and the stored viewings that stand for them.
 */
export function coveredSessionViewings(
  app: App,
  serverId: string,
  userId: string,
  events: { id: string; titleKey: string; episodeId: number | null; watchedAt: string | null }[],
) {
  const skip = new Set<string>();
  const stands: string[] = [];
  const starts = [
    ...new Set(events.flatMap((e) => (e.watchedAt ? [Date.parse(e.watchedAt)] : []))),
  ];
  const byViewing = new Map<string, Span>();
  for (let i = 0; i < starts.length; i += 500) {
    for (const s of app
      .select()
      .from(jellyfinEvents)
      .where(
        and(
          mine(serverId, userId),
          eq(jellyfinEvents.counted, true),
          inArray(jellyfinEvents.startedAt, starts.slice(i, i + 500)),
        ),
      )
      .all()) {
      const startedAt = s.startedAt as number;
      const span = { startedAt, endedAt: s.at };
      for (const id of sessionViewingIds({
        source: "jellyfin",
        serverId,
        userId,
        eventId: s.id,
        startedAt,
      })) {
        byViewing.set(id, span);
      }
    }
  }
  for (const e of events) {
    const span = byViewing.get(e.id);
    if (!span) continue;
    const found = app
      .select({ id: watchEvents.id, at: watchEvents.watchedAt })
      .from(watchEvents)
      .where(
        and(
          eq(watchEvents.userId, userId),
          eq(watchEvents.itemId, e.episodeId === null ? e.titleKey : `episode:${e.episodeId}`),
          eq(watchEvents.source, "jellyfin"),
          or(eq(watchEvents.sourceRef, serverId), isNull(watchEvents.sourceRef)),
          gte(watchEvents.watchedAt, span.startedAt - SESSION_SLACK_MS),
          lte(watchEvents.watchedAt, span.endedAt + SESSION_SLACK_MS),
        ),
      )
      .all()
      .filter((v) => coveredBy(v.at, [span]));
    if (!found.length) continue;
    skip.add(e.id);
    stands.push(...found.map((v) => v.id));
  }
  return { skip, stands };
}
