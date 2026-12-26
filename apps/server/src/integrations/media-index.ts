// What is on the media servers, and who may see it: the films and series, with season numbers, that
// each linked person's own access lists. The adapter (mediaservers.ts) does the asking; this keeps
// the index (engineering §7.8).

import {
  knownMatches,
  type LibraryItem,
  libraryLookup,
  libraryTitles,
  lookDue,
  removedByFullLook,
  type TitleKey,
} from "@dimfall/core";
import { and, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Browse, ResolveItem } from "../catalog/browse.ts";
import type { Catalog } from "../catalog/catalog.ts";
import { isTmdbOutage } from "../catalog/tmdb.ts";
import type { Databases } from "../db/open.ts";
import {
  mediaIndexAccess,
  mediaIndexItems,
  mediaIndexState,
  mediaLinks,
  mediaMatches,
  mediaServers,
} from "../db/schema/app.ts";

type Server = typeof mediaServers.$inferSelect;
type Link = typeof mediaLinks.$inferSelect;

/** One line of a server's list: a film, a series, or a season of one. */
export type ListedEntry =
  | (LibraryItem & { addedAt: number | null })
  | { kind: "season"; seriesId: string; season: number; addedAt: number | null };

/** How the adapter asks a server, always through one person's own access. */
export interface LibrarySource {
  /** False when the server cannot say what this link may see: then nothing is listed. */
  supported(kind: Server["kind"], remoteUserId: string): boolean;
  /**
   * Pages through what the person can see, added since `since` (all of it when null), until
   * `onPage` says stop. `complete` is false when the list ended early.
   */
  list(
    s: Server,
    l: Link,
    since: number | null,
    onPage: (entries: ListedEntry[]) => boolean,
  ): Promise<{ complete: boolean; libraries?: number }>;
  /** Whether the server answers and no longer knows this person. */
  gone(s: Server, l: Link): Promise<boolean>;
  /** Whether the server says the person has no film or series library at all. */
  noLibraries(s: Server, l: Link): Promise<boolean>;
}

const HOUR = 3_600_000;
/** An item without a title is searched for again with the next day's look. */
const MATCH_AGAIN_MS = 20 * HOUR;
/** Facts that could not be fetched are asked for again after a few days. */
const FACTS_AGAIN_MS = 72 * HOUR;
/** Per run of the catalog job, so other jobs keep their turn. */
const MATCH_BATCH = 40;
const FACTS_BATCH = 20;
const CHUNK = 500;
const GONE = "This user is no longer on the server";
/** A page is at most 500; a server that sends far more is not taken at its word. */
const PAGE_CAP = 2000;
/** How long one run of the catalog job may hold the job loop. */
const FILL_MS = 20_000;
/** A search or fetch that failed waits this long, so the others are not stuck behind it. */
const BACKOFF_MS = 10 * 60_000;

const chunks = <T>(list: T[]) =>
  Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) =>
    list.slice(i * CHUNK, (i + 1) * CHUNK),
  );

export function createMediaIndex(o: {
  dbs: Databases;
  now: () => number;
  catalog: Catalog;
  browse: Browse;
  source: LibrarySource;
  log: (line: string) => void;
}) {
  const app = o.dbs.appDb;
  /** Links being looked at now (`server:user`). */
  const looking = new Set<string>();
  /** Searches and fetches that failed, until when. Only in memory: nothing was tried. */
  const backoff = new Map<string, number>();
  const waiting = (what: string) => (backoff.get(what) ?? 0) > o.now();

  const linkOf = (serverId: string, userId: string) =>
    app
      .select()
      .from(mediaLinks)
      .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
      .get();
  const stateOf = (serverId: string, userId: string) =>
    app
      .select()
      .from(mediaIndexState)
      .where(and(eq(mediaIndexState.serverId, serverId), eq(mediaIndexState.userId, userId)))
      .get();
  const setState = (
    serverId: string,
    userId: string,
    set: Partial<typeof mediaIndexState.$inferInsert>,
  ) =>
    app
      .update(mediaIndexState)
      .set(set)
      .where(and(eq(mediaIndexState.serverId, serverId), eq(mediaIndexState.userId, userId)))
      .run();
  const accessOf = (serverId: string, userId: string) =>
    and(eq(mediaIndexAccess.serverId, serverId), eq(mediaIndexAccess.userId, userId));

  /** Items nobody can see any more. */
  function prune(serverId: string) {
    o.dbs.app
      .prepare(
        "DELETE FROM media_index_items WHERE server_id = ? AND NOT EXISTS (SELECT 1 FROM media_index_access a WHERE a.server_id = media_index_items.server_id AND a.item_id = media_index_items.item_id)",
      )
      .run(serverId);
  }

  /** A person's access to a server's libraries goes (unlinked, or another user there). */
  function forget(serverId: string, userId: string) {
    app.delete(mediaIndexAccess).where(accessOf(serverId, userId)).run();
    app
      .delete(mediaIndexState)
      .where(and(eq(mediaIndexState.serverId, serverId), eq(mediaIndexState.userId, userId)))
      .run();
    prune(serverId);
  }

  function drop(serverId: string, userId: string, itemIds: string[]) {
    for (const part of chunks(itemIds)) {
      app
        .delete(mediaIndexAccess)
        .where(and(accessOf(serverId, userId), inArray(mediaIndexAccess.itemId, part)))
        .run();
    }
    if (itemIds.length) prune(serverId);
  }

  /** A person can no longer open a server: what they could see goes, and the next look is full. */
  function lose(serverId: string, userId: string, error: string) {
    app.delete(mediaIndexAccess).where(accessOf(serverId, userId)).run();
    setState(serverId, userId, {
      error,
      fullAt: null,
      newest: null,
      emptyCount: 0,
      emptySince: null,
      emptyAt: null,
    });
    prune(serverId);
  }

  /** One page of films and series, matched by what needs no search. */
  function write(
    serverId: string,
    userId: string,
    items: (LibraryItem & { addedAt: number | null })[],
    seenAt: number,
    arrivedAt: number | null,
  ) {
    for (const part of chunks(items)) writeChunk(serverId, userId, part, seenAt, arrivedAt);
  }

  function writeChunk(
    serverId: string,
    userId: string,
    items: (LibraryItem & { addedAt: number | null })[],
    seenAt: number,
    arrivedAt: number | null,
  ) {
    const listed = items.map((item) => ({ item, lookup: libraryLookup(serverId, item) }));
    const matches = knownMatches(listed.map((x) => x.lookup));
    // A title the admin chose wins.
    for (const m of app
      .select({ ref: mediaMatches.ref, titleKey: mediaMatches.titleKey })
      .from(mediaMatches)
      .where(
        and(
          eq(mediaMatches.serverId, serverId),
          inArray(
            mediaMatches.ref,
            listed.map((x) => x.lookup.ref),
          ),
        ),
      )
      .all()) {
      matches.set(m.ref, m.titleKey);
    }
    app.transaction(() => {
      for (const { item, lookup } of listed) {
        const titleKey = matches.get(lookup.ref);
        const set = {
          kind: item.kind,
          ref: lookup.ref,
          lookup: { ...lookup },
          name: item.name,
          year: item.year,
          addedAt: item.addedAt,
          seenAt,
          ...(titleKey ? { titleKey } : {}),
        };
        app
          .insert(mediaIndexItems)
          .values({ serverId, itemId: item.id, ...set })
          .onConflictDoUpdate({
            target: [mediaIndexItems.serverId, mediaIndexItems.itemId],
            set,
          })
          .run();
        app
          .insert(mediaIndexAccess)
          .values({ serverId, userId, itemId: item.id, seasons: [], arrivedAt })
          .onConflictDoNothing()
          .run();
      }
    });
  }

  /** The season numbers of the series seen. After a complete look they replace what was there. */
  function writeSeasons(
    serverId: string,
    userId: string,
    seasons: Map<string, Set<number>>,
    replace: boolean,
  ) {
    for (const part of chunks([...seasons])) {
      app.transaction(() => {
        for (const [itemId, found] of part) {
          const where = and(accessOf(serverId, userId), eq(mediaIndexAccess.itemId, itemId));
          const row = app.select().from(mediaIndexAccess).where(where).get();
          if (!row) continue;
          const all = new Set([...(replace ? [] : row.seasons), ...found]);
          app
            .update(mediaIndexAccess)
            .set({ seasons: [...all].sort((a, b) => a - b) })
            .where(where)
            .run();
        }
      });
    }
  }

  /** Lists one person's libraries on one server and brings the index in line. */
  async function lookAt(s: Server, l: Link, mode: "full" | "added") {
    if (!o.source.supported(s.kind, l.remoteUserId)) return;
    const key = `${s.id}:${l.userId}`;
    if (looking.has(key)) return;
    looking.add(key);
    // Unlinked, or linked as someone else, while the server was answering: write nothing more.
    const current = () => {
      const now = linkOf(s.id, l.userId);
      return now?.remoteUserId === l.remoteUserId && now.sealed === l.sealed;
    };
    try {
      const started = o.now();
      const before = stateOf(s.id, l.userId);
      app
        .insert(mediaIndexState)
        .values({ serverId: s.id, userId: l.userId, lookedAt: started })
        .onConflictDoUpdate({
          target: [mediaIndexState.serverId, mediaIndexState.userId],
          set: { lookedAt: started },
        })
        .run();
      // Asked before a full look: a server may answer an unknown user with everything.
      if (mode === "full" && (await o.source.gone(s, l))) {
        if (current()) lose(s.id, l.userId, GONE);
        return;
      }
      // A little overlap: files can be dated a bit before the server lists them.
      const since =
        mode === "full" ? null : (before?.newest ?? before?.fullAt ?? started - 24 * HOUR) - HOUR;
      const seen = new Set<string>();
      const seasons = new Map<string, Set<number>>();
      let newest = before?.newest ?? null;
      const result = await o.source.list(s, l, since, (entries) => {
        if (!current()) return false;
        const over = entries.length > PAGE_CAP;
        const items: (LibraryItem & { addedAt: number | null })[] = [];
        for (const e of entries.slice(0, PAGE_CAP)) {
          // A file dated in the future must not hide what is added after it.
          if (e.addedAt !== null) {
            newest = Math.max(newest ?? 0, Math.min(e.addedAt, started));
          }
          if (e.kind === "season") {
            const of = seasons.get(e.seriesId) ?? new Set<number>();
            seasons.set(e.seriesId, of.add(e.season));
          } else {
            items.push(e);
            seen.add(e.id);
            if (e.kind === "tv" && !seasons.has(e.id)) seasons.set(e.id, new Set());
          }
        }
        // Until one look has seen everything, nothing can be called new.
        write(s.id, l.userId, items, started, before?.fullAt ? started : null);
        return !over;
      });
      if (!current()) return;
      writeSeasons(s.id, l.userId, seasons, mode === "full" && result.complete);
      if (mode === "added") {
        const error = result.complete ? null : "The list from the server ended early";
        // An empty full look still stands until a full look says otherwise.
        setState(s.id, l.userId, { newest, ...(before?.emptyAt && !error ? {} : { error }) });
        return;
      }
      const had = app
        .select({ id: mediaIndexAccess.itemId })
        .from(mediaIndexAccess)
        .where(accessOf(s.id, l.userId))
        .all()
        .map((x) => x.id);
      const noLibraries =
        seen.size === 0 && had.length > 0
          ? result.libraries === 0 ||
            (result.libraries === undefined && (await o.source.noLibraries(s, l)))
          : false;
      if (!current()) return;
      const r = removedByFullLook(had, seen, {
        complete: result.complete,
        noLibraries,
        now: started,
        empty: before?.emptyCount
          ? { count: before.emptyCount, since: before.emptySince ?? started }
          : null,
      });
      drop(s.id, l.userId, r.remove);
      setState(s.id, l.userId, {
        newest,
        error: r.error,
        ...(r.error === null ? { fullAt: started } : {}),
        emptyCount: r.empty?.count ?? 0,
        emptySince: r.empty?.since ?? null,
        // Only a look that found nothing puts off the next full one.
        emptyAt: r.empty && result.complete ? started : null,
      });
    } catch (e) {
      if (current()) {
        setState(s.id, l.userId, { error: (e as Error).message });
        const status = (e as { status?: number }).status;
        // A person's own token that is refused: they cannot open the server any more.
        const refused = l.sealed !== null && (status === 401 || status === 403);
        if (refused) lose(s.id, l.userId, (e as Error).message);
        else if ((status === 400 || status === 404) && (await o.source.gone(s, l))) {
          if (current()) lose(s.id, l.userId, GONE);
        }
      }
      throw e;
    } finally {
      looking.delete(key);
    }
  }

  const servers = () =>
    new Map(
      app
        .select()
        .from(mediaServers)
        .all()
        .map((s) => [s.id, s]),
    );

  /** What is due, one link after the other; a server that cannot be reached waits for next time. */
  async function look() {
    const byId = servers();
    // What an erased account or a removed link left behind, that nobody can see.
    for (const id of byId.keys()) prune(id);
    const down = new Set<string>();
    for (const l of app.select().from(mediaLinks).all()) {
      const s = byId.get(l.serverId);
      if (!s || down.has(s.id)) continue;
      const state = stateOf(s.id, l.userId);
      const due = lookDue({
        serverId: s.id,
        now: o.now(),
        fullAt: state?.fullAt ?? null,
        lookedAt: state?.lookedAt ?? null,
        emptyAt: state?.emptyAt ?? null,
      });
      if (!due) continue;
      try {
        await lookAt(s, l, due);
      } catch (e) {
        if ((e as { code?: string }).code === "unreachable") down.add(s.id);
        o.log(`Listing the libraries on ${s.name} failed: ${(e as Error).message}`);
      }
    }
  }

  /** A full look at one link now: right after linking. */
  async function lookNow(serverId: string, userId: string) {
    const s = servers().get(serverId);
    const l = linkOf(serverId, userId);
    if (!s || !l) return;
    await lookAt(s, l, "full").catch((e) =>
      o.log(`Listing the libraries on ${s.name} failed: ${(e as Error).message}`),
    );
  }

  /** The admin chose a title for a film or series: the index follows at once. */
  function chosen(serverId: string, ref: string, titleKey: string) {
    app
      .update(mediaIndexItems)
      .set({ titleKey })
      .where(and(eq(mediaIndexItems.serverId, serverId), eq(mediaIndexItems.ref, ref)))
      .run();
  }

  /**
   * Searches for the titles of a few items their IDs did not settle, one at a time. Only an answer
   * is noted as a try. False when TMDB did not answer.
   */
  async function matchSome(until: number) {
    const t = o.now();
    const rows = app
      .select()
      .from(mediaIndexItems)
      .where(
        and(
          isNull(mediaIndexItems.titleKey),
          or(isNull(mediaIndexItems.matchedAt), lt(mediaIndexItems.matchedAt, t - MATCH_AGAIN_MS)),
        ),
      )
      .limit(MATCH_BATCH + backoff.size)
      .all()
      .filter((r) => !waiting(r.ref))
      .slice(0, MATCH_BATCH);
    for (const r of rows) {
      if (performance.now() >= until) break;
      const [found] = await o.browse.resolve([r.lookup as unknown as ResolveItem]);
      if (found?.failed) {
        backoff.set(r.ref, o.now() + BACKOFF_MS);
        return false;
      }
      const key = found?.key;
      app
        .update(mediaIndexItems)
        .set({ matchedAt: t, ...(key?.startsWith(`${r.kind}:`) ? { titleKey: key } : {}) })
        .where(
          and(
            eq(mediaIndexItems.serverId, r.serverId),
            eq(mediaIndexItems.itemId, r.itemId),
            isNull(mediaIndexItems.titleKey),
          ),
        )
        .run();
    }
    return true;
  }

  /**
   * Fetches the catalog facts (genres, length, score, poster) of a few titles the catalog does not
   * have yet, those people track first. A title it has is left to the catalog's own refresh.
   */
  async function factsForSome(until: number) {
    const t = o.now();
    const due = (
      o.dbs.app
        .prepare(
          `SELECT i.title_key AS k FROM media_index_items i
           LEFT JOIN catalog.titles t ON t.key = i.title_key
           WHERE i.title_key IS NOT NULL AND t.key IS NULL AND (i.facts_at IS NULL OR i.facts_at < ?)
           GROUP BY i.title_key
           ORDER BY EXISTS (SELECT 1 FROM user_titles u WHERE u.title_key = i.title_key) DESC
           LIMIT ?`,
        )
        .all(t - FACTS_AGAIN_MS, FACTS_BATCH + backoff.size) as { k: TitleKey }[]
    )
      .filter(({ k }) => !waiting(k))
      .slice(0, FACTS_BATCH);
    const tried = (k: TitleKey) =>
      app.update(mediaIndexItems).set({ factsAt: t }).where(eq(mediaIndexItems.titleKey, k)).run();
    for (const { k } of due) {
      if (performance.now() >= until) break;
      try {
        await o.catalog.ensure(k);
        tried(k);
      } catch (e) {
        if (isTmdbOutage(e)) {
          backoff.set(k, o.now() + BACKOFF_MS);
          return;
        }
        tried(k);
      }
    }
  }

  async function fill() {
    for (const [what, until] of backoff) if (until <= o.now()) backoff.delete(what);
    const until = performance.now() + FILL_MS;
    if (await matchSome(until)) await factsForSome(until);
  }

  /** The titles a person can see on their servers. */
  function titles(userId: string) {
    const rows = app
      .select({
        titleKey: mediaIndexItems.titleKey,
        addedAt: mediaIndexItems.addedAt,
        seasons: mediaIndexAccess.seasons,
        serverId: mediaServers.id,
        serverName: mediaServers.name,
      })
      .from(mediaIndexAccess)
      .innerJoin(
        mediaIndexItems,
        and(
          eq(mediaIndexItems.serverId, mediaIndexAccess.serverId),
          eq(mediaIndexItems.itemId, mediaIndexAccess.itemId),
        ),
      )
      .innerJoin(mediaServers, eq(mediaServers.id, mediaIndexAccess.serverId))
      .where(and(eq(mediaIndexAccess.userId, userId), isNotNull(mediaIndexItems.titleKey)))
      .all();
    return libraryTitles(rows.map((r) => ({ ...r, titleKey: r.titleKey as string })));
  }

  /** Which of these titles are on a server of this person. */
  function has(userId: string, keys: string[]): Set<string> {
    if (!keys.length) return new Set();
    return new Set(
      app
        .select({ titleKey: mediaIndexItems.titleKey })
        .from(mediaIndexItems)
        .innerJoin(
          mediaIndexAccess,
          and(
            eq(mediaIndexItems.serverId, mediaIndexAccess.serverId),
            eq(mediaIndexItems.itemId, mediaIndexAccess.itemId),
          ),
        )
        .where(and(eq(mediaIndexAccess.userId, userId), inArray(mediaIndexItems.titleKey, keys)))
        .all()
        .map((r) => r.titleKey as string),
    );
  }

  /** Per server the person is linked to: whether it can be listed, and how the last looks went. */
  function status(userId: string) {
    return app
      .select({
        serverId: mediaServers.id,
        name: mediaServers.name,
        kind: mediaServers.kind,
        remoteUserId: mediaLinks.remoteUserId,
        completeAt: mediaIndexState.fullAt,
        error: mediaIndexState.error,
      })
      .from(mediaLinks)
      .innerJoin(mediaServers, eq(mediaServers.id, mediaLinks.serverId))
      .leftJoin(
        mediaIndexState,
        and(
          eq(mediaIndexState.serverId, mediaLinks.serverId),
          eq(mediaIndexState.userId, mediaLinks.userId),
        ),
      )
      .where(eq(mediaLinks.userId, userId))
      .all()
      .map(({ kind, remoteUserId, ...r }) => ({
        ...r,
        supported: o.source.supported(kind, remoteUserId),
      }));
  }

  return { look, lookNow, fill, forget, prune, chosen, titles, has, status };
}
