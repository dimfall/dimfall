import { rmSync } from "node:fs";
import { join } from "node:path";
import { DELETION_GRACE_DAYS, PRODUCT_NAME } from "@dimfall/core";
import { eq, inArray, like, lt, lte, or, sql } from "drizzle-orm";
import { isAdminRole, NO_EMAIL_DOMAIN } from "../auth/auth.ts";
import type { AuthService } from "../auth/service.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import {
  accountDeletions,
  calendarFeeds,
  comments,
  followedPeople,
  friendships,
  listItems,
  lists,
  mediaLinks,
  mediaServers,
  newEpisodeDismissals,
  notificationRules,
  notifications,
  opinions,
  publicLinks,
  pushSubscriptions,
  serverRequests,
  session,
  togetherRequests,
  user,
  userPreferences,
  userTitles,
  verification,
  watchEvents,
} from "../db/schema/app.ts";
import type { Mailer } from "../mail/mailer.ts";
import { deletionMail } from "../mail/text.ts";
import { sweepOrphanComments } from "../social/comments.ts";

/**
 * Account data for the person: export, scheduled deletion with a grace period and erasure
 * (engineering §3).
 */

const DAY = 86_400_000;

/** The services and settings the accounts service is built from. */
export interface AccountsOptions {
  config: Config;
  dbs: Databases;
  authService: AuthService;
  now: () => number;
  mailer?: Mailer | null | undefined;
  log?: ((line: string) => void) | undefined;
}

/** Whether deleting an account was scheduled or done at once. */
export type DeletionOutcome = { outcome: "scheduled"; dueAt: number } | { outcome: "erased" };

/** Rows without the columns that only matter inside this database. */
const plain = <T extends { userId?: string | null; seq?: number }>(rows: T[]) =>
  rows.map(({ userId: _u, seq: _s, ...rest }) => rest);

/** Export, deletion and its grace period (engineering §3). */
export function createAccounts({ config, dbs, authService, now, mailer, log }: AccountsOptions) {
  const db = dbs.appDb;

  /** Everything the person owns, as JSON they can keep: the one-click export. */
  function exportFor(userId: string) {
    const me = db.select().from(user).where(eq(user.id, userId)).get();
    if (!me) return null;
    const mine = <C extends { userId: unknown }>(t: C) => eq(t.userId as never, userId);
    const feed = db.select().from(calendarFeeds).where(mine(calendarFeeds)).get();
    return {
      format: `${PRODUCT_NAME.toLowerCase()}-export`,
      version: 1,
      exportedAt: new Date(now()).toISOString(),
      /** Every time in this file is milliseconds since 1970 (UTC). */
      account: {
        name: me.name,
        username: me.displayUsername ?? me.username,
        email: me.email.endsWith(`@${NO_EMAIL_DOMAIN}`) ? null : me.email,
        createdAt: me.createdAt.getTime(),
      },
      // The switch PIN's hash is a credential, not data: it stays out.
      preferences:
        plain(db.select().from(userPreferences).where(mine(userPreferences)).all()).map(
          ({ switchPinHash: _pin, ...rest }) => rest,
        )[0] ?? null,
      watchEvents: plain(db.select().from(watchEvents).where(mine(watchEvents)).all()),
      titles: plain(db.select().from(userTitles).where(mine(userTitles)).all()),
      opinions: plain(db.select().from(opinions).where(mine(opinions)).all()),
      dismissedNewEpisodes: plain(
        db.select().from(newEpisodeDismissals).where(mine(newEpisodeDismissals)).all(),
      ),
      notificationRules: plain(
        db.select().from(notificationRules).where(mine(notificationRules)).all(),
      ),
      notifications: plain(db.select().from(notifications).where(mine(notifications)).all()),
      comments: plain(db.select().from(comments).where(mine(comments)).all()),
      // The browsers' own keys stay out: they are credentials, not data.
      pushDevices: db
        .select({ label: pushSubscriptions.label, createdAt: pushSubscriptions.createdAt })
        .from(pushSubscriptions)
        .where(mine(pushSubscriptions))
        .all(),
      lists: db
        .select()
        .from(lists)
        .where(mine(lists))
        .all()
        .map((l) => ({
          name: l.name,
          description: l.description,
          createdAt: l.createdAt,
          items: db
            .select()
            .from(listItems)
            .where(eq(listItems.listId, l.id))
            .orderBy(listItems.position)
            .all()
            .map((i) => ({ titleKey: i.titleKey, addedAt: i.addedAt })),
        })),
      calendarFeed: feed ? { createdAt: feed.createdAt } : null,
      publicLinks: db
        .select({
          kind: publicLinks.kind,
          target: publicLinks.target,
          createdAt: publicLinks.createdAt,
          revokedAt: publicLinks.revokedAt,
        })
        .from(publicLinks)
        .where(mine(publicLinks))
        .all(),
      serverRequests: plain(db.select().from(serverRequests).where(mine(serverRequests)).all()),
      followedPeople: db
        .select({
          personId: followedPeople.personId,
          name: followedPeople.name,
          followedAt: followedPeople.followedAt,
        })
        .from(followedPeople)
        .where(mine(followedPeople))
        .all(),
      // Which media server user I am linked to; the server's key stays out.
      mediaLinks: db
        .select({
          server: mediaServers.name,
          kind: mediaServers.kind,
          remoteName: mediaLinks.remoteName,
          importedAt: mediaLinks.importedAt,
        })
        .from(mediaLinks)
        .innerJoin(mediaServers, eq(mediaServers.id, mediaLinks.serverId))
        .where(mine(mediaLinks))
        .all(),
      ...social(userId),
    };
  }

  /** My friends and "watched together" requests, with the other person by username only. */
  function social(userId: string) {
    const pairs = db
      .select()
      .from(friendships)
      .where(or(eq(friendships.userA, userId), eq(friendships.userB, userId)))
      .all();
    const asks = db
      .select()
      .from(togetherRequests)
      .where(or(eq(togetherRequests.fromUser, userId), eq(togetherRequests.toUser, userId)))
      .all();
    const others = [
      ...pairs.map((p) => (p.userA === userId ? p.userB : p.userA)),
      ...asks.map((r) => (r.fromUser === userId ? r.toUser : r.fromUser)),
    ];
    const names = new Map(
      others.length
        ? db
            .select({ id: user.id, username: user.username })
            .from(user)
            .where(inArray(user.id, [...new Set(others)]))
            .all()
            .map((u) => [u.id, u.username])
        : [],
    );
    return {
      friends: pairs.map((p) => ({
        username: names.get(p.userA === userId ? p.userB : p.userA) ?? null,
        status: p.status,
        requestedByMe: p.requestedBy === userId,
        createdAt: p.createdAt,
        acceptedAt: p.acceptedAt,
      })),
      watchedTogether: asks.map((r) => ({
        direction: r.fromUser === userId ? "sent" : "received",
        with: names.get(r.fromUser === userId ? r.toUser : r.fromUser) ?? null,
        titleKey: r.titleKey,
        episodeId: r.episodeId,
        watchedAt: r.watchedAt,
        status: r.status,
        createdAt: r.createdAt,
      })),
    };
  }

  /** Password-reset links name the person by ID only; they go with the account. */
  const dropResetLinks = (userId: string) =>
    db
      .delete(verification)
      .where(
        sql`${like(verification.identifier, "reset-password:%")} AND ${verification.value} = ${userId}`,
      )
      .run();

  /** Removes the account and, through the cascades, everything that carries its ID. */
  const dropAvatar = (userId: string) =>
    rmSync(join(config.DATA_DIR, "avatars", userId.replace(/[^A-Za-z0-9_-]/g, "")), {
      force: true,
    });
  function erase(userId: string) {
    dropAvatar(userId);
    dropResetLinks(userId);
    db.delete(user).where(eq(user.id, userId)).run();
    sweepOrphanComments(db, now());
  }

  /**
   * Public instance: sign the person out everywhere and erase after the grace period; signing in again
   * cancels it. Self-hosted: erase now. Either way the last admin stays (ADR 0009).
   */
  function requestDeletion(userId: string): DeletionOutcome | { refused: "last_admin" } {
    const me = db.select().from(user).where(eq(user.id, userId)).get();
    if (!me) return { outcome: "erased" };
    if (
      isAdminRole(me.role) &&
      authService.activeAdminIds().filter((id) => id !== userId).length === 0
    ) {
      return { refused: "last_admin" };
    }
    if (config.MODE !== "public") {
      erase(userId);
      return { outcome: "erased" };
    }
    const t = now();
    const dueAt = t + DELETION_GRACE_DAYS * DAY;
    db.insert(accountDeletions)
      .values({ userId, requestedAt: t, dueAt })
      .onConflictDoUpdate({ target: accountDeletions.userId, set: { requestedAt: t, dueAt } })
      .run();
    db.delete(session).where(eq(session.userId, userId)).run();
    // Nothing more goes to the person's devices or through their calendar link while they wait.
    db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).run();
    db.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId)).run();
    if (mailer && authService.hasMail() && !me.email.endsWith(`@${NO_EMAIL_DOMAIN}`)) {
      const zone =
        db
          .select({ timezone: userPreferences.timezone })
          .from(userPreferences)
          .where(eq(userPreferences.userId, userId))
          .get()?.timezone ?? "UTC";
      void mailer
        .send(deletionMail(me.email, new Date(dueAt), DELETION_GRACE_DAYS, zone))
        .catch((e: Error) => log?.(`E-mail could not be sent: ${e.message}`));
    }
    return { outcome: "scheduled", dueAt };
  }

  /**
   * Expired one-time tokens (sign-in challenges, verification and reset links): every anonymous
   * passkey sign-in leaves one behind, and nothing else removes them.
   */
  function dropExpiredTokens() {
    db.delete(verification)
      .where(lt(verification.expiresAt, new Date(now())))
      .run();
  }

  /** The hourly job: erase the accounts whose grace period is over, in one statement. */
  function eraseDue(): number {
    dropExpiredTokens();
    const due = db
      .select({ userId: accountDeletions.userId })
      .from(accountDeletions)
      .where(lte(accountDeletions.dueAt, now()))
      .all();
    for (const { userId } of due) dropResetLinks(userId);
    // One statement, so a sign-in that cancels in another process cannot slip in between.
    const res = db
      .delete(user)
      .where(
        sql`${user.id} IN (SELECT ${accountDeletions.userId} FROM ${accountDeletions} WHERE ${accountDeletions.dueAt} <= ${now()})`,
      )
      .run();
    sweepOrphanComments(db, now());
    return Number(res.changes ?? 0);
  }

  /** An admin removes an account at once (no grace period); the route guards the last admin. */
  const eraseNow = (userId: string) => erase(userId);

  return { exportFor, requestDeletion, eraseDue, eraseNow };
}

export type Accounts = ReturnType<typeof createAccounts>;
