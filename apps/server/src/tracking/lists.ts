// Custom lists: create, fill, order and share them with friends.

import { type TitleKey, uuidv7 } from "@dimfall/core";
import { and, asc, count, desc, eq, inArray, max, or } from "drizzle-orm";
import type { Catalog } from "../catalog/catalog.ts";
import { createNames } from "../catalog/names.ts";
import type { Databases } from "../db/open.ts";
import { listItems, listMembers, lists, user, userTitles } from "../db/schema/app.ts";
import { titles } from "../db/schema/catalog.ts";

/** The most lists one person can have. */
export const MAX_LISTS = 100;
/** The most titles on one list. */
export const MAX_ITEMS = 5_000;

/** Why a lists call was refused. */
export type ListsError =
  | "too_many_lists"
  | "too_many_items"
  | "no_such_list"
  | "no_such_title"
  | "bad_order"
  | "not_allowed"
  | "not_a_friend";

/** A refused lists call; `code` becomes the problem code of the API answer. */
export class ListsFail extends Error {
  readonly code: ListsError;
  constructor(code: ListsError) {
    super(code);
    this.code = code;
  }
}

/** How I relate to a list: mine, or shared with me to edit or to view. */
export type ListRole = "owner" | "edit" | "view";

/** A person on a list: its owner or a member. */
export interface ListPerson {
  id: string;
  name: string;
  username: string | null;
}

/** A list as shown in the overview. */
export interface ListSummary {
  id: string;
  role: ListRole;
  /** Who made the list, when it is someone else's. */
  owner: ListPerson | null;
  name: string;
  description: string;
  count: number;
  /** Up to four posters for the cover. */
  posters: string[];
  updatedAt: number;
  /** When asked about a title: whether it is on this list. */
  contains?: boolean;
}

/** One title on a list. */
export interface ListItem {
  key: string;
  kind: "movie" | "tv";
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  addedAt: number;
  /** For the person asking: a film seen, or a series seen up to its last aired episode. */
  watched: boolean;
  /** For the person asking, a series: the share of aired episodes seen; null for a film. */
  progress: number | null;
}

/** A list with its titles and, for the owner, its members. */
export interface ListDetail extends Omit<ListSummary, "posters" | "contains"> {
  items: ListItem[];
  /** The friends it is shared with; only the owner sees them. */
  members: (ListPerson & { role: "view" | "edit" })[];
}

/**
 * My personal lists (Trakt's custom lists): any number of films and series in an order I choose.
 * A list can be shared with friends, to view or to edit: editors add, remove and
 * reorder titles; only the owner renames, deletes and shares it.
 */
export function createLists(o: {
  dbs: Databases;
  catalog: Catalog;
  languages: () => string[];
  now: () => number;
  /** Friends (phase 6): who may be added to a list, and the in-app notice they get. */
  social?: {
    isFriend: (a: string, b: string) => boolean;
    notify: (
      userId: string,
      kind: string,
      payload: Record<string, unknown>,
      dedupe: string,
    ) => void;
  };
}) {
  const app = o.dbs.appDb;
  const names = createNames(o.dbs.catalogDb, o.languages);

  /** My relation to a list; a list I cannot see does not exist for me. */
  const access = (userId: string, id: string) => {
    const row = app.select().from(lists).where(eq(lists.id, id)).get();
    if (!row) throw new ListsFail("no_such_list");
    if (row.userId === userId) return { row, role: "owner" as ListRole };
    const m = app
      .select({ role: listMembers.role })
      .from(listMembers)
      .where(and(eq(listMembers.listId, id), eq(listMembers.userId, userId)))
      .get();
    // Shared with a friend: once we are no longer friends, the list is gone for them too.
    if (!m || (o.social && !o.social.isFriend(userId, row.userId))) {
      throw new ListsFail("no_such_list");
    }
    return { row, role: m.role as ListRole };
  };
  const own = (userId: string, id: string) => {
    const a = access(userId, id);
    if (a.role !== "owner") throw new ListsFail("not_allowed");
    return a.row;
  };
  const canEdit = (userId: string, id: string) => {
    const a = access(userId, id);
    if (a.role === "view") throw new ListsFail("not_allowed");
    return a.row;
  };
  const people = (ids: string[]): Map<string, ListPerson> =>
    ids.length === 0
      ? new Map()
      : new Map(
          app
            .select({ id: user.id, name: user.name, username: user.username })
            .from(user)
            .where(inArray(user.id, [...new Set(ids)]))
            .all()
            .map((p) => [p.id, p]),
        );

  function summaries(userId: string, title?: string): ListSummary[] {
    const shared = app
      .select({ listId: listMembers.listId, role: listMembers.role })
      .from(listMembers)
      .where(eq(listMembers.userId, userId))
      .all();
    const roleOf = new Map(shared.map((s) => [s.listId, s.role as ListRole]));
    const rows = app
      .select()
      .from(lists)
      .where(
        shared.length
          ? or(
              eq(lists.userId, userId),
              inArray(
                lists.id,
                shared.map((s) => s.listId),
              ),
            )
          : eq(lists.userId, userId),
      )
      .orderBy(desc(lists.updatedAt), asc(lists.id))
      .all()
      // A list shared by someone who is no longer a friend is not mine to see.
      .filter((r) => r.userId === userId || !o.social || o.social.isFriend(userId, r.userId));
    const owners = people(rows.filter((r) => r.userId !== userId).map((r) => r.userId));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const counts = new Map(
      app
        .select({ id: listItems.listId, n: count() })
        .from(listItems)
        .where(inArray(listItems.listId, ids))
        .groupBy(listItems.listId)
        .all()
        .map((r) => [r.id, r.n]),
    );
    const first = app
      .select()
      .from(listItems)
      .where(inArray(listItems.listId, ids))
      .orderBy(asc(listItems.position))
      .all();
    const keysByList = new Map<string, string[]>();
    for (const it of first) {
      const l = keysByList.get(it.listId) ?? [];
      l.push(it.titleKey);
      keysByList.set(it.listId, l);
    }
    const posterOf = new Map(
      o.dbs.catalogDb
        .select({ key: titles.key, poster: titles.posterPath })
        .from(titles)
        .where(inArray(titles.key, [...new Set(first.map((f) => f.titleKey))]))
        .all()
        .map((t) => [t.key as string, t.poster]),
    );
    return rows.map((r) => {
      const keys = keysByList.get(r.id) ?? [];
      return {
        id: r.id,
        role: r.userId === userId ? "owner" : (roleOf.get(r.id) ?? "view"),
        owner: r.userId === userId ? null : (owners.get(r.userId) ?? null),
        name: r.name,
        description: r.description,
        count: counts.get(r.id) ?? 0,
        posters: keys
          .map((k) => posterOf.get(k))
          .filter((p): p is string => Boolean(p))
          .slice(0, 4),
        updatedAt: r.updatedAt,
        ...(title ? { contains: keys.includes(title) } : {}),
      };
    });
  }

  function create(userId: string, input: { name: string; description?: string | undefined }) {
    const have = app.select({ n: count() }).from(lists).where(eq(lists.userId, userId)).get();
    if ((have?.n ?? 0) >= MAX_LISTS) throw new ListsFail("too_many_lists");
    const t = o.now();
    const id = uuidv7(t);
    app
      .insert(lists)
      .values({
        id,
        userId,
        name: input.name,
        description: input.description ?? "",
        createdAt: t,
        updatedAt: t,
      })
      .run();
    return id;
  }

  function detail(userId: string, id: string): ListDetail {
    const { row, role } = access(userId, id);
    const items = app
      .select()
      .from(listItems)
      .where(eq(listItems.listId, id))
      .orderBy(asc(listItems.position), asc(listItems.titleKey))
      .all();
    const info = names.titleNames(items.map((i) => i.titleKey));
    const keys = items.map((i) => i.titleKey);
    const catalog = new Map(
      keys.length === 0
        ? []
        : o.dbs.catalogDb
            .select({ key: titles.key, kind: titles.kind, backdrop: titles.backdropPath })
            .from(titles)
            .where(inArray(titles.key, keys))
            .all()
            .map((t) => [t.key as string, t]),
    );
    // My own progress on each title, also on a list a friend shared with me.
    const mine = new Map(
      keys.length === 0
        ? []
        : app
            .select({
              key: userTitles.titleKey,
              kind: userTitles.kind,
              watched: userTitles.watchedCount,
              aired: userTitles.airedCount,
              viewings: userTitles.viewingCount,
              deletedAt: userTitles.deletedAt,
            })
            .from(userTitles)
            .where(and(eq(userTitles.userId, userId), inArray(userTitles.titleKey, keys)))
            .all()
            .filter((t) => t.deletedAt === null)
            .map((t) => [t.key, t]),
    );
    const members =
      role === "owner"
        ? app.select().from(listMembers).where(eq(listMembers.listId, id)).all()
        : [];
    const who = people([
      ...members.map((m) => m.userId),
      ...(role === "owner" ? [] : [row.userId]),
    ]);
    return {
      id: row.id,
      role,
      owner: role === "owner" ? null : (who.get(row.userId) ?? null),
      members: members.flatMap((m) => {
        const p = who.get(m.userId);
        return p ? [{ ...p, role: m.role as "view" | "edit" }] : [];
      }),
      name: row.name,
      description: row.description,
      count: items.length,
      updatedAt: row.updatedAt,
      items: items.map((i) => {
        const kind =
          catalog.get(i.titleKey)?.kind ?? (i.titleKey.startsWith("movie:") ? "movie" : "tv");
        const me = mine.get(i.titleKey);
        const progress =
          kind === "tv" ? (me && me.aired > 0 ? Math.min(1, me.watched / me.aired) : 0) : null;
        return {
          key: i.titleKey,
          kind,
          title: info.get(i.titleKey)?.title ?? i.titleKey,
          year: info.get(i.titleKey)?.year ?? null,
          posterPath: info.get(i.titleKey)?.posterPath ?? null,
          backdropPath: catalog.get(i.titleKey)?.backdrop ?? null,
          addedAt: i.addedAt,
          watched: kind === "tv" ? progress === 1 : (me?.viewings ?? 0) > 0,
          progress,
        };
      }),
    };
  }

  function update(
    userId: string,
    id: string,
    change: { name?: string | undefined; description?: string | undefined },
  ) {
    own(userId, id);
    app
      .update(lists)
      .set({
        ...(change.name !== undefined ? { name: change.name } : {}),
        ...(change.description !== undefined ? { description: change.description } : {}),
        updatedAt: o.now(),
      })
      .where(eq(lists.id, id))
      .run();
  }

  function remove(userId: string, id: string) {
    own(userId, id);
    app.delete(lists).where(eq(lists.id, id)).run();
  }

  /** Puts a title at the end of a list; asking again changes nothing. */
  async function add(userId: string, id: string, key: TitleKey) {
    canEdit(userId, id);
    try {
      await o.catalog.ensure(key);
    } catch (e) {
      if (e instanceof Error && "status" in e && (e as { status: number }).status === 404) {
        throw new ListsFail("no_such_title");
      }
      throw e;
    }
    const already = app
      .select()
      .from(listItems)
      .where(and(eq(listItems.listId, id), eq(listItems.titleKey, key)))
      .get();
    if (already) return;
    const have = app
      .select({ n: count(), top: max(listItems.position) })
      .from(listItems)
      .where(eq(listItems.listId, id))
      .get();
    if ((have?.n ?? 0) >= MAX_ITEMS) throw new ListsFail("too_many_items");
    const t = o.now();
    app
      .insert(listItems)
      .values({ listId: id, titleKey: key, position: (have?.top ?? -1) + 1, addedAt: t })
      .onConflictDoNothing()
      .run();
    app.update(lists).set({ updatedAt: t }).where(eq(lists.id, id)).run();
  }

  function removeItem(userId: string, id: string, key: string) {
    canEdit(userId, id);
    app
      .delete(listItems)
      .where(and(eq(listItems.listId, id), eq(listItems.titleKey, key)))
      .run();
    app.update(lists).set({ updatedAt: o.now() }).where(eq(lists.id, id)).run();
  }

  /** The new order of the whole list: exactly the titles on it, each once. */
  function reorder(userId: string, id: string, keys: string[]) {
    canEdit(userId, id);
    const have = app
      .select({ key: listItems.titleKey })
      .from(listItems)
      .where(eq(listItems.listId, id))
      .all()
      .map((r) => r.key);
    if (
      keys.length !== have.length ||
      new Set(keys).size !== keys.length ||
      !keys.every((k) => have.includes(k))
    ) {
      throw new ListsFail("bad_order");
    }
    app.transaction((tx) => {
      keys.forEach((k, i) => {
        tx.update(listItems)
          .set({ position: i })
          .where(and(eq(listItems.listId, id), eq(listItems.titleKey, k)))
          .run();
      });
      tx.update(lists).set({ updatedAt: o.now() }).where(eq(lists.id, id)).run();
    });
  }

  /** Shares my list with a friend, or changes what they may do with it. */
  function share(userId: string, id: string, friendId: string, role: "view" | "edit") {
    own(userId, id);
    if (!o.social?.isFriend(userId, friendId)) throw new ListsFail("not_a_friend");
    const t = o.now();
    const before = app
      .select()
      .from(listMembers)
      .where(and(eq(listMembers.listId, id), eq(listMembers.userId, friendId)))
      .get();
    app
      .insert(listMembers)
      .values({ listId: id, userId: friendId, role, addedAt: t })
      .onConflictDoUpdate({ target: [listMembers.listId, listMembers.userId], set: { role } })
      .run();
    if (!before) {
      o.social.notify(friendId, "list_shared", { fromUser: userId, listId: id }, `list:${id}`);
    }
  }

  /** The owner takes a friend off the list, or a friend leaves a list shared with them. */
  function unshare(userId: string, id: string, memberId: string) {
    const { role } = access(userId, id);
    if (role !== "owner" && memberId !== userId) throw new ListsFail("not_allowed");
    app
      .delete(listMembers)
      .where(and(eq(listMembers.listId, id), eq(listMembers.userId, memberId)))
      .run();
  }

  return {
    summaries,
    create,
    detail,
    update,
    remove,
    add,
    removeItem,
    reorder,
    share,
    unshare,
  };
}

export type Lists = ReturnType<typeof createLists>;
