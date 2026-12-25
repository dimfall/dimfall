// Notifications: detects aired episodes and friend events, keeps the list, and delivers by push
// and the other channels on each person's schedule.

import { randomUUID } from "node:crypto";
import {
  asSummary,
  dueAnnouncements,
  isUpdate,
  nextDelivery,
  type Timing,
  type TitleKey,
} from "@dimfall/core";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { createNames } from "../catalog/names.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import {
  listMembers,
  lists,
  notificationRules,
  notifications,
  pushSubscriptions,
  serverTitles,
  togetherRequests,
  user,
  userPreferences,
  userTitles,
  watchEvents,
} from "../db/schema/app.ts";
import { episodes } from "../db/schema/catalog.ts";
import { decrypt, encrypt } from "../secret-key.ts";
import { getSetting, publicUrl, setSetting } from "../settings.ts";
import type { Tracking } from "../tracking/tracking.ts";
import type { ChannelKind, Channels } from "./channels.ts";
import {
  arrivals,
  type Item,
  onServer,
  personNew,
  serverWeek,
  single,
  summary,
  testMessage,
  updateAvailable,
  yearReview,
} from "./text.ts";
import { generateVapidKeys, sendPush, type VapidKeys } from "./webpush.ts";

/** New episodes, new seasons and returns share one rule. */
const EPISODES = "episodes";
const PUSH = "push";
/** The newest release version admins were told about. */
const UPDATE_TOLD = "updateAnnounced";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Never look further back than this for aired episodes. */
const LOOKBACK_MS = 48 * HOUR;
/** Undelivered notifications older than this are not pushed when push is switched back on. */
const STALE_MS = DAY;
/** Read notifications are kept this long. */
const KEEP_READ_MS = 90 * DAY;
/** The most push devices one person can register. */
export const MAX_DEVICES = 10;
/** A device that failed this many times in a row is dropped. */
const MAX_FAILURES = 5;
const TEST_INTERVAL_MS = 60_000;

/** A refused notifications call; `status` and `code` become the API answer. */
export class NotificationError extends Error {
  readonly code: string;
  readonly status: 409 | 422 | 429;
  constructor(status: 409 | 422 | 429, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** When a person wants to be told: at once, or at a set time of day. */
export interface Rule {
  timing: Timing;
  localTime: string | null;
}
const DEFAULT_RULE: Rule = { timing: "instant", localTime: null };

interface StoredVapid {
  publicKey: string;
  /** The private scalar, sealed with secret.key (engineering §1.1), like every credential. */
  privateKeySealed: string;
}

/** What notifications need: the databases, tracking, the secret key and the channels. */
export interface NotificationsOptions {
  dbs: Databases;
  config: Config;
  tracking: Tracking;
  languages: () => string[];
  secretKey: Buffer;
  now?: () => number;
  fetch?: typeof fetch;
  log?: (line: string) => void;
  /** ntfy, e-mail and webhooks (phase 6), next to web push. */
  channels?: Channels | undefined;
}

const yieldToRequests = () => new Promise<void>((r) => setImmediate(r));

/** What a notification carries: an episode, or a friend event (phase 6). */
interface Payload {
  titleKey?: string;
  episodeId?: number;
  season?: number;
  number?: number;
  fromUser?: string;
  requestIds?: string[];
  listId?: string;
  personId?: number;
  personName?: string;
  /** A year in review (`2026`). */
  period?: string;
  /** A moderator's action on my comment, and why (ADR 0022). */
  action?: string;
  reason?: string;
  /** For a ban: how many days, or null without end. */
  days?: number | null;
  /** A release of the app, for `update_available`. */
  version?: string;
  /** Several titles on my server in one notice: how many, and the first of them. */
  films?: number;
  series?: number;
  titleKeys?: string[];
}

/**
 * Notifications (ADR 0018): aired episodes of the series I follow become rows in my list; push
 * delivers a copy at the time my rule says. One job runs both steps.
 */
export function createNotifications(o: NotificationsOptions) {
  const app = o.dbs.appDb;
  const cat = o.dbs.catalogDb;
  const now = o.now ?? Date.now;
  const names = createNames(cat, o.languages);
  const log = o.log ?? (() => {});
  const lastTest = new Map<string, number>();

  /** The instance's VAPID keys: made once, the private part sealed, kept in app.db for backups. */
  function vapid(): VapidKeys {
    const stored = getSetting<StoredVapid>(app, "vapid");
    if (stored?.publicKey && stored.privateKeySealed) {
      try {
        return {
          publicKey: stored.publicKey,
          privateKey: decrypt(o.secretKey, stored.privateKeySealed),
        };
      } catch {
        log(
          "The push keys could not be read with this secret.key; new ones are made and devices subscribe again.",
        );
      }
    }
    const keys = generateVapidKeys();
    setSetting(
      app,
      "vapid",
      {
        publicKey: keys.publicKey,
        privateKeySealed: encrypt(o.secretKey, keys.privateKey),
      } satisfies StoredVapid,
      now(),
    );
    // Replacing keys that could not be read: the subscriptions belonged to them, and browsers
    // subscribe again when they see the new key.
    if (stored) app.delete(pushSubscriptions).run();
    return keys;
  }

  /** A contact for the push services: the https address, else an admin's e-mail, else a placeholder. */
  function subject(): string {
    const url = publicUrl(app, o.config).value;
    if (url?.startsWith("https://")) return url;
    const admin = app
      .select({ email: user.email })
      .from(user)
      .where(and(eq(user.role, "admin"), isNotNull(user.email)))
      .orderBy(asc(user.createdAt))
      .get();
    return admin?.email ? `mailto:${admin.email}` : "mailto:push@localhost";
  }

  function rule(userId: string): Rule {
    const r = app
      .select()
      .from(notificationRules)
      .where(
        and(
          eq(notificationRules.userId, userId),
          eq(notificationRules.kind, EPISODES),
          eq(notificationRules.channel, PUSH),
        ),
      )
      .get();
    return r ? { timing: r.timing, localTime: r.localTime } : DEFAULT_RULE;
  }

  function setRule(userId: string, r: Rule) {
    const t = now();
    app
      .insert(notificationRules)
      .values({ userId, kind: EPISODES, channel: PUSH, ...r, updatedAt: t })
      .onConflictDoUpdate({
        target: [notificationRules.userId, notificationRules.kind, notificationRules.channel],
        set: { ...r, updatedAt: t },
      })
      .run();
    // Recent ones that still wait follow the new rule; older ones are not pushed any more.
    const tz = o.tracking.prefs(userId).timezone;
    const waiting = app
      .select({ id: notifications.id, createdAt: notifications.createdAt })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.deliveredAt)))
      .all();
    for (const n of waiting) {
      const stale = t - n.createdAt > STALE_MS;
      const at = stale ? null : nextDelivery(r, Math.max(n.createdAt, t), tz);
      app
        .update(notifications)
        .set(at === null ? { deliverAt: null, deliveredAt: t } : { deliverAt: at })
        .where(eq(notifications.id, n.id))
        .run();
    }
    return rule(userId);
  }

  const devices = (userId: string) =>
    app
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .orderBy(asc(pushSubscriptions.createdAt))
      .all();

  /**
   * A browser that wants push. The same browser (same keys) may move to whoever signs in on it;
   * someone who only knows the endpoint may not take it over.
   */
  function subscribe(
    userId: string,
    s: { endpoint: string; p256dh: string; auth: string; label?: string | undefined },
  ) {
    const t = now();
    const existing = app
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, s.endpoint))
      .get();
    if (
      existing &&
      existing.userId !== userId &&
      (existing.p256dh !== s.p256dh || existing.auth !== s.auth)
    ) {
      throw new NotificationError(
        409,
        "push_endpoint_taken",
        "That device belongs to someone else",
      );
    }
    if (existing) {
      app
        .update(pushSubscriptions)
        .set({ userId, p256dh: s.p256dh, auth: s.auth, label: s.label ?? null, failures: 0 })
        .where(eq(pushSubscriptions.id, existing.id))
        .run();
    } else {
      app
        .insert(pushSubscriptions)
        .values({ id: randomUUID(), userId, ...s, label: s.label ?? null, createdAt: t })
        .run();
    }
    // At most ten devices: the oldest make room.
    const mine = devices(userId);
    const extra = mine.slice(0, Math.max(0, mine.length - MAX_DEVICES)).map((d) => d.id);
    if (extra.length)
      app.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, extra)).run();
  }

  function unsubscribe(userId: string, endpoint: string) {
    app
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
      .run();
  }

  /** Sends one message to every device of a person at once; dead devices are removed. */
  async function pushTo(
    userId: string,
    message: { title: string; body: string; url: string },
    tag: string,
  ) {
    const keys = vapid();
    const from = subject();
    const results = await Promise.all(
      devices(userId).map(async (d) => ({
        d,
        r: await sendPush({
          subscription: d,
          payload: { ...message, tag },
          vapid: keys,
          subject: from,
          now: now(),
          timeoutMs: 5000,
          onFailure: (why) => log(`A push to a device failed: ${why}`),
          ...(o.fetch ? { fetch: o.fetch } : {}),
        }),
      })),
    );
    let sent = 0;
    for (const { d, r } of results) {
      if (r === "sent") {
        sent += 1;
        app
          .update(pushSubscriptions)
          .set({ lastSuccessAt: now(), failures: 0 })
          .where(eq(pushSubscriptions.id, d.id))
          .run();
      } else if (r === "gone" || d.failures + 1 >= MAX_FAILURES) {
        app.delete(pushSubscriptions).where(eq(pushSubscriptions.id, d.id)).run();
      } else {
        app
          .update(pushSubscriptions)
          .set({ failures: d.failures + 1 })
          .where(eq(pushSubscriptions.id, d.id))
          .run();
      }
    }
    return sent;
  }

  /** Web push to every device, and the same message to every other channel I set. */
  async function sendTo(
    userId: string,
    message: { title: string; body: string; url: string },
    tag: string,
  ) {
    const pushed = await pushTo(userId, message, tag);
    const other = (await o.channels?.sendAll(userId, message)) ?? 0;
    return pushed + other;
  }

  const followed = (status: string | null) => status === "watching" || status === "up_to_date";

  /**
   * Turns aired episodes of followed series into notifications. Each person has a fixed starting
   * line (nothing before it is announced) and every run looks back up to 48 hours, so an episode
   * whose date or time reaches the catalog late is still announced; the unique key keeps it once.
   */
  async function detect(): Promise<number> {
    const t = now();
    let created = 0;
    // Episodes per series, loaded once per run however many people follow it.
    const perTitle = new Map<string, (typeof episodes.$inferSelect)[]>();
    const lo = new Date(t - LOOKBACK_MS - 2 * DAY).toISOString().slice(0, 10);
    const hi = new Date(t + 2 * DAY).toISOString().slice(0, 10);
    const near = (key: string) => {
      let list = perTitle.get(key);
      if (!list) {
        const recent = cat
          .select({ id: episodes.id })
          .from(episodes)
          .where(
            and(
              eq(episodes.titleKey, key),
              or(
                and(isNotNull(episodes.airstamp), sql`${episodes.airstamp} > ${t - LOOKBACK_MS}`),
                and(isNotNull(episodes.airDate), sql`${episodes.airDate} between ${lo} and ${hi}`),
              ),
            ),
          )
          .limit(1)
          .all();
        // Only series with something recent need their whole list (for new season or return).
        list = recent.length
          ? cat.select().from(episodes).where(eq(episodes.titleKey, key)).all()
          : [];
        perTitle.set(key, list);
      }
      return list;
    };

    const users = app
      .selectDistinct({ userId: userTitles.userId })
      .from(userTitles)
      .where(
        and(
          eq(userTitles.kind, "tv"),
          inArray(userTitles.status, ["watching", "up_to_date"]),
          isNull(userTitles.deletedAt),
        ),
      )
      .all()
      .map((r) => r.userId);

    for (const userId of users) {
      const p = o.tracking.prefs(userId);
      if (p.notifySince === null) {
        app
          .insert(userPreferences)
          .values({ userId, notifySince: t, updatedAt: t, seq: 0 })
          .onConflictDoUpdate({ target: userPreferences.userId, set: { notifySince: t } })
          .run();
        continue;
      }
      const from = Math.max(p.notifySince, t - LOOKBACK_MS);
      const r = rule(userId);
      const pushing =
        r.timing !== "off" && (devices(userId).length > 0 || (o.channels?.any(userId) ?? false));
      for (const row of o.tracking.libraryRows(userId)) {
        if (row.kind !== "tv" || !followed(row.status)) continue;
        const all = near(row.titleKey);
        if (!all.length) continue;
        const key = row.titleKey as TitleKey;
        const due = dueAnnouncements({
          episodes: all,
          watched: o.tracking.watchedEpisodes(userId, key),
          includeSpecials: row.includeSpecials,
          from,
          to: t,
          timeZone: p.timezone,
        });
        for (const { episode: e, kind } of due) {
          const res = app
            .insert(notifications)
            .values({
              id: randomUUID(),
              userId,
              kind,
              dedupeKey: `episode:${e.id}`,
              payload: { titleKey: key, episodeId: e.id, season: e.season, number: e.number },
              createdAt: t,
              deliverAt: pushing ? nextDelivery(r, t, p.timezone) : null,
              deliveredAt: pushing ? null : t,
            })
            .onConflictDoNothing()
            .run();
          created += Number(res.changes ?? 0);
        }
      }
      await yieldToRequests();
    }
    return created;
  }

  function itemOf(n: typeof notifications.$inferSelect): Item & { episodeId: number } {
    const p = n.payload as { titleKey: string; episodeId: number; season: number; number: number };
    return {
      kind: n.kind,
      titleKey: p.titleKey,
      episodeId: p.episodeId,
      title: names.titleNames([p.titleKey]).get(p.titleKey)?.title ?? p.titleKey,
      season: p.season,
      number: p.number,
      episodeName: names.episodeName(p.episodeId) ?? null,
    };
  }

  /**
   * Sends what is due: one message each, or one summary. Items watched or no longer followed in
   * the meantime are left out. Whatever happens for one person, their items are marked sent, so
   * nothing is pushed twice and the others still get theirs.
   */
  async function deliver(): Promise<number> {
    const t = now();
    const due = app
      .select()
      .from(notifications)
      .where(and(isNull(notifications.deliveredAt), lte(notifications.deliverAt, t)))
      .orderBy(asc(notifications.createdAt))
      .all();
    const byUser = new Map<string, (typeof due)[number][]>();
    for (const n of due) byUser.set(n.userId, [...(byUser.get(n.userId) ?? []), n]);
    let sent = 0;
    for (const [userId, list] of byUser) {
      try {
        const following = new Map(
          o.tracking.libraryRows(userId).map((r) => [r.titleKey, r.status]),
        );
        const items = list
          .map(itemOf)
          .filter(
            (i) =>
              followed(following.get(i.titleKey) ?? null) &&
              !o.tracking.watchedEpisodes(userId, i.titleKey as TitleKey).has(i.episodeId),
          );
        if (!items.length) continue;
        if (asSummary(items.length, rule(userId).timing)) {
          sent += await sendTo(userId, summary(items), "digest");
        } else {
          const shield = o.tracking.prefs(userId).spoilerShield;
          for (const item of items) {
            sent += await sendTo(userId, single(item, shield), `episode:${item.episodeId}`);
          }
        }
      } catch (e) {
        log(`Push delivery failed: ${(e as Error).message}`);
      } finally {
        app
          .update(notifications)
          .set({ deliveredAt: t })
          .where(
            inArray(
              notifications.id,
              list.map((n) => n.id),
            ),
          )
          .run();
      }
    }
    return sent;
  }

  /**
   * Something that is news at once (not an episode with a delivery time): one row in my list, and
   * a message right away unless I switched messages off. Once per `dedupe`.
   */
  async function announce(
    userId: string,
    kind: string,
    payload: Payload,
    dedupe: string,
    message: (title: string) => { title: string; body: string; url: string },
    /** It has a switch of its own, so the one for episodes does not silence it. */
    ownSwitch = false,
  ) {
    const t = now();
    const res = app
      .insert(notifications)
      .values({
        id: randomUUID(),
        userId,
        kind,
        dedupeKey: dedupe,
        payload: payload as Record<string, unknown>,
        createdAt: t,
        deliverAt: null,
        deliveredAt: t,
      })
      .onConflictDoNothing()
      .run();
    if (!res.changes || (!ownSwitch && rule(userId).timing === "off")) return;
    const key = payload.titleKey ?? "";
    const title = names.titleNames([key]).get(key)?.title ?? key;
    try {
      await sendTo(userId, message(title), dedupe);
    } catch (e) {
      log(`Push delivery failed: ${(e as Error).message}`);
    }
  }

  const nameOf = (keys: string[]) => {
    const info = names.titleNames(keys);
    return keys.map((k) => info.get(k)?.title ?? k);
  };
  const kinds = (keys: string[]) => {
    const series = keys.filter((k) => k.startsWith("tv:")).length;
    return { films: keys.length - series, series };
  };

  /** When the person last heard that a title is on their server; 0 when they did not. */
  const toldAt = (userId: string, titleKey: string) =>
    app
      .select({ at: serverTitles.toldAt })
      .from(serverTitles)
      .where(and(eq(serverTitles.userId, userId), eq(serverTitles.titleKey, titleKey)))
      .get()?.at ?? 0;

  /** Written after the notice: a failure in between repeats the notice's key, not the notice. */
  function setTold(userId: string, titleKeys: string[]) {
    const t = now();
    for (const titleKey of titleKeys) {
      app
        .insert(serverTitles)
        .values({ userId, titleKey, arrivedAt: t, toldAt: t })
        .onConflictDoUpdate({
          target: [serverTitles.userId, serverTitles.titleKey],
          set: { toldAt: t },
        })
        .run();
    }
  }

  /** Titles from my watchlist arrived on my server: one notice, however many. */
  async function announceArrivals(userId: string, titleKeys: string[]) {
    const all = titleKeys.filter((k) => !toldAt(userId, k)).sort();
    const [first] = all;
    if (!first) return;
    if (all.length === 1) {
      await announce(
        userId,
        "on_server",
        { titleKey: first, reason: "watchlist" },
        `on_server:${first}`,
        (title) => onServer(title, first),
        true,
      );
      setTold(userId, all);
      return;
    }
    const shown = all.slice(0, 2);
    await announce(
      userId,
      "on_server_many",
      { titleKey: first, titleKeys: shown, ...kinds(all) },
      `on_server_many:${all.join(",")}`,
      () => arrivals(nameOf(shown), all.length),
      true,
    );
    setTold(userId, all);
  }

  /** What is new on my server this week, the best rated first; once per Friday. */
  async function announceServerWeek(userId: string, date: string, titleKeys: string[]) {
    const first = titleKeys[0];
    if (!first) return;
    const n = kinds(titleKeys);
    await announce(
      userId,
      "server_week",
      { titleKey: first, titleKeys: [first], ...n },
      `server_week:${date}`,
      (title) => serverWeek(n.films, n.series, title),
      true,
    );
  }

  /**
   * What I requested through Seerr is on the server. Not when I heard about the title after I asked,
   * because it was on my watchlist too; a season asked for later is news again.
   */
  async function announceOnServer(userId: string, titleKey: string, requestedAt = 0) {
    const before = toldAt(userId, titleKey);
    if (before && before >= requestedAt) return;
    await announce(
      userId,
      "on_server",
      { titleKey },
      `on_server:${titleKey}${requestedAt ? `:${requestedAt}` : ""}`,
      (title) => onServer(title, titleKey),
    );
    setTold(userId, [titleKey]);
  }

  /** A new film or series with someone I follow. */
  async function announcePerson(
    userId: string,
    p: { personId: number; personName: string; titleKey: string; title: string; soon: boolean },
  ) {
    await announce(
      userId,
      "person_new",
      { titleKey: p.titleKey, personId: p.personId, personName: p.personName },
      `person_new:${p.personId}:${p.titleKey}`,
      (title) =>
        personNew(p.personName, title === p.titleKey ? p.title : title, p.titleKey, p.soon),
    );
  }

  /**
   * December: everyone who watched something this year hears, once, that their
   * year in review is ready. The month and year are their own, in their time zone.
   */
  async function announceYearReviews(): Promise<number> {
    const users = app
      .selectDistinct({ userId: watchEvents.userId })
      .from(watchEvents)
      .where(and(isNull(watchEvents.deletedAt), isNotNull(watchEvents.watchedAt)))
      .all();
    let sent = 0;
    for (const { userId } of users) {
      const today = o.tracking.today(userId);
      if (today.slice(5, 7) !== "12") continue;
      const year = today.slice(0, 4);
      const from = Date.UTC(Number(year), 0, 1) - DAY;
      const any = app
        .select({ id: watchEvents.id })
        .from(watchEvents)
        .where(
          and(
            eq(watchEvents.userId, userId),
            isNull(watchEvents.deletedAt),
            sql`${watchEvents.watchedAt} >= ${from}`,
          ),
        )
        .limit(1)
        .get();
      if (!any) continue;
      await announce(userId, "year_review", { period: year }, `year_review:${year}`, () =>
        yearReview(year),
      );
      sent++;
    }
    return sent;
  }

  /**
   * A newer release is out (the opt-in update check, self-hosted): every admin hears once per
   * version. The newest version told is kept in the instance settings, so a restart, a pruned
   * notification or an admin added later does not bring it back; only a higher version does.
   */
  async function announceUpdate(version: string): Promise<number> {
    const told = getSetting<string>(app, UPDATE_TOLD);
    if (told && !isUpdate(told, version)) return 0;
    setSetting(app, UPDATE_TOLD, version, now());
    const admins = app
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.role, "admin"), eq(user.banned, false)))
      .all();
    for (const { id } of admins) {
      await announce(id, "update_available", { version }, `update:${version}`, () =>
        updateAvailable(version),
      );
    }
    return admins.length;
  }

  /** Read notifications go after 90 days. */
  function prune() {
    // Watched is read, so these are tidied up in time too.
    app
      .update(notifications)
      .set({ readAt: now() })
      .where(and(isNull(notifications.readAt), episodeSeen))
      .run();
    app
      .delete(notifications)
      .where(
        and(isNotNull(notifications.readAt), lt(notifications.createdAt, now() - KEEP_READ_MS)),
      )
      .run();
  }

  /** The job (every ten minutes): find what aired, send what is due, tidy up. */
  async function run() {
    const created = await detect();
    const sent = await deliver();
    prune();
    return { created, sent };
  }

  async function sendTest(userId: string) {
    const t = now();
    const last = lastTest.get(userId);
    if (last !== undefined && t - last < TEST_INTERVAL_MS) {
      throw new NotificationError(429, "too_many_tests", "One test message a minute");
    }
    lastTest.set(userId, t);
    const sent = await pushTo(userId, testMessage(), "test");
    // Nothing arrived: the advice is to switch push off and on and try again, so allow that.
    if (sent === 0) lastTest.delete(userId);
    return sent;
  }

  /** A test message through one other channel, with the same one-a-minute limit. */
  async function testChannel(userId: string, kind: ChannelKind) {
    const t = now();
    const key = `${userId}:${kind}`;
    const last = lastTest.get(key);
    if (last !== undefined && t - last < TEST_INTERVAL_MS) {
      throw new NotificationError(429, "too_many_tests", "One test message a minute");
    }
    lastTest.set(key, t);
    return (await o.channels?.sendAll(userId, testMessage(), kind)) ?? 0;
  }

  /** My list, newest first, a page at a time (cursor: the last item's time and ID). */
  /**
   * The episode a notification is about has been watched since, wherever that was marked. Such a
   * notification is done: it shows as watched and no longer counts as unread. The outer columns are
   * written out, since the query builder would leave their table off inside the subquery.
   */
  const episodeSeen = sql<number>`EXISTS (SELECT 1 FROM watch_events w WHERE w.user_id = "notifications"."user_id" AND w.title_key = json_extract("notifications"."payload", '$.titleKey') AND w.episode_id = json_extract("notifications"."payload", '$.episodeId') AND w.deleted_at IS NULL)`;

  function list(
    userId: string,
    page: { limit: number; before?: { at: number; id: string } | undefined },
  ) {
    const rows = app
      .select({ ...getTableColumns(notifications), watched: episodeSeen.mapWith(Boolean) })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          page.before
            ? or(
                lt(notifications.createdAt, page.before.at),
                and(
                  eq(notifications.createdAt, page.before.at),
                  lt(notifications.id, page.before.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(page.limit + 1)
      .all();
    const more = rows.length > page.limit;
    const shown = rows.slice(0, page.limit);
    const unread =
      app
        .select({ n: sql<number>`count(*)`.mapWith(Number) })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            isNull(notifications.readAt),
            sql`NOT ${episodeSeen}`,
            // What the list leaves out (from someone no longer here) is not counted either.
            sql`(json_extract(${notifications.payload}, '$.fromUser') IS NULL OR EXISTS (SELECT 1 FROM ${user} WHERE ${user.id} = json_extract(${notifications.payload}, '$.fromUser') AND coalesce(${user.banned}, 0) = 0))`,
          ),
        )
        .get()?.n ?? 0;
    const payloads = shown.map((r) => r.payload as Payload);
    const info = names.titleNames(
      payloads.flatMap((p) => [...(p.titleKey ? [p.titleKey] : []), ...(p.titleKeys ?? [])]),
    );
    const actorIds = [...new Set(payloads.flatMap((p) => (p.fromUser ? [p.fromUser] : [])))];
    const actors = new Map(
      actorIds.length
        ? app
            .select({
              id: user.id,
              name: user.name,
              username: user.username,
              image: user.image,
              banned: user.banned,
            })
            .from(user)
            .where(inArray(user.id, actorIds))
            .all()
            .filter((u) => !u.banned)
            .map((u) => [u.id, { id: u.id, name: u.name, username: u.username, image: u.image }])
        : [],
    );
    const requestIds = payloads.flatMap((p) => p.requestIds ?? []);
    const answers = new Map(
      requestIds.length
        ? app
            .select({ id: togetherRequests.id, status: togetherRequests.status })
            .from(togetherRequests)
            .where(inArray(togetherRequests.id, requestIds))
            .all()
            .map((r) => [r.id, r.status])
        : [],
    );
    const listIds = payloads.flatMap((p) => (p.listId ? [p.listId] : []));
    // Only lists still shared with me: a list taken back says nothing any more.
    const listNames = new Map(
      listIds.length
        ? app
            .select({ id: lists.id, name: lists.name })
            .from(lists)
            .innerJoin(
              listMembers,
              and(eq(listMembers.listId, lists.id), eq(listMembers.userId, userId)),
            )
            .where(inArray(lists.id, listIds))
            .all()
            .map((l) => [l.id, l.name])
        : [],
    );
    const last = shown.at(-1);
    return {
      unread,
      next: more && last ? { at: last.createdAt, id: last.id } : null,
      items: shown.flatMap((r, i) => {
        const p = payloads[i] as Payload;
        const actor = p.fromUser ? (actors.get(p.fromUser) ?? null) : null;
        // A friend event from someone who is no longer here says nothing any more.
        if (p.fromUser && !actor) return [];
        if (p.listId && !listNames.has(p.listId)) return [];
        const together = p.requestIds
          ? {
              ids: p.requestIds,
              count: p.requestIds.length,
              status: p.requestIds.some((id) => answers.get(id) === "pending")
                ? ("pending" as const)
                : p.requestIds.some((id) => answers.get(id) === "approved")
                  ? ("approved" as const)
                  : ("declined" as const),
            }
          : null;
        return [
          {
            id: r.id,
            kind: r.kind,
            titleKey: p.titleKey ?? null,
            title: p.titleKey ? (info.get(p.titleKey)?.title ?? p.titleKey) : null,
            posterPath: p.titleKey ? (info.get(p.titleKey)?.posterPath ?? null) : null,
            episodeId: p.episodeId ?? null,
            season: p.season ?? null,
            number: p.number ?? null,
            actor,
            together,
            list: p.listId ? { id: p.listId, name: listNames.get(p.listId) ?? "" } : null,
            person: p.personId !== undefined ? { id: p.personId, name: p.personName ?? "" } : null,
            period: p.period ?? null,
            update: p.version ? { version: p.version } : null,
            server: p.titleKeys
              ? {
                  films: p.films ?? 0,
                  series: p.series ?? 0,
                  titles: p.titleKeys.map((k) => info.get(k)?.title ?? k),
                }
              : null,
            fromWatchlist: r.kind === "on_server" && p.reason === "watchlist",
            moderation: p.action
              ? { action: p.action, reason: p.reason ?? "other", days: p.days ?? null }
              : null,
            watched: r.watched,
            createdAt: r.createdAt,
            readAt: r.readAt ?? (r.watched ? r.createdAt : null),
          },
        ];
      }),
    };
  }

  function markRead(
    userId: string,
    which: { ids?: string[] | undefined; all?: boolean | undefined },
  ) {
    const t = now();
    const mine = and(eq(notifications.userId, userId), isNull(notifications.readAt));
    if (which.all) {
      app.update(notifications).set({ readAt: t }).where(mine).run();
    } else if (which.ids?.length) {
      app
        .update(notifications)
        .set({ readAt: t })
        .where(and(mine, inArray(notifications.id, which.ids)))
        .run();
    }
  }

  return {
    vapidPublicKey: () => vapid().publicKey,
    rule,
    setRule,
    devices,
    subscribe,
    unsubscribe,
    sendTest,
    testChannel,
    detect,
    deliver,
    announceOnServer,
    announceArrivals,
    announceServerWeek,
    announcePerson,
    announceYearReviews,
    announceUpdate,
    run,
    list,
    markRead,
  };
}

export type Notifications = ReturnType<typeof createNotifications>;
