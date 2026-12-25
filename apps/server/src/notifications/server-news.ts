// What is new on people's own media servers: a notice for a title from the watchlist, and for who
// wants it one overview a week. Built on the index of the servers (integrations/media-index.ts).
import { eq } from "drizzle-orm";
import type { Databases } from "../db/open.ts";
import { mediaIndexAccess, notificationRules, serverTitles } from "../db/schema/app.ts";
import type { Notifications } from "./notifications.ts";

const DAY = 86_400_000;
const FRIDAY = 5;
/** From five in the afternoon, when an evening is being planned. */
const WEEKLY_HOUR = 17;
const CHANNEL = "push";
const WATCHLIST = "server_watchlist";
const WEEKLY = "server_weekly";

export interface ServerNewsSettings {
  /** A title from my watchlist arrived on my server. On unless switched off. */
  watchlist: boolean;
  /** Friday's overview of what is new there. Off unless switched on. */
  weekly: boolean;
}

/** The weekday (0 is Sunday), the hour and the date where the person is. */
function localTime(t: number, timeZone: string | null) {
  const at = (tz: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(t);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = at(timeZone ?? "UTC");
  } catch {
    parts = at("UTC");
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return { date, hour: Number(get("hour")), weekday: new Date(`${date}T12:00:00Z`).getUTCDay() };
}

/** The Friday whose overview is due: that evening, or on Saturday when the app was away. */
function dueFriday(local: ReturnType<typeof localTime>): string | null {
  if (local.weekday === FRIDAY) return local.hour >= WEEKLY_HOUR ? local.date : null;
  if (local.weekday !== FRIDAY + 1) return null;
  return new Date(Date.parse(`${local.date}T12:00:00Z`) - DAY).toISOString().slice(0, 10);
}

export function createServerNews(o: {
  dbs: Databases;
  now: () => number;
  timeZone: (userId: string) => string | null;
  notifications: Pick<Notifications, "announceArrivals" | "announceServerWeek">;
}) {
  const app = o.dbs.appDb;

  function settings(userId: string): ServerNewsSettings {
    const rows = app
      .select({ kind: notificationRules.kind, timing: notificationRules.timing })
      .from(notificationRules)
      .where(eq(notificationRules.userId, userId))
      .all();
    const of = (kind: string) => rows.find((r) => r.kind === kind)?.timing;
    return { watchlist: of(WATCHLIST) !== "off", weekly: of(WEEKLY) === "instant" };
  }

  function setSettings(userId: string, s: ServerNewsSettings) {
    for (const [kind, on] of [
      [WATCHLIST, s.watchlist],
      [WEEKLY, s.weekly],
    ] as const) {
      const set = {
        timing: on ? ("instant" as const) : ("off" as const),
        localTime: null,
        updatedAt: o.now(),
      };
      app
        .insert(notificationRules)
        .values({ userId, kind, channel: CHANNEL, ...set })
        .onConflictDoUpdate({
          target: [notificationRules.userId, notificationRules.kind, notificationRules.channel],
          set,
        })
        .run();
    }
    return settings(userId);
  }

  /** Prepared at its first use, when the tables are there, and kept. */
  const prepared = (sql: string) => {
    let made: ReturnType<typeof o.dbs.app.prepare> | undefined;
    return () => {
      made ??= o.dbs.app.prepare(sql);
      return made;
    };
  };

  /**
   * The titles a person has on their servers that are not written down yet. `old`: it was there at
   * the first look, so it is no news.
   */
  const unseen = prepared(
    `SELECT i.title_key AS key, sum(a.arrived_at IS NULL) AS old
     FROM media_index_access a
     JOIN media_index_items i ON i.server_id = a.server_id AND i.item_id = a.item_id
     WHERE a.user_id = ? AND i.title_key IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM server_titles t
         WHERE t.user_id = a.user_id AND t.title_key = i.title_key)
     GROUP BY i.title_key`,
  );

  /**
   * Writes them down. News is dated now, not when its file came: a title that was only recognised
   * later still belongs to this week.
   */
  function writeDown(userId: string, found: { key: string; old: number }[]) {
    const t = o.now();
    app.transaction((tx) => {
      for (const f of found) {
        tx.insert(serverTitles)
          .values({ userId, titleKey: f.key, arrivedAt: f.old > 0 ? null : t })
          .onConflictDoNothing()
          .run();
      }
    });
  }

  const wanted = prepared(
    "SELECT title_key AS key FROM user_titles WHERE user_id = ? AND status = 'want' AND deleted_at IS NULL",
  );

  const lastWeekly = prepared(
    "SELECT max(created_at) AS at FROM notifications WHERE user_id = ? AND kind = 'server_week'",
  );

  /**
   * What arrived since the last overview and is still there, the best rated first. Without a recent
   * one it is the last eight days, so nothing falls between two Fridays.
   */
  function week(userId: string): string[] {
    const last = (lastWeekly().get(userId) as { at: number | null } | undefined)?.at ?? 0;
    return (
      o.dbs.app
        .prepare(
          `SELECT s.title_key AS key FROM server_titles s
           LEFT JOIN catalog.titles t ON t.key = s.title_key
           WHERE s.user_id = ? AND s.arrived_at > ?
             AND EXISTS (SELECT 1 FROM media_index_access a
               JOIN media_index_items i ON i.server_id = a.server_id AND i.item_id = a.item_id
               WHERE a.user_id = s.user_id AND i.title_key = s.title_key)
           ORDER BY coalesce(t.vote_average, 0) DESC, s.title_key`,
        )
        .all(userId, Math.max(last, o.now() - 8 * DAY)) as unknown as { key: string }[]
    ).map((r) => r.key);
  }

  /** The job: tells each person once about what arrived since the last time. */
  async function run() {
    const people = app.selectDistinct({ id: mediaIndexAccess.userId }).from(mediaIndexAccess).all();
    for (const { id } of people) {
      const s = settings(id);
      const found = unseen().all(id) as unknown as { key: string; old: number }[];
      const fresh = new Set(found.filter((f) => f.old === 0).map((f) => f.key));
      if (s.watchlist && fresh.size) {
        const mine = (wanted().all(id) as unknown as { key: string }[])
          .map((r) => r.key)
          .filter((k) => fresh.has(k));
        if (mine.length) await o.notifications.announceArrivals(id, mine);
      }
      // After the notice: if that failed, the next run tries again.
      if (found.length) writeDown(id, found);
      if (!s.weekly) continue;
      const friday = dueFriday(localTime(o.now(), o.timeZone(id)));
      if (!friday) continue;
      const keys = week(id);
      if (keys.length) await o.notifications.announceServerWeek(id, friday, keys);
    }
  }

  return { settings, setSettings, run };
}

export type ServerNews = ReturnType<typeof createServerNews>;
