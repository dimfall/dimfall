// Reports on public comments and the operator's moderation queue (ADR 0022).

import { randomUUID } from "node:crypto";
import { and, asc, count, eq, gt, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import type { createNames } from "../catalog/names.ts";
import {
  commentBans,
  commentReports,
  comments,
  moderationActions,
  notifications,
  user,
} from "../db/schema/app.ts";
import type { Mailer } from "../mail/mailer.ts";
import { moderationMail } from "../mail/text.ts";

/** The reasons a comment can be reported for. */
export const REASONS = ["spam", "abuse", "spoiler", "illegal", "other"] as const;
/** One of the report reasons. */
export type Reason = (typeof REASONS)[number];
/** What the operator can do with a reported comment. */
export type ModerationAction = "dismiss" | "hide" | "restore" | "remove" | "warn" | "ban";

/** A moderator's hide is kept readable for its author this long, then erased (ADR 0022 §5). */
const HIDDEN_KEEP = 30 * 86_400_000;
/** A reporter's ID is erased this long after the report was handled (ADR 0022 §6). */
const REPORTER_KEEP = 183 * 86_400_000;
/** Three reports from accounts at least a week old hide a comment until the operator decides. */
const AUTO_HIDE_AT = 3;
const REPORTER_MIN_AGE = 7 * 86_400_000;
const DAY = 86_400_000;
/** Safety net against someone reporting everything. */
const REPORTS_PER_HOUR = 20;
const HOUR = 3_600_000;

/** A refused moderation call; `code` becomes the problem code of the API answer. */
export class ModerationFail extends Error {
  readonly code: "not_found" | "too_many" | "not_available";
  constructor(code: "not_found" | "too_many" | "not_available") {
    super(code);
    this.code = code;
  }
}

/**
 * Reports and the operator's queue for public comments (ADR 0022 §4 and §5): people report in
 * silence, the operator decides, every action is logged as codes only, and the author is told
 * what was done and why.
 */
export function createModeration(o: {
  db: NodeSQLiteDatabase;
  names: ReturnType<typeof createNames>;
  now: () => number;
  publicEnabled: () => boolean;
  /** Erases a comment: gone without replies, an empty place with them (ADR 0021). */
  erase: (id: string) => void;
  /** Public instance: the statement of reasons also goes by e-mail. */
  mailer?: Mailer | null;
  /** Where to object: the contact address of the legal details, when set. */
  contact?: () => string | null;
  log?: (line: string) => void;
}) {
  const db = o.db;

  /** A person reports a public comment. Silent: nothing is told back, and a repeat changes nothing. */
  function report(reporterId: string, commentId: string, reason: Reason, note?: string) {
    if (!o.publicEnabled()) throw new ModerationFail("not_available");
    const c = db.select().from(comments).where(eq(comments.id, commentId)).get();
    if (!c) throw new ModerationFail("not_found");
    if (c.scope !== "public" || c.removedAt !== null || !c.userId || c.userId === reporterId) {
      throw new ModerationFail("not_found");
    }
    const t = o.now();
    const recent = db
      .select({ n: count() })
      .from(commentReports)
      .where(and(eq(commentReports.reporterId, reporterId), gt(commentReports.createdAt, t - HOUR)))
      .get();
    if ((recent?.n ?? 0) >= REPORTS_PER_HOUR) throw new ModerationFail("too_many");
    db.insert(commentReports)
      .values({
        id: randomUUID(),
        commentId,
        reporterId,
        reason,
        note: note?.trim() ? note.trim().slice(0, 500) : null,
        createdAt: t,
        status: "open",
        handledAt: null,
      })
      .onConflictDoNothing()
      .run();
    autoHide(c.id, t);
  }

  /**
   * Three different reporters whose accounts are at least a week old hide the comment, reversibly,
   * until the operator has looked (ADR 0022 §4). Newer accounts' reports are kept but do not count,
   * so a swarm of fresh accounts cannot silence anyone.
   */
  function autoHide(commentId: string, t: number) {
    const c = db.select().from(comments).where(eq(comments.id, commentId)).get();
    if (!c) return;
    if (c.state !== "visible") return;
    const weighty = db
      .select({ n: sql<number>`count(distinct ${commentReports.reporterId})`.mapWith(Number) })
      .from(commentReports)
      .innerJoin(user, eq(user.id, commentReports.reporterId))
      .where(
        and(
          eq(commentReports.commentId, commentId),
          eq(commentReports.status, "open"),
          lt(user.createdAt, new Date(t - REPORTER_MIN_AGE)),
        ),
      )
      .get();
    if ((weighty?.n ?? 0) < AUTO_HIDE_AT) return;
    db.update(comments)
      .set({ state: "hidden", hiddenReason: null, hiddenAt: t, hiddenBy: "auto" })
      .where(eq(comments.id, commentId))
      .run();
    db.insert(moderationActions)
      .values({
        id: randomUUID(),
        at: t,
        actorId: null,
        action: "hide",
        commentId,
        userId: c.userId,
        reason: "auto",
      })
      .run();
  }

  const who = (id: string | null) =>
    id
      ? (db
          .select({ id: user.id, username: user.username })
          .from(user)
          .where(eq(user.id, id))
          .get() ?? null)
      : null;

  /** Open reports, grouped per comment, the oldest first, each with the thread around it. */
  function queue() {
    const groups = db
      .select({
        commentId: commentReports.commentId,
        first: sql<number>`min(${commentReports.createdAt})`.mapWith(Number),
        n: count(),
      })
      .from(commentReports)
      .where(eq(commentReports.status, "open"))
      .groupBy(commentReports.commentId)
      .orderBy(sql`2 asc`)
      .all();
    const items = groups.flatMap((g) => {
      const c = db.select().from(comments).where(eq(comments.id, g.commentId)).get();
      if (!c) return [];
      const reasons = db
        .select({ reason: commentReports.reason, n: count() })
        .from(commentReports)
        .where(and(eq(commentReports.commentId, c.id), eq(commentReports.status, "open")))
        .groupBy(commentReports.reason)
        .all();
      const notes = db
        .select({ note: commentReports.note })
        .from(commentReports)
        .where(
          and(
            eq(commentReports.commentId, c.id),
            eq(commentReports.status, "open"),
            isNotNull(commentReports.note),
          ),
        )
        .limit(3)
        .all()
        .flatMap((r) => (r.note ? [r.note] : []));
      const parent = c.parentId
        ? db.select().from(comments).where(eq(comments.id, c.parentId)).get()
        : undefined;
      const replies = db
        .select()
        .from(comments)
        .where(eq(comments.parentId, c.id))
        .orderBy(asc(comments.createdAt))
        .limit(5)
        .all();
      const line = (r: typeof c) => ({
        text: r.removedAt !== null ? null : r.text,
        author: who(r.userId)?.username ?? null,
      });
      return [
        {
          commentId: c.id,
          titleKey: c.titleKey,
          title: o.names.titleNames([c.titleKey]).get(c.titleKey)?.title ?? c.titleKey,
          target: c.target,
          text: c.text,
          state: c.state,
          containsSpoilers: c.containsSpoilers,
          author: who(c.userId),
          createdAt: c.createdAt,
          firstReportAt: g.first,
          reports: g.n,
          reasons: reasons.map((r) => ({ reason: r.reason, count: r.n })),
          notes,
          context: { parent: parent ? line(parent) : null, replies: replies.map(line) },
        },
      ];
    });
    return { open: items.length, items };
  }

  const log = (
    actorId: string,
    action: string,
    c: { id: string; userId: string | null },
    reason?: string,
  ) =>
    db
      .insert(moderationActions)
      .values({
        id: randomUUID(),
        at: o.now(),
        actorId,
        action: action as never,
        commentId: c.id,
        userId: c.userId,
        reason: reason ?? null,
      })
      .run();

  /** Tells the author what was done and why (the statement of reasons). */
  function notify(
    c: { id: string; userId: string | null; titleKey: string },
    action: string,
    reason: string,
    days?: number | null,
  ) {
    if (!c.userId) return;
    const t = o.now();
    // By e-mail too, when there is a real address (in the background, like the account mails).
    const to = db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, c.userId))
      .get()?.email;
    if (o.mailer && to && !to.endsWith("@users.invalid")) {
      const title = o.names.titleNames([c.titleKey]).get(c.titleKey)?.title ?? c.titleKey;
      void o.mailer
        .send(moderationMail(to, action, title, reason, o.contact?.() ?? null))
        .catch((e: Error) => o.log?.(`E-mail could not be sent: ${e.message}`));
    }
    db.insert(notifications)
      .values({
        id: randomUUID(),
        userId: c.userId,
        kind: "comment_moderated",
        dedupeKey: `moderation:${c.id}:${action}:${t}`,
        payload: {
          titleKey: c.titleKey,
          action,
          reason,
          ...(action === "ban" ? { days: days ?? null } : {}),
        },
        createdAt: t,
        deliverAt: null,
        deliveredAt: t,
      })
      .onConflictDoNothing()
      .run();
  }

  const settle = (commentId: string, status: "actioned" | "dismissed") =>
    db
      .update(commentReports)
      .set({ status, handledAt: o.now() })
      .where(and(eq(commentReports.commentId, commentId), eq(commentReports.status, "open")))
      .run();

  /** The operator's decision on a reported comment. */
  function act(
    operatorId: string,
    commentId: string,
    action: ModerationAction,
    reason?: Reason,
    days?: number | null,
  ) {
    const c = db.select().from(comments).where(eq(comments.id, commentId)).get();
    if (!c) throw new ModerationFail("not_found");
    if (c.scope !== "public") throw new ModerationFail("not_found");
    if (action === "dismiss") {
      settle(c.id, "dismissed");
      // Nothing was wrong: what the reports hid comes back.
      if (c.state === "hidden" && c.hiddenBy === "auto") {
        db.update(comments)
          .set({ state: "visible", hiddenReason: null, hiddenAt: null, hiddenBy: null })
          .where(eq(comments.id, c.id))
          .run();
      }
      log(operatorId, "dismiss", c);
      return;
    }
    if (action === "restore") {
      db.update(comments)
        .set({ state: "visible", hiddenReason: null, hiddenAt: null, hiddenBy: null })
        .where(eq(comments.id, c.id))
        .run();
      settle(c.id, "dismissed");
      log(operatorId, "restore", c);
      return;
    }
    const why = reason ?? "other";
    if (action === "hide") {
      db.update(comments)
        .set({ state: "hidden", hiddenReason: why, hiddenAt: o.now(), hiddenBy: "moderator" })
        .where(eq(comments.id, c.id))
        .run();
      settle(c.id, "actioned");
      notify(c, "hide", why);
      log(operatorId, "hide", c, why);
      return;
    }
    if (action === "ban") {
      // The author may not write for everyone: `days` null means without end.
      if (!c.userId) throw new ModerationFail("not_found");
      ban(operatorId, c, why, days ?? null);
      return;
    }
    if (action === "warn") {
      settle(c.id, "actioned");
      notify(c, "warn", why);
      log(operatorId, "warn", c, why);
      return;
    }
    // remove: tell the author, record it, then erase (the reports go with a deleted comment).
    settle(c.id, "actioned");
    notify(c, "remove", why);
    log(operatorId, "remove", c, why);
    o.erase(c.id);
  }

  function ban(
    operatorId: string,
    c: { id: string; userId: string | null; titleKey: string },
    why: string,
    days: number | null,
  ) {
    if (!c.userId) return;
    const t = o.now();
    const until = days === null ? null : t + days * DAY;
    db.insert(commentBans)
      .values({ userId: c.userId, until, reason: why, createdAt: t })
      .onConflictDoUpdate({ target: commentBans.userId, set: { until, reason: why, createdAt: t } })
      .run();
    settle(c.id, "actioned");
    notify(c, "ban", why, days);
    log(operatorId, "comment_ban", c, why);
  }

  /** The people who may not write for everyone right now. */
  function bans() {
    const t = o.now();
    return db
      .select({
        userId: commentBans.userId,
        until: commentBans.until,
        reason: commentBans.reason,
        username: user.username,
      })
      .from(commentBans)
      .innerJoin(user, eq(user.id, commentBans.userId))
      .all()
      .filter((b) => b.until === null || b.until > t);
  }

  function lift(operatorId: string, userId: string) {
    const row = db.select().from(commentBans).where(eq(commentBans.userId, userId)).get();
    if (!row) throw new ModerationFail("not_found");
    db.delete(commentBans).where(eq(commentBans.userId, userId)).run();
    db.insert(moderationActions)
      .values({
        id: randomUUID(),
        at: o.now(),
        actorId: operatorId,
        action: "lift_ban",
        commentId: null,
        userId,
        reason: null,
      })
      .run();
  }

  /** Hourly: erase what the retention rules of ADR 0022 say, and forget old reporters. */
  function sweep() {
    const t = o.now();
    const stale = db
      .select({ id: comments.id })
      .from(comments)
      .where(
        and(
          eq(comments.state, "hidden"),
          eq(comments.hiddenBy, "moderator"),
          isNull(comments.removedAt),
          lt(comments.hiddenAt, t - HIDDEN_KEEP),
        ),
      )
      .all();
    for (const { id } of stale) o.erase(id);
    db.update(commentReports)
      .set({ reporterId: null })
      .where(
        and(
          isNotNull(commentReports.reporterId),
          isNotNull(commentReports.handledAt),
          lt(commentReports.handledAt, t - REPORTER_KEEP),
        ),
      )
      .run();
  }

  return { report, queue, act, sweep, bans, lift };
}
