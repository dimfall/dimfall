import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  EVENT_MAX_AGE_MS,
  eventAge,
  isEcho,
  isSlip,
  type MediaItem,
  type MediaSeries,
  olderThan,
  PAIRING_CODE_MS,
  PLAYING_MAX_MS,
  PLAYING_SILENCE_MS,
  sessionCounts,
  sessionPart,
} from "@dimfall/core";
import { and, asc, eq, isNotNull, isNull, lt, ne } from "drizzle-orm";
import { z } from "zod";
import { createAttempts } from "../auth/attempts.ts";
import { generateSetupCode, hashSetupCode, verifySetupCode } from "../auth/setup-code.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import {
  instanceSettings,
  jellyfinEvents,
  jellyfinPlugins,
  mediaItemState,
  mediaLinks,
  mediaServers,
} from "../db/schema/app.ts";
import { checkUrl, OutgoingBlocked, outgoing } from "../http/outgoing.ts";
import { decrypt, encrypt } from "../secret-key.ts";
import type { Tracking } from "../tracking/tracking.ts";
import { jellyfinId, liftUnfinished, markedMeanwhile } from "./jellyfin-sessions.ts";
import { MediaFail, type MediaServers } from "./mediaservers.ts";

/**
 * The Jellyfin plugin's side of Dimfall (ADR 0024): pairing by a code, a key per server, and the
 * sessions and marks it reports. Self-hosted only. The rules are in `packages/core`.
 */

/** The oldest plugin version that still works with this server. */
export const MIN_PLUGIN_VERSION = "0.1.0";
const CODE_SETTING = "jellyfin.pairingCode";
const KEY_PREFIX = "dfp_";
/** Calls per key and minute: far above a plugin emptying a full queue. */
const CALLS_PER_MINUTE = 120;
/** Events per server and day: two full queues, far more than anyone watches or marks. */
const EVENTS_PER_DAY = 20_000;
const CLOCK_WARN_MS = 5 * 60_000;
/** A clock that is off by more than this is not corrected for. */
const MAX_SKEW_MS = 24 * 60 * 60_000;

/** A refused plugin call; `code` is the problem code of the answer. */
export class PluginFail extends Error {
  readonly status: 401 | 403 | 422 | 426 | 429;
  readonly code: string;
  readonly retryAfter: number | undefined;
  constructor(status: PluginFail["status"], code: string, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const jellyfinRef = z
  .string()
  .trim()
  .regex(/^[\w-]{1,64}$/);
const time = z.iso.datetime({ offset: true }).transform((v) => Date.parse(v));
const shortText = z.string().max(500);
const providerIds = z
  .object({
    tmdb: z.coerce.string().max(20).nullish(),
    imdb: z.coerce.string().max(20).nullish(),
    tvdb: z.coerce.string().max(20).nullish(),
  })
  .nullish();
const eventItem = z.object({
  kind: z.enum(["movie", "episode"]),
  name: shortText,
  seriesName: shortText.nullish(),
  season: z.number().int().min(0).max(100_000).nullish(),
  episode: z.number().int().min(0).max(100_000).nullish(),
  year: z.number().int().min(0).max(3000).nullish(),
  providerIds,
  seriesProviderIds: providerIds,
});
type EventItem = z.infer<typeof eventItem>;
const eventBase = {
  id: z.uuidv7(),
  userId: jellyfinRef,
  itemId: jellyfinRef,
  at: time,
  item: eventItem,
};
const seconds = z.number().min(0).max(1_000_000);
const event = z.discriminatedUnion("type", [
  z
    .object({
      ...eventBase,
      type: z.literal("session"),
      sessionId: z.string().max(200),
      startedAt: time,
      endedAt: time,
      positionSeconds: seconds.nullable(),
      playedSeconds: seconds,
      runtimeSeconds: seconds.nullable(),
      playedPercentage: z.number().min(0).max(100),
    })
    .refine((e) => e.endedAt >= e.startedAt && e.endedAt - e.startedAt <= PLAYING_MAX_MS),
  z.object({ ...eventBase, type: z.literal("marked") }),
  z.object({ ...eventBase, type: z.literal("unmarked") }),
]);

export const pairBody = z.object({
  code: z.string().min(1).max(64),
  server: z.object({
    id: jellyfinRef,
    name: z.string().max(200),
    version: z.string().max(100),
    url: z.string().max(500),
  }),
  apiKey: z.string().min(8).max(200),
  pluginVersion: z.string().min(1).max(50),
});

export const statusBody = z.object({
  sentAt: time,
  serverVersion: z.string().max(100),
  pluginVersion: z.string().min(1).max(50),
  waiting: z.number().int().min(0).max(1_000_000),
  playing: z
    .array(
      z.object({
        sessionId: z.string().max(200),
        userId: jellyfinRef,
        itemId: jellyfinRef,
        startedAt: time,
      }),
    )
    .max(200),
});

const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

const systemInfo = z.object({
  Id: z.string().min(1),
  ServerName: z.string().nullish(),
  Version: z.string().nullish(),
});

export function createJellyfinPlugin(o: {
  dbs: Databases;
  config: Config;
  secretKey: Buffer;
  now: () => number;
  tracking: Tracking;
  media: MediaServers;
  send?: typeof outgoing;
  log?: (line: string) => void;
  /** Events wait to be handled; the caller queues one job per server. */
  onWork?: (serverId: string) => void;
}) {
  const app = o.dbs.appDb;
  const send = o.send ?? outgoing;
  const log = o.log ?? (() => {});
  const policy = { publicInstance: false, allowLoopback: o.config.ALLOW_LOOPBACK_URLS };
  const calls = createAttempts({ max: CALLS_PER_MINUTE, windowMs: 60_000, now: o.now });
  const taken = createAttempts({ max: EVENTS_PER_DAY, windowMs: 24 * 60 * 60_000, now: o.now });
  // Wrong codes count per address and in total, as for the setup code.
  const WRONG_MS = 5 * 60_000;
  const byClient = createAttempts({ max: 10, windowMs: WRONG_MS, now: o.now });
  const anywhere = createAttempts({ max: 50, windowMs: WRONG_MS, now: o.now });

  // ---- the pairing code ----

  /**
   * A code for a given server also lets that server come back at another address, when the old
   * one no longer answers.
   */
  function newCode(serverId?: string) {
    const code = generateSetupCode();
    const expiresAt = o.now() + PAIRING_CODE_MS;
    const value = { hash: hashSetupCode(code), expiresAt, ...(serverId ? { serverId } : {}) };
    app
      .insert(instanceSettings)
      .values({ key: CODE_SETTING, value, updatedAt: o.now() })
      .onConflictDoUpdate({ target: instanceSettings.key, set: { value, updatedAt: o.now() } })
      .run();
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** Takes back the open code, so it no longer connects anything. */
  function cancelCode() {
    app.delete(instanceSettings).where(eq(instanceSettings.key, CODE_SETTING)).run();
  }

  /** What a right code allows, or null. */
  function checkCode(code: string) {
    const stored = app
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.key, CODE_SETTING))
      .get()?.value as { hash: string; expiresAt: number; serverId?: string } | undefined;
    if (!stored || o.now() > stored.expiresAt || !verifySetupCode(code, stored.hash)) return null;
    return { serverId: stored.serverId ?? null };
  }

  const wrongCode = () =>
    new PluginFail(403, "pairing_code_invalid", "The pairing code is not right");

  // ---- pairing ----

  /** Asks a Jellyfin who it is. The full info needs a right key; the public one needs none. */
  async function askServer(url: string, apiKey: string | null) {
    let r: { status: number; text: string; truncated?: boolean };
    try {
      r = await send(
        `${url}${apiKey === null ? "/System/Info/Public" : "/System/Info"}`,
        {
          method: "GET",
          headers: {
            accept: "application/json",
            ...(apiKey === null
              ? {}
              : { authorization: `MediaBrowser Client="Dimfall", Token="${apiKey}"` }),
          },
          timeoutMs: 10_000,
          // The full answer lists every plugin with its changelogs.
          maxBytes: 16 * 1024 * 1024,
        },
        policy,
      );
    } catch (e) {
      if (e instanceof OutgoingBlocked) {
        throw new PluginFail(422, "server_url_blocked", "That address cannot be reached from here");
      }
      throw new PluginFail(422, "server_unreachable", "The server could not be reached");
    }
    if (r.status === 401 || r.status === 403) {
      throw new PluginFail(422, "server_key_refused", "The server refused the API key");
    }
    try {
      if (r.status >= 400 || r.truncated) throw new Error("No answer");
      const info = systemInfo.parse(JSON.parse(r.text));
      return { id: jellyfinId(info.Id), name: info.ServerName, version: info.Version };
    } catch {
      throw new PluginFail(422, "server_unreachable", "No Jellyfin answered at that address");
    }
  }

  const keyOf = (s: typeof mediaServers.$inferSelect) =>
    (JSON.parse(decrypt(o.secretKey, s.sealed)) as { apiKey: string }).apiKey;

  /** The connected server with this ID; those connected by hand are asked for theirs first. */
  async function connected(id: string, url: string, meant: string | null) {
    const all = app.select().from(mediaServers).where(eq(mediaServers.kind, "jellyfin")).all();
    const known = all.find((s) => s.machineId === id);
    if (known) return known;
    const own = all.find((s) => s.id === meant && s.machineId === null);
    if (own) return own;
    for (const s of all.filter((x) => x.machineId === null)) {
      const theirs = await askServer(s.url, null).catch(() => null);
      if (theirs) {
        app
          .update(mediaServers)
          .set({ machineId: theirs.id })
          .where(eq(mediaServers.id, s.id))
          .run();
      }
      if (theirs ? theirs.id === id : s.url === url) return s;
    }
    return undefined;
  }

  async function pair(body: z.infer<typeof pairBody>, client: string) {
    if (byClient.locked(client) || anywhere.locked("")) {
      throw new PluginFail(429, "rate_limited", "Too many wrong codes", WRONG_MS / 1000);
    }
    const allowed = checkCode(body.code);
    if (!allowed) {
      byClient.fail(client);
      anywhere.fail("");
      throw wrongCode();
    }
    byClient.clear(client);
    let url: string;
    try {
      const parsed = checkUrl(body.server.url);
      if (parsed.search || parsed.hash) throw new Error("More than an address");
      url = body.server.url.replace(/\/+$/, "");
    } catch {
      throw new PluginFail(422, "server_url_blocked", "That address cannot be used");
    }
    const info = await askServer(url, body.apiKey);
    if (info.id !== jellyfinId(body.server.id)) {
      throw new PluginFail(422, "server_mismatch", "Another server answered at that address");
    }
    const existing = await connected(info.id, url, allowed.serverId);
    let keep = false;
    if (existing) {
      // Anyone can read a server's ID, so a new address proves nothing by itself: the address
      // Dimfall knows has to accept the new key too, unless the code was made for this server.
      if (existing.url !== url && allowed.serverId !== existing.id) {
        const same = await askServer(existing.url, body.apiKey).then(
          (there) => there.id === info.id,
          () => false,
        );
        if (!same) {
          throw new PluginFail(422, "server_moved", "This server is known at another address");
        }
      }
      // The stored key only ever goes to the address it was stored for: at a new one, the plugin's
      // own key takes its place.
      if (existing.url === url) {
        try {
          keep = (await askServer(existing.url, keyOf(existing))).id === info.id;
        } catch {
          keep = false;
        }
      }
    }

    // Checked and used up in one go: the code may have been used while we were asking.
    if (!checkCode(body.code)) throw wrongCode();
    app.delete(instanceSettings).where(eq(instanceSettings.key, CODE_SETTING)).run();

    const key = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
    const serverId = existing?.id ?? randomUUID();
    const server = {
      url,
      machineId: info.id,
      name: info.name || body.server.name || "Jellyfin",
      version: info.version ?? body.server.version,
      lastOkAt: o.now(),
      lastError: null,
      ...(keep ? {} : { sealed: encrypt(o.secretKey, JSON.stringify({ apiKey: body.apiKey })) }),
    };
    const plugin = {
      keyHash: hashKey(key),
      pluginVersion: body.pluginVersion,
      serverVersion: body.server.version,
      pairedAt: o.now(),
      statusAt: null,
      lastEventAt: null,
      waiting: 0,
      playing: [],
      clockSkewMs: null,
    };
    app.transaction((tx) => {
      if (existing) {
        tx.update(mediaServers).set(server).where(eq(mediaServers.id, serverId)).run();
      } else {
        tx.insert(mediaServers)
          .values({
            ...server,
            id: serverId,
            kind: "jellyfin",
            sealed: encrypt(o.secretKey, JSON.stringify({ apiKey: body.apiKey })),
            createdAt: o.now(),
          })
          .run();
      }
      tx.insert(jellyfinPlugins)
        .values({ serverId, ...plugin })
        .onConflictDoUpdate({ target: jellyfinPlugins.serverId, set: plugin })
        .run();
    });
    return { key, keepApiKey: !keep };
  }

  // ---- calls with the key ----

  const row = (serverId: string) =>
    app.select().from(jellyfinPlugins).where(eq(jellyfinPlugins.serverId, serverId)).get();

  /** The server a plugin key belongs to; anything else is no key. */
  function serverOfKey(header: string | undefined) {
    const key = /^Bearer (dfp_[A-Za-z0-9_-]{43})$/.exec(header ?? "")?.[1];
    const found = key
      ? app
          .select({ serverId: jellyfinPlugins.serverId })
          .from(jellyfinPlugins)
          .where(eq(jellyfinPlugins.keyHash, hashKey(key)))
          .get()
      : undefined;
    if (!found) throw new PluginFail(401, "plugin_key_invalid", "This plugin is not connected");
    return found.serverId;
  }

  /** `serverOfKey`, counting the call against the key's limit. */
  function admit(header: string | undefined) {
    const serverId = serverOfKey(header);
    if (calls.locked(serverId)) throw new PluginFail(429, "rate_limited", "Too many calls", 60);
    calls.fail(serverId);
  }

  const linksOf = (serverId: string) =>
    app.select().from(mediaLinks).where(eq(mediaLinks.serverId, serverId)).all();

  function status(serverId: string, body: z.infer<typeof statusBody>) {
    const users = linksOf(serverId).map((l) => jellyfinId(l.remoteUserId));
    app
      .update(jellyfinPlugins)
      .set({
        statusAt: o.now(),
        serverVersion: body.serverVersion,
        pluginVersion: body.pluginVersion,
        waiting: body.waiting,
        playing: body.playing
          .map((p) => ({
            userId: jellyfinId(p.userId),
            itemId: jellyfinId(p.itemId),
            startedAt: p.startedAt,
          }))
          .filter((p) => users.includes(p.userId)),
        clockSkewMs: body.sentAt - o.now(),
      })
      .where(eq(jellyfinPlugins.serverId, serverId))
      .run();
    return {
      users,
      minPluginVersion: MIN_PLUGIN_VERSION,
      serverTime: new Date(o.now()).toISOString(),
    };
  }

  type Result = { id: string; status: "accepted" | "refused"; code?: string };

  /** Stores what is accepted before answering; a job handles it right after. */
  function events(serverId: string, list: unknown[]) {
    if (olderThan(row(serverId)?.pluginVersion ?? "0", MIN_PLUGIN_VERSION)) {
      throw new PluginFail(426, "plugin_too_old", "This plugin is too old; update it");
    }
    if (taken.locked(serverId)) {
      throw new PluginFail(429, "rate_limited", "Too many events today", 60 * 60);
    }
    for (const _ of list) taken.fail(serverId);
    const users = new Map(linksOf(serverId).map((l) => [jellyfinId(l.remoteUserId), l.userId]));
    // A clock that is off is corrected where an event's time is compared with ours.
    const skew = row(serverId)?.clockSkewMs ?? 0;
    const ahead = Math.abs(skew) <= MAX_SKEW_MS ? skew : 0;
    let wake = false;
    let work = false;

    function take(raw: unknown): Result {
      const loose = z
        .object({ id: z.string().max(100), item: z.object({ kind: z.string() }).partial() })
        .partial()
        .safeParse(raw).data;
      const id = loose?.id ?? "";
      const refused = (code: string): Result => ({ id, status: "refused", code });
      const kind = loose?.item?.kind;
      if (kind !== undefined && kind !== "movie" && kind !== "episode") {
        return refused("unsupported_item");
      }
      const parsed = event.safeParse(raw);
      if (!parsed.success) return refused("invalid");
      const e = parsed.data;
      const known = app
        .select({ id: jellyfinEvents.id })
        .from(jellyfinEvents)
        .where(and(eq(jellyfinEvents.serverId, serverId), eq(jellyfinEvents.id, e.id)))
        .get();
      if (known) return { id, status: "accepted" };
      const userId = users.get(jellyfinId(e.userId));
      if (!userId) return refused("not_linked");
      const at = e.type === "session" ? e.endedAt : e.at;
      const age = eventAge(at - ahead, o.now());
      if (age) return refused(age);

      const itemId = jellyfinId(e.itemId);
      const echo =
        e.type !== "session" && takeEcho(serverId, userId, itemId, e.type === "marked", at - ahead);
      const counted = e.type === "session" && sessionCounts(e);
      const lifted =
        e.type === "session"
          ? !counted &&
            markedMeanwhile(app, serverId, userId, itemId, { startedAt: e.startedAt, endedAt: at })
          : e.type === "marked" && !echo && liftUnfinished(app, serverId, userId, itemId);
      app
        .insert(jellyfinEvents)
        .values({
          serverId,
          userId,
          id: e.id,
          type: e.type,
          itemId,
          at,
          item: e.item,
          lifted,
          handledAt: echo ? o.now() : null,
          ...(e.type === "session" ? { startedAt: e.startedAt, counted } : {}),
        })
        .run();
      if (e.type === "marked" || lifted) wake ||= !echo;
      else work ||= !echo;
      return { id, status: "accepted" };
    }

    const results = list.map(take);
    if (results.some((r) => r.status === "accepted")) {
      app
        .update(jellyfinPlugins)
        .set({ lastEventAt: o.now() })
        .where(eq(jellyfinPlugins.serverId, serverId))
        .run();
    }
    // A mark is not recorded from the event: the poll knows how to treat it.
    if (wake) o.media.wake(serverId);
    if (work) o.onWork?.(serverId);
    return { results };
  }

  /** True, once, when a mark is what write back itself just wrote. */
  function takeEcho(serverId: string, userId: string, itemId: string, played: boolean, at: number) {
    const where = and(
      eq(mediaItemState.serverId, serverId),
      eq(mediaItemState.userId, userId),
      eq(mediaItemState.itemId, itemId),
    );
    const s = app.select().from(mediaItemState).where(where).get();
    const written =
      s?.writtenAt != null ? { at: s.writtenAt, played: s.writtenPlayed === true } : null;
    if (!isEcho(played, at, written)) return false;
    app.update(mediaItemState).set({ writtenAt: null, writtenPlayed: null }).where(where).run();
    return true;
  }

  // ---- handling ----

  /** What the event said the item is, for one that is gone from the server. */
  function itemFromEvent(itemId: string, x: EventItem) {
    const clean = (ids: EventItem["providerIds"]) =>
      Object.fromEntries(Object.entries(ids ?? {}).flatMap(([k, v]) => (v ? [[k, v]] : [])));
    const seriesId = x.kind === "episode" && x.seriesName ? `name:${x.seriesName}` : null;
    const item: MediaItem = {
      id: itemId,
      type: x.kind === "movie" ? "Movie" : "Episode",
      name: x.name,
      year: x.year ?? null,
      providerIds: clean(x.providerIds),
      seriesId,
      seriesName: x.seriesName ?? null,
      season: x.season ?? null,
      number: x.episode ?? null,
      playCount: 1,
      lastPlayedAt: null,
      played: true,
    };
    const series = new Map<string, MediaSeries>();
    if (seriesId) {
      series.set(seriesId, {
        id: seriesId,
        name: x.seriesName as string,
        year: null,
        providerIds: clean(x.seriesProviderIds),
      });
    }
    return { item, series };
  }

  type Stored = typeof jellyfinEvents.$inferSelect;

  /** Whether a failure is about the whole server (gone, or the key refused), not about one event. */
  const isAway = (err: unknown) =>
    err instanceof MediaFail &&
    (err.code === "unreachable" ||
      (err.code === "rejected" && [401, 403, 502, 503, 504].includes(err.status ?? 0)));

  const done = (e: Stored) =>
    app
      .update(jellyfinEvents)
      .set({ handledAt: o.now() })
      .where(and(eq(jellyfinEvents.serverId, e.serverId), eq(jellyfinEvents.id, e.id)))
      .run();

  /** The item as the server has it; null when it answers that this item or person is not there. */
  async function lookUp(e: Stored) {
    try {
      return await o.media.readItem(e.serverId, e.userId, e.itemId);
    } catch (err) {
      if (err instanceof MediaFail && [400, 404, 410].includes(err.status ?? 0)) return null;
      throw err;
    }
  }

  async function record(e: Stored) {
    const found = await lookUp(e);
    const { item, series } = found ?? itemFromEvent(e.itemId, e.item as EventItem);
    const part = sessionPart(item, series, {
      source: "jellyfin",
      serverId: e.serverId,
      userId: e.userId,
      eventId: e.id,
      startedAt: e.startedAt as number,
    });
    await o.media.recordParts(e.serverId, e.userId, [part]);
  }

  /** A slip: a viewing that came from a mark goes when the item is unmarked within a day. */
  async function unmark(e: Stored) {
    const marks = app
      .select()
      .from(jellyfinEvents)
      .where(
        and(
          eq(jellyfinEvents.serverId, e.serverId),
          eq(jellyfinEvents.userId, e.userId),
          eq(jellyfinEvents.itemId, e.itemId),
          eq(jellyfinEvents.type, "marked"),
        ),
      )
      .all()
      .filter((m) => isSlip(m.at, e.at) && (m.viewings?.length || m.handledAt === null));
    if (!marks.length) return;
    const found = await lookUp(e);
    if (!found || found.item.played) return;
    const ids = marks.flatMap((m) => m.viewings ?? []);
    if (ids.length) o.tracking.deleteEvents(e.userId, ids);
    for (const m of marks) {
      app
        .update(jellyfinEvents)
        .set({ handledAt: o.now(), viewings: null })
        .where(and(eq(jellyfinEvents.serverId, m.serverId), eq(jellyfinEvents.id, m.id)))
        .run();
    }
    // Marked again later, the poll has to see it as new.
    app
      .delete(mediaItemState)
      .where(
        and(
          eq(mediaItemState.serverId, e.serverId),
          eq(mediaItemState.userId, e.userId),
          eq(mediaItemState.itemId, e.itemId),
        ),
      )
      .run();
  }

  /** Marks are kept only as long as an event may still arrive twice; sessions stay. */
  function prune() {
    app
      .delete(jellyfinEvents)
      .where(
        and(
          ne(jellyfinEvents.type, "session"),
          isNotNull(jellyfinEvents.handledAt),
          lt(jellyfinEvents.at, o.now() - EVENT_MAX_AGE_MS - MAX_SKEW_MS),
        ),
      )
      .run();
  }

  /**
   * Handles the stored events, oldest first. Returns why some have to be tried again soon (someone's
   * history is being read), or null. What failed waits for the next poll and does not hold up the
   * events after it; only a server that is away is asked once, not once per event. Events of someone
   * whose first import has not finished wait for the poll too, because that import may keep failing.
   * Marks are not handled here: the poll does that.
   */
  async function handle(onlyServer?: string) {
    const open = app
      .select()
      .from(jellyfinEvents)
      .where(
        and(
          isNull(jellyfinEvents.handledAt),
          ne(jellyfinEvents.type, "marked"),
          ...(onlyServer ? [eq(jellyfinEvents.serverId, onlyServer)] : []),
        ),
      )
      .orderBy(asc(jellyfinEvents.at), asc(jellyfinEvents.id))
      .all();
    if (!onlyServer) prune();
    let waiting: string | null = null;
    const away = new Set<string>();
    for (const e of open) {
      if (away.has(e.serverId)) continue;
      const link = linksOf(e.serverId).find((l) => l.userId === e.userId);
      if (!link?.importedAt) continue;
      try {
        if (e.type === "session" && !e.counted) {
          done(e);
          continue;
        }
        const ran = await o.media.exclusive(e.serverId, e.userId, async () => {
          await (e.type === "session" ? record(e) : unmark(e));
          done(e);
        });
        if (!ran) waiting = "This person's history is being read";
      } catch (err) {
        if (isAway(err)) away.add(e.serverId);
        log(`Handling a plugin event failed: ${(err as Error).message}`);
      }
    }
    return waiting;
  }

  // ---- the admin ----

  function overview() {
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    return app
      .select()
      .from(jellyfinPlugins)
      .all()
      .map((p) => {
        const unhandled = app
          .select({ id: jellyfinEvents.id })
          .from(jellyfinEvents)
          .where(
            and(
              eq(jellyfinEvents.serverId, p.serverId),
              isNull(jellyfinEvents.handledAt),
              ne(jellyfinEvents.type, "marked"),
            ),
          )
          .all().length;
        // Just paired, it has not had its first status yet.
        const fresh = o.now() - (p.statusAt ?? p.pairedAt) <= PLAYING_SILENCE_MS;
        const problem = olderThan(p.pluginVersion, MIN_PLUGIN_VERSION)
          ? ("outdated" as const)
          : !fresh
            ? ("silent" as const)
            : Math.abs(p.clockSkewMs ?? 0) > CLOCK_WARN_MS
              ? ("clock" as const)
              : null;
        return {
          serverId: p.serverId,
          pluginVersion: p.pluginVersion,
          serverVersion: p.serverVersion,
          pairedAt: new Date(p.pairedAt).toISOString(),
          statusAt: iso(p.statusAt),
          lastEventAt: iso(p.lastEventAt),
          /** Events the plugin still holds. */
          waiting: p.waiting,
          /** Events Dimfall holds and has not handled yet. */
          unhandled,
          playing: fresh ? p.playing.length : 0,
          clockSkewSeconds: p.clockSkewMs === null ? null : Math.round(p.clockSkewMs / 1000),
          problem,
        };
      });
  }

  function disconnect(serverId: string) {
    app.delete(jellyfinPlugins).where(eq(jellyfinPlugins.serverId, serverId)).run();
  }

  return {
    newCode,
    cancelCode,
    pair,
    serverOfKey,
    admit,
    status,
    events,
    handle,
    overview,
    disconnect,
  };
}

export type JellyfinPlugin = ReturnType<typeof createJellyfinPlugin>;
