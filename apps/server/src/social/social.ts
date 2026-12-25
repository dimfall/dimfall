// Friends and sharing: friend requests, invite links, and "watched together" with approval.
// Also the friends' feed and shared reviews. On self-hosted, everyone is connected without requests.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { uuidv7 } from "@dimfall/core";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { createNames } from "../catalog/names.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import {
  friendInvites,
  friendships,
  listItems,
  listMembers,
  lists,
  notifications,
  opinions,
  togetherRequests,
  user,
  userPreferences,
  watchEvents,
} from "../db/schema/app.ts";
import { getSetting, setSetting } from "../settings.ts";
import { toOpinion } from "../tracking/opinions.ts";
import type { Tracking } from "../tracking/tracking.ts";

/** Pending requests one person may have out at once: enough for real use, not for spam. */
export const MAX_PENDING = 50;
/** Live invite links per person. */
export const MAX_INVITES = 20;
/** How long an invite link stays valid. */
export const INVITE_DAYS = 7;
/** Friends one viewing can be shared with. */
export const MAX_WITH = 10;
/** What one person may have waiting for answers, and may make in an hour: nobody is flooded. */
export const MAX_PENDING_TOGETHER = 200;
/** The most "watched together" shares one person can make in an hour. */
export const MAX_TOGETHER_PER_HOUR = 500;
const EVERYONE = "everyoneConnected";

/** Why a social call was refused. */
export type SocialError =
  | "no_such_user"
  | "self"
  | "already_friends"
  | "already_connected"
  | "too_many_requests"
  | "too_many_invites"
  | "no_such_request"
  | "bad_invite"
  | "not_available";

/** A refused social call; `code` becomes the problem code of the API answer. */
export class SocialFail extends Error {
  readonly code: SocialError;
  constructor(code: SocialError) {
    super(code);
    this.code = code;
  }
}

/** A person as friends see them. */
export interface Person {
  id: string;
  name: string;
  username: string | null;
  /** The profile photo's address, when there is one. */
  image: string | null;
}

const ordered = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
const hash = (token: string) => createHash("sha256").update(token).digest("base64url");

/**
 * Friends, "watched together" and the people a list is shared with (phase 6). Friend
 * discovery is one of the edges that differ by mode: on a public instance people
 * are found by exact username, exact e-mail (only when they allow it) or an invite link; on a
 * self-hosted instance everyone is connected unless the admin turns that off, and then people
 * search the names of the instance. Nothing here ever lists people beyond that.
 */
export function createSocial(o: {
  dbs: Databases;
  config: Config;
  tracking: Tracking;
  now: () => number;
  languages?: () => string[];
}) {
  const app = o.dbs.appDb;
  const names = createNames(o.dbs.catalogDb, o.languages ?? (() => ["en-US"]));
  const publicInstance = o.config.MODE === "public";

  /** Self-hosted, on by default: everyone on the instance is a friend, without requests. */
  const everyoneConnected = () => !publicInstance && (getSetting<boolean>(app, EVERYONE) ?? true);

  function setEveryoneConnected(on: boolean) {
    if (publicInstance) throw new SocialFail("not_available");
    setSetting(app, EVERYONE, on, o.now());
  }

  // Blocked accounts are nobody's friend. On the public instance the operator account is not a
  // person here: regular users never see it (ADR 0009).
  const active = and(
    or(isNull(user.banned), eq(user.banned, false)),
    publicInstance ? sql`coalesce(${user.role}, '') not like '%admin%'` : undefined,
  );

  function person(id: string): Person | null {
    const row = app
      .select({ id: user.id, name: user.name, username: user.username, image: user.image })
      .from(user)
      .where(and(eq(user.id, id), active))
      .get();
    return row ?? null;
  }

  function people(ids: string[]): Map<string, Person> {
    if (ids.length === 0) return new Map();
    return new Map(
      app
        .select({ id: user.id, name: user.name, username: user.username, image: user.image })
        .from(user)
        .where(and(inArray(user.id, [...new Set(ids)]), active))
        .all()
        .map((p) => [p.id, p]),
    );
  }

  function row(a: string, b: string) {
    const [x, y] = ordered(a, b);
    return app
      .select()
      .from(friendships)
      .where(and(eq(friendships.userA, x), eq(friendships.userB, y)))
      .get();
  }

  function isFriend(a: string, b: string): boolean {
    if (a === b) return false;
    if (everyoneConnected()) return person(a) !== null && person(b) !== null;
    return row(a, b)?.status === "accepted" && person(b) !== null;
  }

  /** An in-app notification for a friend event; it is not pushed (other channels are optional). */
  function notify(userId: string, kind: string, payload: Record<string, unknown>, dedupe: string) {
    const t = o.now();
    app
      .insert(notifications)
      .values({
        id: randomUUID(),
        userId,
        kind,
        dedupeKey: dedupe,
        payload,
        createdAt: t,
        deliverAt: null,
        deliveredAt: t,
      })
      .onConflictDoNothing()
      .run();
  }

  function friends(userId: string): Person[] {
    if (everyoneConnected()) {
      return app
        .select({ id: user.id, name: user.name, username: user.username, image: user.image })
        .from(user)
        .where(and(ne(user.id, userId), active))
        .orderBy(sql`lower(${user.name})`)
        .all();
    }
    const rows = app
      .select()
      .from(friendships)
      .where(
        and(
          eq(friendships.status, "accepted"),
          or(eq(friendships.userA, userId), eq(friendships.userB, userId)),
        ),
      )
      .all();
    const who = people(rows.map((r) => (r.userA === userId ? r.userB : r.userA)));
    return [...who.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function overview(userId: string) {
    const prefs = app
      .select({ findable: userPreferences.findableByEmail })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .get();
    const connected = everyoneConnected();
    const pending = connected
      ? []
      : app
          .select()
          .from(friendships)
          .where(
            and(
              eq(friendships.status, "requested"),
              or(eq(friendships.userA, userId), eq(friendships.userB, userId)),
            ),
          )
          .all();
    const who = people(pending.map((r) => (r.userA === userId ? r.userB : r.userA)));
    const side = (incoming: boolean) =>
      pending
        .filter((r) => (r.requestedBy !== userId) === incoming)
        .map((r) => who.get(r.userA === userId ? r.userB : r.userA))
        .filter((p): p is Person => !!p);
    return {
      friends: friends(userId),
      incoming: side(true),
      outgoing: side(false),
      everyoneConnected: connected,
      /** How people are found here: by username always, by e-mail and links on a public instance. */
      canAddByEmail: publicInstance,
      canInvite: publicInstance,
      canSearch: !publicInstance && !connected,
      findableByEmail: prefs?.findable ?? false,
    };
  }

  function findByUsername(username: string) {
    const id = app
      .select({ id: user.id })
      .from(user)
      .where(and(sql`lower(${user.username}) = ${username.trim().toLowerCase()}`, active))
      .get()?.id;
    return id ?? null;
  }

  function findByEmail(email: string) {
    const r = app
      .select({ id: user.id, findable: userPreferences.findableByEmail })
      .from(user)
      .leftJoin(userPreferences, eq(userPreferences.userId, user.id))
      .where(and(sql`lower(${user.email}) = ${email.trim().toLowerCase()}`, active))
      .get();
    return r?.findable ? r.id : null;
  }

  function befriend(a: string, b: string, requestedBy: string) {
    const [x, y] = ordered(a, b);
    const t = o.now();
    app
      .insert(friendships)
      .values({ userA: x, userB: y, requestedBy, status: "accepted", createdAt: t, acceptedAt: t })
      .onConflictDoUpdate({
        target: [friendships.userA, friendships.userB],
        set: { status: "accepted", acceptedAt: t },
      })
      .run();
  }

  /**
   * A friend request by exact username, or (public instance) exact e-mail. For an e-mail the answer is the
   * same whether or not anyone can be found, so addresses cannot be tested this way.
   */
  function request(
    userId: string,
    to: { username?: string | undefined; email?: string | undefined },
  ) {
    if (everyoneConnected()) throw new SocialFail("already_connected");
    // The limit comes first: checked after a lookup, its answer would tell an address exists.
    const mine = app
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(friendships)
      .where(and(eq(friendships.status, "requested"), eq(friendships.requestedBy, userId)))
      .get();
    if ((mine?.n ?? 0) >= MAX_PENDING) throw new SocialFail("too_many_requests");
    let target: string | null = null;
    if (to.email !== undefined) {
      if (!publicInstance) throw new SocialFail("not_available");
      target = findByEmail(to.email);
      if (!target) return { sent: true as const };
    } else if (to.username !== undefined) {
      target = findByUsername(to.username);
      if (!target) throw new SocialFail("no_such_user");
    } else {
      throw new SocialFail("no_such_user");
    }
    if (target === userId) {
      if (to.email !== undefined) return { sent: true as const };
      throw new SocialFail("self");
    }
    const existing = row(userId, target);
    if (existing?.status === "accepted") {
      if (to.email !== undefined) return { sent: true as const };
      throw new SocialFail("already_friends");
    }
    if (existing && existing.requestedBy !== userId) {
      // They asked first: asking back is saying yes.
      accept(userId, target);
      return { sent: true as const };
    }
    if (existing) return { sent: true as const };
    const [x, y] = ordered(userId, target);
    app
      .insert(friendships)
      .values({ userA: x, userB: y, requestedBy: userId, status: "requested", createdAt: o.now() })
      .run();
    notify(target, "friend_request", { fromUser: userId }, `friend_request:${userId}`);
    return { sent: true as const };
  }

  function accept(userId: string, other: string) {
    const r = row(userId, other);
    if (r?.status !== "requested" || r.requestedBy === userId || !person(other)) {
      throw new SocialFail("no_such_request");
    }
    befriend(userId, other, other);
    notify(other, "friend_accepted", { fromUser: userId }, `friend_accepted:${userId}`);
    // The request is answered: it no longer needs attention in my list.
    app
      .update(notifications)
      .set({ readAt: o.now() })
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.dedupeKey, `friend_request:${other}`),
          isNull(notifications.readAt),
        ),
      )
      .run();
  }

  /** Declines a request, takes back my own, or ends a friendship; shared lists stop being shared. */
  function remove(userId: string, other: string) {
    const [x, y] = ordered(userId, other);
    app
      .delete(friendships)
      .where(and(eq(friendships.userA, x), eq(friendships.userB, y)))
      .run();
    for (const [owner, member] of [
      [userId, other],
      [other, userId],
    ] as const) {
      const theirs = app
        .select({ id: lists.id })
        .from(lists)
        .where(eq(lists.userId, owner))
        .all()
        .map((l) => l.id);
      if (theirs.length) {
        app
          .delete(listMembers)
          .where(and(inArray(listMembers.listId, theirs), eq(listMembers.userId, member)))
          .run();
      }
    }
    app
      .delete(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.dedupeKey, `friend_request:${other}`),
        ),
      )
      .run();
  }

  /** Self-hosted with "everyone here is connected" off: names on this instance, by part. */
  function search(userId: string, q: string): Person[] {
    if (publicInstance || everyoneConnected()) throw new SocialFail("not_available");
    const term = q.trim().toLowerCase();
    if (term.length < 2) return [];
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return app
      .select({ id: user.id, name: user.name, username: user.username, image: user.image })
      .from(user)
      .where(
        and(
          ne(user.id, userId),
          active,
          or(
            sql`lower(${user.name}) like ${like} escape '\\'`,
            sql`lower(${user.username}) like ${like} escape '\\'`,
          ),
        ),
      )
      .limit(20)
      .all();
  }

  function createInvite(userId: string) {
    if (!publicInstance) throw new SocialFail("not_available");
    const t = o.now();
    const live = app
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(friendInvites)
      .where(
        and(
          eq(friendInvites.createdBy, userId),
          isNull(friendInvites.usedAt),
          sql`${friendInvites.expiresAt} > ${t}`,
        ),
      )
      .get();
    if ((live?.n ?? 0) >= MAX_INVITES) throw new SocialFail("too_many_invites");
    const token = randomBytes(32).toString("base64url");
    const expiresAt = t + INVITE_DAYS * 86_400_000;
    app
      .insert(friendInvites)
      .values({ tokenHash: hash(token), createdBy: userId, createdAt: t, expiresAt })
      .run();
    return { token, expiresAt };
  }

  function liveInvite(token: string) {
    const inv = app
      .select()
      .from(friendInvites)
      .where(eq(friendInvites.tokenHash, hash(token)))
      .get();
    if (!inv || inv.usedAt !== null || inv.expiresAt <= o.now()) throw new SocialFail("bad_invite");
    const from = person(inv.createdBy);
    if (!from) throw new SocialFail("bad_invite");
    return { inv, from };
  }

  function invite(token: string) {
    if (!publicInstance) throw new SocialFail("not_available");
    return { from: liveInvite(token).from };
  }

  /** Taking up an invite link: the inviter asked by sharing it, so we are friends at once. */
  function acceptInvite(userId: string, token: string) {
    if (!publicInstance) throw new SocialFail("not_available");
    const { inv, from } = liveInvite(token);
    if (from.id === userId) throw new SocialFail("self");
    app
      .update(friendInvites)
      .set({ usedAt: o.now() })
      .where(eq(friendInvites.tokenHash, inv.tokenHash))
      .run();
    befriend(userId, from.id, from.id);
    notify(from.id, "friend_accepted", { fromUser: userId }, `friend_accepted:${userId}`);
    return { friend: from };
  }

  /**
   * After I marked viewings "watched with" friends: each friend gets one request per title to
   * approve. Names that are not my friends are skipped without a word.
   */
  function afterMark(
    userId: string,
    events: {
      id: string;
      titleKey: string;
      episodeId: number | null;
      watchedAt: number | null;
      precision: "exact" | "day" | "unknown";
    }[],
    withIds: string[],
  ) {
    const to = [...new Set(withIds)].slice(0, MAX_WITH).filter((f) => isFriend(userId, f));
    if (to.length === 0 || events.length === 0) return;
    const t = o.now();
    // The viewing itself is saved either way; only the asking stops at the caps.
    const count = (extra: ReturnType<typeof and> | undefined) =>
      Number(
        app
          .select({ n: sql<number>`count(*)`.mapWith(Number) })
          .from(togetherRequests)
          .where(and(eq(togetherRequests.fromUser, userId), extra))
          .get()?.n ?? 0,
      );
    let pending = count(eq(togetherRequests.status, "pending"));
    let lastHour = count(sql`${togetherRequests.createdAt} > ${t - 3_600_000}`);
    for (const friend of to) {
      const byTitle = new Map<string, string[]>();
      for (const e of events) {
        if (pending >= MAX_PENDING_TOGETHER || lastHour >= MAX_TOGETHER_PER_HOUR) break;
        const id = uuidv7(t);
        const res = app
          .insert(togetherRequests)
          .values({
            id,
            fromUser: userId,
            toUser: friend,
            sourceEventId: e.id,
            titleKey: e.titleKey,
            episodeId: e.episodeId,
            watchedAt: e.watchedAt,
            precision: e.precision,
            status: "pending",
            createdAt: t,
          })
          .onConflictDoNothing()
          .run();
        if (Number(res.changes ?? 0) > 0) {
          pending += 1;
          lastHour += 1;
          byTitle.set(e.titleKey, [...(byTitle.get(e.titleKey) ?? []), id]);
        }
      }
      for (const [titleKey, ids] of byTitle) {
        notify(
          friend,
          "together_request",
          { fromUser: userId, titleKey, requestIds: ids },
          `together:${ids[0]}`,
        );
      }
    }
  }

  /** Who was asked about a viewing that was taken back, for an undo of that. Newest last. */
  const takenBack = new Map<string, string[]>();
  const MAX_TAKEN_BACK = 5000;

  /**
   * After I undid taking viewings back: the friends whose request went with them are asked again.
   * Kept in memory only, since the undo comes within seconds.
   */
  function afterRestore(userId: string, events: Parameters<typeof afterMark>[1]) {
    const byFriend = new Map<string, typeof events>();
    for (const e of events) {
      for (const friend of takenBack.get(e.id) ?? []) {
        byFriend.set(friend, [...(byFriend.get(friend) ?? []), e]);
      }
      takenBack.delete(e.id);
    }
    for (const [friend, mine] of byFriend) afterMark(userId, mine, [friend]);
  }

  /**
   * After I took viewings back: requests for them that nobody answered yet go away, and so does
   * their notification once nothing is left in it. An answered request stays: the friend's own
   * history no longer depends on mine.
   */
  function afterUnmark(userId: string, eventIds: string[]) {
    app.transaction((tx) => {
      const gone: { id: string; toUser: string; event: string }[] = [];
      for (let i = 0; i < eventIds.length; i += 500) {
        gone.push(
          ...tx
            .delete(togetherRequests)
            .where(
              and(
                eq(togetherRequests.fromUser, userId),
                eq(togetherRequests.status, "pending"),
                inArray(togetherRequests.sourceEventId, eventIds.slice(i, i + 500)),
              ),
            )
            .returning({
              id: togetherRequests.id,
              toUser: togetherRequests.toUser,
              event: togetherRequests.sourceEventId,
            })
            .all(),
        );
      }
      if (gone.length === 0) return;
      for (const g of gone) takenBack.set(g.event, [...(takenBack.get(g.event) ?? []), g.toUser]);
      for (const id of takenBack.keys()) {
        if (takenBack.size <= MAX_TAKEN_BACK) break;
        takenBack.delete(id);
      }
      const ids = new Set(gone.map((g) => g.id));
      const asked = tx
        .select({ id: notifications.id, payload: notifications.payload })
        .from(notifications)
        .where(
          and(
            eq(notifications.kind, "together_request"),
            inArray(notifications.userId, [...new Set(gone.map((g) => g.toUser))]),
          ),
        )
        .all();
      for (const n of asked) {
        const all = Array.isArray(n.payload.requestIds) ? (n.payload.requestIds as string[]) : [];
        const left = all.filter((id) => !ids.has(id));
        if (left.length === all.length) continue;
        if (left.length === 0) {
          tx.delete(notifications).where(eq(notifications.id, n.id)).run();
        } else {
          tx.update(notifications)
            .set({ payload: { ...n.payload, requestIds: left } })
            .where(eq(notifications.id, n.id))
            .run();
        }
      }
    });
  }

  /** Approving adds the viewings to my own history, linked to the friend's; declining adds nothing. */
  async function answer(userId: string, ids: string[], approve: boolean) {
    const pending = app
      .select()
      .from(togetherRequests)
      .where(
        and(
          inArray(togetherRequests.id, ids),
          eq(togetherRequests.toUser, userId),
          eq(togetherRequests.status, "pending"),
        ),
      )
      .all();
    if (pending.length === 0) throw new SocialFail("no_such_request");
    const t = o.now();
    const set = (rows: typeof pending, status: "approved" | "declined") => {
      if (rows.length === 0) return;
      app
        .update(togetherRequests)
        .set({ status, answeredAt: t })
        .where(
          inArray(
            togetherRequests.id,
            rows.map((r) => r.id),
          ),
        )
        .run();
    };
    if (!approve) {
      set(pending, "declined");
      return { answered: pending.length };
    }
    // From someone who is no longer a friend: nothing comes into my history.
    const fromFriends = pending.filter((r) => isFriend(userId, r.fromUser));
    set(
      pending.filter((r) => !fromFriends.includes(r)),
      "declined",
    );
    const events = fromFriends.map((r, i) => ({
      request: r,
      id: uuidv7(t + i),
    }));
    const result = events.length
      ? await o.tracking.addEvents(
          userId,
          events.map(({ request: r, id }) => ({
            id,
            titleKey: r.titleKey as `tv:${number}`,
            episodeId: r.episodeId,
            watchedAt: r.watchedAt,
            precision: r.precision,
            source: "together",
            togetherGroup: r.sourceEventId,
          })),
        )
      : { rejected: [] as { id: string }[] };
    // A title TMDB has not got (yet) leaves its request open, to try again; any other refusal
    // will not change, so that request is declined rather than asked again and again.
    const code = new Map(
      result.rejected.map((x) => [x.id, "code" in x ? String(x.code) : "unknown_title"]),
    );
    set(
      events.filter((e) => !code.has(e.id)).map((e) => e.request),
      "approved",
    );
    set(
      events
        .filter(
          (e) =>
            code.has(e.id) &&
            code.get(e.id) !== "unknown_title" &&
            code.get(e.id) !== "title_pending",
        )
        .map((e) => e.request),
      "declined",
    );
    return { answered: pending.length };
  }

  /** Reviews my friends let friends read, as the reader sees them. */
  function sharedReviews(rows: (typeof opinions.$inferSelect)[], who: Map<string, Person>) {
    return rows.flatMap((r) => {
      const p = who.get(r.userId);
      const op = toOpinion(r);
      if (!p || !op.review || op.review.visibility === "private") return [];
      return [
        {
          person: p,
          target: op.target,
          titleKey: op.titleKey,
          season: r.season,
          episodeNumber: r.episodeNumber,
          rating: op.rating,
          reaction: op.reaction,
          review: { text: op.review.text, containsSpoilers: op.review.containsSpoilers },
          updatedAt: op.review.updatedAt,
        },
      ];
    });
  }
  const shared = sql`${opinions.reviewText} is not null and ${opinions.reviewVisibility} in ('friends', 'link')`;

  /** What my friends wrote about a title and its seasons and episodes, newest first. */
  function titleReviews(userId: string, titleKey: string) {
    const fr = friends(userId);
    if (fr.length === 0) return [];
    const rows = app
      .select()
      .from(opinions)
      .where(
        and(
          eq(opinions.titleKey, titleKey),
          inArray(
            opinions.userId,
            fr.map((f) => f.id),
          ),
          shared,
        ),
      )
      .all();
    return sharedReviews(rows, new Map(fr.map((f) => [f.id, f]))).sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
  }

  /**
   * What friends watched lately: one row per friend and title, the latest first. Only friends who
   * turned on "share what I watch", only dated viewings, and nothing from a friend's private
   * sides (reviews and lists have their own visibility). A friend who shares sees the same feed.
   */
  function feed(userId: string, limit = 30) {
    const sharing = friends(userId).filter(
      (f) =>
        app
          .select({ on: userPreferences.shareActivity })
          .from(userPreferences)
          .where(eq(userPreferences.userId, f.id))
          .get()?.on === true,
    );
    if (sharing.length === 0) return [];
    const rows = app
      .select({
        userId: watchEvents.userId,
        titleKey: watchEvents.titleKey,
        at: sql<number>`max(${watchEvents.watchedAt})`.mapWith(Number),
        n: sql<number>`count(*)`.mapWith(Number),
      })
      .from(watchEvents)
      .where(
        and(
          inArray(
            watchEvents.userId,
            sharing.map((f) => f.id),
          ),
          isNull(watchEvents.deletedAt),
          sql`${watchEvents.watchedAt} is not null`,
          ne(watchEvents.precision, "unknown"),
        ),
      )
      .groupBy(watchEvents.userId, watchEvents.titleKey)
      .orderBy(sql`3 desc`)
      .limit(limit)
      .all();
    const who = new Map(sharing.map((f) => [f.id, f]));
    const info = names.titleNames(rows.map((r) => r.titleKey));
    return rows.flatMap((r) => {
      const person = who.get(r.userId);
      return person
        ? [
            {
              person,
              titleKey: r.titleKey,
              title: info.get(r.titleKey)?.title ?? r.titleKey,
              posterPath: info.get(r.titleKey)?.posterPath ?? null,
              /** Viewings of this title (episodes of a series), to say "3 episodes". */
              count: r.n,
              at: r.at,
            },
          ]
        : [];
    });
  }

  /**
   * The friends I watched this title with (approved "watched together", either way round), the
   * most recent first. Only what I was part of: a friend's own history stays theirs.
   */
  function titleTogether(userId: string, titleKey: string) {
    const rows = app
      .select({
        other: sql<string>`case when ${togetherRequests.fromUser} = ${userId} then ${togetherRequests.toUser} else ${togetherRequests.fromUser} end`,
        n: sql<number>`count(*)`.mapWith(Number),
        at: sql<number>`max(coalesce(${togetherRequests.watchedAt}, ${togetherRequests.answeredAt}, ${togetherRequests.createdAt}))`.mapWith(
          Number,
        ),
      })
      .from(togetherRequests)
      .where(
        and(
          eq(togetherRequests.titleKey, titleKey),
          eq(togetherRequests.status, "approved"),
          or(eq(togetherRequests.fromUser, userId), eq(togetherRequests.toUser, userId)),
        ),
      )
      .groupBy(sql`1`)
      .orderBy(sql`3 desc`)
      .all();
    const who = people(rows.map((r) => r.other));
    return rows.flatMap((r) => {
      const p = who.get(r.other);
      return p && isFriend(userId, p.id) ? [{ person: p, count: r.n, lastAt: r.at }] : [];
    });
  }

  /**
   * A friend's page as I may see it: their reviews for friends, the lists they share with me, and
   * how often we watched together. Nothing else of theirs is shown.
   */
  function profile(userId: string, friendId: string) {
    if (!isFriend(userId, friendId)) throw new SocialFail("no_such_user");
    const p = person(friendId) as Person;
    const rows = app
      .select()
      .from(opinions)
      .where(and(eq(opinions.userId, friendId), shared))
      .orderBy(sql`${opinions.reviewAt} desc`)
      .limit(30)
      .all();
    const reviews = sharedReviews(rows, new Map([[p.id, p]]));
    const info = names.titleNames(reviews.map((r) => r.titleKey));
    const sharedLists = app
      .select({ id: lists.id, name: lists.name, role: listMembers.role })
      .from(lists)
      .innerJoin(listMembers, and(eq(listMembers.listId, lists.id), eq(listMembers.userId, userId)))
      .where(eq(lists.userId, friendId))
      .all();
    const counts = new Map(
      sharedLists.length
        ? app
            .select({ id: listItems.listId, n: sql<number>`count(*)`.mapWith(Number) })
            .from(listItems)
            .where(
              inArray(
                listItems.listId,
                sharedLists.map((l) => l.id),
              ),
            )
            .groupBy(listItems.listId)
            .all()
            .map((c) => [c.id, c.n])
        : [],
    );
    const together = app
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(togetherRequests)
      .where(
        and(
          eq(togetherRequests.status, "approved"),
          or(
            and(eq(togetherRequests.fromUser, userId), eq(togetherRequests.toUser, friendId)),
            and(eq(togetherRequests.fromUser, friendId), eq(togetherRequests.toUser, userId)),
          ),
        ),
      )
      .get();
    // The titles we watched together, the latest first, one row per title.
    const pairs = or(
      and(eq(togetherRequests.fromUser, userId), eq(togetherRequests.toUser, friendId)),
      and(eq(togetherRequests.fromUser, friendId), eq(togetherRequests.toUser, userId)),
    );
    const togetherTitles = app
      .select({
        titleKey: togetherRequests.titleKey,
        at: sql<number>`max(coalesce(${togetherRequests.watchedAt}, ${togetherRequests.answeredAt}, ${togetherRequests.createdAt}))`.mapWith(
          Number,
        ),
      })
      .from(togetherRequests)
      .where(and(eq(togetherRequests.status, "approved"), pairs))
      .groupBy(togetherRequests.titleKey)
      .orderBy(sql`2 desc`)
      .limit(12)
      .all();
    const togetherInfo = names.titleNames(togetherTitles.map((x) => x.titleKey));
    return {
      person: p,
      watchedTogether: together?.n ?? 0,
      together: togetherTitles.map((x) => ({
        titleKey: x.titleKey,
        title: togetherInfo.get(x.titleKey)?.title ?? x.titleKey,
        posterPath: togetherInfo.get(x.titleKey)?.posterPath ?? null,
        lastAt: new Date(x.at).toISOString(),
      })),
      lists: sharedLists.map((l) => ({ ...l, count: counts.get(l.id) ?? 0 })),
      reviews: reviews.map((r) => ({
        ...r,
        title: info.get(r.titleKey)?.title ?? r.titleKey,
        posterPath: info.get(r.titleKey)?.posterPath ?? null,
      })),
    };
  }

  return {
    titleReviews,
    titleTogether,
    feed,
    profile,
    everyoneConnected,
    setEveryoneConnected,
    isFriend,
    friends,
    people,
    overview,
    request,
    accept,
    remove,
    search,
    createInvite,
    invite,
    acceptInvite,
    afterMark,
    afterUnmark,
    afterRestore,
    answer,
    notify,
  };
}

export type Social = ReturnType<typeof createSocial>;
