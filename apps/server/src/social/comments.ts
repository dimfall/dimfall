// Comments on titles and episodes, for friends or in public (ADR 0022), with the limits that keep them calm.

import { uuidv7 } from "@dimfall/core";
import {
  and,
  count,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { createNames } from "../catalog/names.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import { commentBans, commentBlocks, comments, user, watchEvents } from "../db/schema/app.ts";
import type { Mailer } from "../mail/mailer.ts";
import { getSetting, setSetting } from "../settings.ts";
import { createModeration } from "./moderation.ts";
import type { Person, Social } from "./social.ts";

/** Why a comments call was refused. */
export type CommentError =
  | "not_found"
  | "too_many"
  | "bad_target"
  | "bad_parent"
  | "not_available"
  | "too_new"
  | "not_watched"
  | "no_links"
  | "banned";

/** Who can read a comment: the author's friends, or everyone. */
export type Scope = "friends" | "public";

/** A refused comments call; `code` becomes the problem code of the API answer. */
export class CommentsFail extends Error {
  readonly code: CommentError;
  constructor(code: CommentError) {
    super(code);
    this.code = code;
  }
}

/** At most this many comments an hour per person: friends are few, so this is only a safety net. */
const PER_HOUR = 30;
const HOUR = 3_600_000;
const MAX_ON_TARGET = 500;
/** Public comments (ADR 0022): at most 10 an hour and 3 a minute, from accounts at least 7 days old. */
const PUBLIC_PER_HOUR = 10;
const PUBLIC_PER_MINUTE = 3;
const PUBLIC_MIN_AGE = 7 * 24 * HOUR;
/** Anything that looks like a link; public comments may not hold one. */
const LINK = /(https?:\/\/|www\.)/i;
const SETTING = "publicComments";

/**
 * Erases what the deleted accounts left (ADR 0021): a comment whose author is gone (`user_id`
 * null) loses its text and stays as a placeholder if it has replies, and is deleted if it has none.
 * Runs after accounts are removed, so a sign-in that cancels a deletion can never lose a comment.
 */
export function sweepOrphanComments(db: NodeSQLiteDatabase, now: number) {
  db.update(comments)
    .set({ text: "", containsSpoilers: false, removedAt: now })
    .where(and(isNull(comments.userId), isNull(comments.removedAt)))
    .run();
  // A placeholder nobody replies to any more has nothing left to hold together.
  db.run(
    sql`DELETE FROM comments WHERE removed_at IS NOT NULL AND user_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.parent_id = comments.id)`,
  );
}

/** Comments among friends on an episode or a film, in both modes (ADR 0021, layer A). */
export function createComments(o: {
  dbs: Databases;
  social: Social;
  config: Config;
  languages: () => string[];
  now: () => number;
  mailer?: Mailer | null;
  log?: (line: string) => void;
}) {
  const db = o.dbs.appDb;

  /** Public threads exist on a public instance only, and only once the operator switches them on. */
  const publicEnabled = () =>
    o.config.MODE === "public" && getSetting<boolean>(db, SETTING) === true;
  const setPublicEnabled = (on: boolean) => setSetting(db, SETTING, on, o.now());

  /** Whether the person marked this episode (or film) as watched. */
  function watched(userId: string, target: string) {
    const row = db
      .select({ n: count() })
      .from(watchEvents)
      .where(
        and(
          eq(watchEvents.userId, userId),
          eq(watchEvents.itemId, target),
          isNull(watchEvents.deletedAt),
        ),
      )
      .get();
    return (row?.n ?? 0) > 0;
  }

  /** The people whose comments I see: me and my friends. */
  function audience(userId: string): Map<string, Person | null> {
    const m = new Map<string, Person | null>(o.social.friends(userId).map((f) => [f.id, f]));
    m.set(userId, null);
    return m;
  }

  /** The people I blocked: I do not see their public comments, and they are not told. */
  const blockedBy = (userId: string) =>
    new Set(
      db
        .select({ id: commentBlocks.blockedId })
        .from(commentBlocks)
        .where(eq(commentBlocks.blockerId, userId))
        .all()
        .map((b) => b.id),
    );

  function blocks(userId: string) {
    const ids = [...blockedBy(userId)];
    const people = o.social.people(ids);
    return ids.flatMap((id) => {
      const p = people.get(id);
      return p ? [{ userId: id, username: p.username }] : [];
    });
  }

  function block(userId: string, blockedId: string) {
    if (userId === blockedId) throw new CommentsFail("bad_target");
    const exists = db.select({ id: user.id }).from(user).where(eq(user.id, blockedId)).get();
    if (!exists) throw new CommentsFail("not_found");
    db.insert(commentBlocks)
      .values({ blockerId: userId, blockedId, createdAt: o.now() })
      .onConflictDoNothing()
      .run();
  }

  function unblock(userId: string, blockedId: string) {
    db.delete(commentBlocks)
      .where(and(eq(commentBlocks.blockerId, userId), eq(commentBlocks.blockedId, blockedId)))
      .run();
  }

  function list(userId: string, target: string, scope: Scope = "friends") {
    if (scope === "public" && !publicEnabled()) throw new CommentsFail("not_available");
    const who = audience(userId);
    const blocked = scope === "public" ? blockedBy(userId) : new Set<string>();
    // The authors I may see are chosen in SQL, before the limit: a crowd of blocked or hidden
    // comments must not push the others out of the first 500.
    const seeable =
      scope === "public"
        ? and(
            or(eq(comments.state, "visible"), eq(comments.userId, userId)),
            sql`${comments.userId} IS NOT NULL`,
            blocked.size > 0 ? notInArray(comments.userId, [...blocked]) : undefined,
          )
        : inArray(comments.userId, [...who.keys()]);
    const onTarget = and(eq(comments.target, target), eq(comments.scope, scope));
    const withRowid = { ...getTableColumns(comments), rowid: sql<number>`rowid`.mapWith(Number) };
    const found = db
      .select(withRowid)
      .from(comments)
      .where(and(onTarget, seeable))
      .orderBy(comments.createdAt, sql`rowid`)
      .limit(MAX_ON_TARGET)
      .all();
    // A comment I can see may answer one I cannot: that one stays as an empty place.
    const have = new Set(found.map((r) => r.id));
    const missing = [
      ...new Set(found.flatMap((r) => (r.parentId && !have.has(r.parentId) ? [r.parentId] : []))),
    ];
    const rows = [
      ...found,
      ...(missing.length > 0
        ? db
            .select(withRowid)
            .from(comments)
            .where(and(onTarget, inArray(comments.id, missing)))
            .all()
        : []),
    ].sort((a, b) => a.createdAt - b.createdAt || a.rowid - b.rowid);
    // Friends: me and my friends. Public: everyone who wrote one, except what is hidden: that is
    // only for its author, and for others only as an empty place if answers hang under it.
    const visibleAuthor = (r: (typeof rows)[number]) =>
      r.userId !== null &&
      (scope === "public"
        ? (r.state === "visible" || r.userId === userId) && !blocked.has(r.userId)
        : who.has(r.userId));
    const keep = new Set(rows.filter(visibleAuthor).map((r) => r.id));
    // A placeholder stays when a comment I can see replies to it.
    for (const r of rows) if (keep.has(r.id) && r.parentId) keep.add(r.parentId);
    const shown = rows.filter((r) => keep.has(r.id));
    const ids = new Set(shown.map((r) => r.id));
    const people = o.social.people(shown.flatMap((r) => (r.userId ? [r.userId] : [])));
    // Strangers see the username and the photo, never the display name (ADR 0022).
    const shownPerson = (p: Person | undefined): Person | null =>
      p ? (scope === "public" ? { ...p, name: p.username ?? "member" } : p) : null;
    return shown.map((r) => {
      // Hidden and not mine: only a place for the answers under it.
      // Kept only for the answers under it (a stranger's comment a friend answered): no text, no person.
      const veiled =
        !visibleAuthor(r) ||
        (r.state === "hidden" && r.userId !== userId) ||
        (r.userId !== null && blocked.has(r.userId));
      const gone = r.removedAt !== null || veiled;
      const mineHidden = r.state === "hidden" && r.userId === userId;
      return {
        id: r.id,
        // A reply whose parent I cannot see is shown on its own.
        parentId: r.parentId && ids.has(r.parentId) ? r.parentId : null,
        person: r.userId && !veiled ? shownPerson(people.get(r.userId)) : null,
        mine: r.userId === userId,
        removed: gone,
        text: gone ? null : r.text,
        containsSpoilers: r.containsSpoilers,
        createdAt: r.createdAt,
        // My own comment that was hidden: by whom, and why (null while it is only under review).
        hidden: mineHidden ? { by: r.hiddenBy ?? "moderator", reason: r.hiddenReason } : null,
      };
    });
  }

  function create(
    userId: string,
    input: {
      titleKey: string;
      target: string;
      text: string;
      parentId?: string | undefined;
      containsSpoilers: boolean;
      scope?: Scope | undefined;
    },
  ) {
    const scope = input.scope ?? "friends";
    const episode = /^episode:\d{1,9}$/.test(input.target);
    if (!(episode ? input.titleKey.startsWith("tv:") : input.target === input.titleKey)) {
      throw new CommentsFail("bad_target");
    }
    const text = input.text.trim();
    if (!text) throw new CommentsFail("bad_target");
    const t = o.now();
    const recent = db
      .select({ n: count() })
      .from(comments)
      .where(and(eq(comments.userId, userId), gt(comments.createdAt, t - HOUR)))
      .get();
    if ((recent?.n ?? 0) >= PER_HOUR) throw new CommentsFail("too_many");
    if (scope === "public") checkPublic(userId, input.target, input.text, t);
    if (input.parentId) {
      const parent = db.select().from(comments).where(eq(comments.id, input.parentId)).get();
      const who = audience(userId);
      // One level deep, on the same target and scope, to a comment I may see.
      if (
        !parent ||
        parent.target !== input.target ||
        parent.scope !== scope ||
        parent.parentId !== null ||
        parent.removedAt !== null ||
        parent.state !== "visible" ||
        !parent.userId ||
        (scope === "public" && blockedBy(userId).has(parent.userId)) ||
        (scope === "friends" && !who.has(parent.userId))
      ) {
        throw new CommentsFail("bad_parent");
      }
    }
    const id = uuidv7(t);
    db.insert(comments)
      .values({
        id,
        userId,
        scope,
        titleKey: input.titleKey,
        target: input.target,
        parentId: input.parentId ?? null,
        text,
        containsSpoilers: input.containsSpoilers,
        createdAt: t,
        removedAt: null,
      })
      .run();
    return id;
  }

  /** The rules of ADR 0022 for a public comment, in the order a person can fix them. */
  function checkPublic(userId: string, target: string, text: string, t: number) {
    if (!publicEnabled()) throw new CommentsFail("not_available");
    const ban = db.select().from(commentBans).where(eq(commentBans.userId, userId)).get();
    if (ban && (ban.until === null || ban.until > t)) throw new CommentsFail("banned");
    const me = db.select({ at: user.createdAt }).from(user).where(eq(user.id, userId)).get();
    if (!me || t - me.at.getTime() < PUBLIC_MIN_AGE) throw new CommentsFail("too_new");
    if (!watched(userId, target)) throw new CommentsFail("not_watched");
    if (LINK.test(text)) throw new CommentsFail("no_links");
    const sinceHour = db
      .select({ n: count() })
      .from(comments)
      .where(
        and(
          eq(comments.userId, userId),
          eq(comments.scope, "public"),
          gt(comments.createdAt, t - HOUR),
        ),
      )
      .get();
    const sinceMinute = db
      .select({ n: count() })
      .from(comments)
      .where(
        and(
          eq(comments.userId, userId),
          eq(comments.scope, "public"),
          gt(comments.createdAt, t - 60_000),
        ),
      )
      .get();
    if ((sinceHour?.n ?? 0) >= PUBLIC_PER_HOUR || (sinceMinute?.n ?? 0) >= PUBLIC_PER_MINUTE) {
      throw new CommentsFail("too_many");
    }
  }

  /** Erases a comment (ADR 0021): gone if nobody replied, an empty placeholder if somebody did. */
  function erase(id: string) {
    const c = db.select().from(comments).where(eq(comments.id, id)).get();
    if (!c) return;
    const replies = db.select({ n: count() }).from(comments).where(eq(comments.parentId, id)).get();
    if ((replies?.n ?? 0) > 0) {
      db.update(comments)
        .set({
          userId: null,
          text: "",
          containsSpoilers: false,
          removedAt: o.now(),
          state: "visible",
          hiddenReason: null,
          hiddenAt: null,
          hiddenBy: null,
        })
        .where(eq(comments.id, id))
        .run();
      return;
    }
    db.delete(comments).where(eq(comments.id, id)).run();
    // The last reply to a placeholder takes the placeholder with it.
    if (c.parentId) {
      db.run(
        sql`DELETE FROM comments WHERE id = ${c.parentId} AND removed_at IS NOT NULL AND user_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.parent_id = ${c.parentId})`,
      );
    }
  }

  /** Erases my own comment. */
  function remove(userId: string, id: string) {
    const c = db
      .select({ id: comments.id })
      .from(comments)
      .where(and(eq(comments.id, id), eq(comments.userId, userId)))
      .get();
    if (!c) throw new CommentsFail("not_found");
    erase(id);
  }

  /** The person's own comments, for the account export. */
  const exportFor = (userId: string) =>
    db
      .select()
      .from(comments)
      .where(eq(comments.userId, userId))
      .all()
      .map((c) => ({ ...c }));

  const moderation = createModeration({
    db,
    names: createNames(o.dbs.catalogDb, o.languages),
    now: o.now,
    publicEnabled,
    erase,
    mailer: o.mailer ?? null,
    contact: () => getSetting<{ contactEmail?: string }>(db, "legal")?.contactEmail || null,
    ...(o.log ? { log: o.log } : {}),
  });

  return {
    list,
    create,
    remove,
    exportFor,
    publicEnabled,
    setPublicEnabled,
    moderation,
    blocks,
    block,
    unblock,
  };
}

export type Comments = ReturnType<typeof createComments>;
