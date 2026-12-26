// Jellyfin, Emby and Plex: one large module, everything inside `createMediaServers`.
// Outside it: the answer schemas, request helpers and Plex account links. Inside it, in file order:
// requests and server and link management; reading history (played items, the Playback Reporting
// log, matching to titles); recording viewings and the unmatched queue; Tautulli and Jellystat
// settings and re-imports; the five-minute poll; Plex PIN and name sign-in; Now playing; the
// webhook; and write-back of marks to the server.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  applyMatches,
  bulkMarked,
  byName,
  cleanOpenUrl,
  coveredBy,
  datedParts,
  type EpisodeHint,
  episodeAnswerKey,
  episodeAsks,
  fillInIds,
  type ItemState,
  inRevival,
  inRevivalByName,
  jellystatRows,
  knownMatches,
  type MediaItem,
  type MediaPart,
  type MediaSeries,
  mediaPartOf,
  mediaParts,
  mergeSameTarget,
  openBase,
  openLink,
  overlapsSession,
  type PlaybackRow,
  PRODUCT_NAME,
  parseStamp,
  partOutcome,
  partsPending,
  playsOf,
  pluginId,
  reconcileDated,
  rematchEpisode,
  type Span,
  type StoredViewing,
  serverClock,
  sessionPart,
  sessionViewingIds,
  type TitleKey,
  tmdbHasSeason,
  viewingsToRemove,
  withoutSessionPlays,
} from "@dimfall/core";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Browse } from "../catalog/browse.ts";
import type { Catalog } from "../catalog/catalog.ts";
import { findImportEpisodes, tmdbEpisodes } from "../catalog/import-episodes.ts";
import { createNames } from "../catalog/names.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import {
  jellyfinEvents,
  mediaIndexAccess,
  mediaIndexItems,
  mediaItemState,
  mediaLinks,
  mediaMatches,
  mediaServers,
  mediaUnmatched,
  user,
  watchEvents,
} from "../db/schema/app.ts";
import { episodes } from "../db/schema/catalog.ts";
import { checkUrl, OutgoingBlocked, type OutgoingPolicy, outgoing } from "../http/outgoing.ts";
import { RescheduleJob } from "../jobs/queue.ts";
import { decrypt, encrypt } from "../secret-key.ts";
import type { Tracking } from "../tracking/tracking.ts";
import {
  coveredSessionViewings,
  jellyfinId,
  noteMark,
  noteWritten,
  openMarks,
  playingItems,
  sessionSpans,
} from "./jellyfin-sessions.ts";
import { type JellystatRequest, jellystatCheck, jellystatHistory } from "./jellystat.ts";
import { createMediaIndex, type LibrarySource, type ListedEntry } from "./media-index.ts";
import {
  type PlexPlay,
  type PlexRequest,
  plexAccount,
  plexEpisodes,
  plexFind,
  plexHistory,
  plexIdentity,
  plexLibrary,
  plexNow,
  plexPinStart,
  plexPinToken,
  plexPlayed,
  plexPlayItems,
  plexScrobble,
  plexServerAccounts,
  plexServerToken,
  plexState,
  type ServerEpisode,
  type ServerState,
} from "./plex.ts";
import {
  envelope,
  type TautulliRequest,
  tautulliHistory,
  tautulliServer,
  tautulliUsers,
} from "./tautulli.ts";

/** The media server products we connect to. */
export type MediaKind = "jellyfin" | "emby" | "plex";

/**
 * A refused or failed media server call; `code` becomes the problem code of the API answer.
 */
export class MediaFail extends Error {
  readonly code:
    | "not_found"
    | "unreachable"
    | "rejected"
    | "invalid"
    | "taken"
    | "wrong_credentials"
    | "too_many_attempts"
    | "busy"
    | "own_sign_in_needed";
  /** The media server's HTTP status, when it answered with an error. */
  readonly status: number | undefined;
  /** For `too_many_attempts`: seconds until another try is allowed. */
  readonly retryAfter: number | undefined;
  constructor(
    code: MediaFail["code"],
    message: string,
    extra: { status?: number; retryAfter?: number } = {},
  ) {
    super(message);
    this.code = code;
    this.status = extra.status;
    this.retryAfter = extra.retryAfter;
  }
}

const PAGE = 500;
/** 200,000 items: far beyond a home library, and a stop for a server that ignores paging. */
const MAX_PAGES = 400;
const SERIES_PAGE = 100;
const RESOLVE_BATCH = 40;
const WRITE_BATCH = 500;
/** How long a write back waits when its server is importing or busy with the person. */
const WRITE_BACK_RETRY_MS = 30_000;
/** A list of a few hundred items with their user data; well above what a page needs. */
const LIST_MAX_BYTES = 16 * 1024 * 1024;
/** Users come with their whole policy and configuration: a few kB each. */
const USERS_MAX_BYTES = 2 * 1024 * 1024;
/**
 * The poll looks back this much before its cursor. The cursor is our clock and the filter the
 * server's, so this covers a server whose clock is behind; `known` keeps it from counting twice.
 */
const OVERLAP_MS = 60 * 60_000;
/**
 * Jellyfin up to 10.11 dates a viewing by when it started, and shows it only once it is nearly over.
 * So the poll looks back over a day: a long film, or one paused for the night, started before the
 * last look. What it already knew is remembered per item and does not count again.
 */
const START_DATED_OVERLAP_MS = 24 * 60 * 60_000;
/** The Playback Reporting plugin's own ID (Plugin.cs in jellyfin-plugin-playbackreporting). */
export const PLAYBACK_PLUGIN_ID = "5c53438191a343cb907a35aa02eb9d2c";
/** Rows per question to the plugin; it may answer fewer, so the end is an empty answer. */
const PLAYBACK_PAGE = 2000;
/** 200,000 sessions for one person: far beyond a home server, and a stop for a plugin that never ends. */
const PLAYBACK_MAX_PAGES = 100;
const PLAYBACK_MAX_BYTES = 8 * 1024 * 1024;

const text = z
  .string()
  .nullish()
  .transform((v) => v ?? "");
const systemInfo = z.object({
  Id: z.string().nullish(),
  ServerName: text,
  Version: z.string().nullish(),
});
const remoteUsers = z.array(z.object({ Id: z.string(), Name: text }));
/** What `POST /Users/AuthenticateByName` answers (Jellyfin 12.4 OpenAPI, Emby UserService). */
const signedIn = z.object({ User: z.object({ Id: z.string().min(1), Name: text }) });
/** The session token of that answer, read on its own so it is closed even if the rest is odd. */
const sessionToken = z.object({
  AccessToken: z
    .string()
    .regex(/^[A-Za-z0-9._~-]{1,256}$/)
    .nullish()
    .catch(null),
});
/** Sign-ins per person and server before they have to wait, as for account actions. */
const SIGN_IN_TRIES = 5;
/**
 * Wrong passwords per username on a server, whoever types them: below the few failed sign-ins
 * after which Jellyfin or Emby may disable that user, so nobody here can lock someone else out.
 */
const SIGN_IN_NAME_TRIES = 2;
const SIGN_IN_WINDOW_MS = 15 * 60_000;
const item = z.object({
  Id: z.string(),
  Name: text,
  Type: text,
  ProductionYear: z.number().nullish(),
  ProviderIds: z.record(z.string(), z.string().nullable()).nullish(),
  SeriesId: z.string().nullish(),
  SeriesName: z.string().nullish(),
  ParentIndexNumber: z.number().nullish(),
  IndexNumber: z.number().nullish(),
  /** The last episode of a multi-episode file. */
  IndexNumberEnd: z.number().nullish(),
  PremiereDate: z.string().nullish(),
  /** When it was added to the server. */
  DateCreated: z.string().nullish(),
  /** Ticks of 100 ns. */
  RunTimeTicks: z.number().nullish(),
  UserData: z
    .object({
      PlayCount: z.number().nullish(),
      LastPlayedDate: z.string().nullish(),
      Played: z.boolean().nullish(),
      PlaybackPositionTicks: z.number().nullish(),
    })
    .nullish(),
});
/** A Jellyfin plugin list, to see whether Playback Reporting is installed. */
export const installedPlugins = z.array(
  z.object({ Id: z.string(), Status: z.union([z.string(), z.number()]).nullish() }),
);
/** The waits before asking the plugin again after a server error (milliseconds). */
const PLAYBACK_RETRY_MS = [500, 2000];

/**
 * Asks again after a server error: the plugin keeps its log in SQLite without WAL, and a query
 * while it saves a session fails with "database is locked" (a 500, seen on a real Jellyfin 10.11).
 */
async function busyRetry<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ask();
    } catch (e) {
      const wait = PLAYBACK_RETRY_MS[attempt];
      if (!(e instanceof MediaFail) || (e.status ?? 0) < 500 || wait === undefined) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/**
 * One page of a person's sessions in the plugin's log, after a row. The ID is plain letters and
 * digits (`pluginId`), the rest numbers we wrote: the plugin only takes SQL text, so this stays a
 * fixed read-only question.
 */
export function playbackQuery(user: string, after: number): string {
  return (
    "SELECT rowid AS RowId, DateCreated, ItemId, PlayDuration FROM PlaybackActivity " +
    `WHERE UserId = '${user}' AND ItemType IN ('Movie', 'Episode') AND rowid > ${after} ` +
    `ORDER BY rowid LIMIT ${PLAYBACK_PAGE}`
  );
}
/** The plugin's answer to a query: the column names (it spells the key `colums`) and text cells. */
export const playbackAnswer = z.object({
  colums: z.array(z.string()).default([]),
  // Text in the plugin's own code; numbers if it ever gives its integer columns as such.
  results: z.array(z.array(z.union([z.string(), z.number()]).nullable())).default([]),
  message: z.string().nullish(),
});
/** What Jellyfin and Emby answer to marking played or unplayed (`UserItemDataDto`). */
const userItemData = z.object({
  PlayCount: z.number().nullish(),
  LastPlayedDate: z.string().nullish(),
  Played: z.boolean().nullish(),
});
/** Emby's `DatePlayed`: `yyyyMMddHHmmss` in UTC. */
const embyDate = (ms: number) => new Date(ms).toISOString().replace(/[-:T]/g, "").slice(0, 14);
/**
 * Where an item is marked played (POST, with the date) or unplayed (DELETE): Jellyfin 10.9 and
 * later take the user as a parameter and an ISO date, Emby keeps the user in the path and its own
 * compact date (from their API documents, checked 2026-11-14).
 */
function playedPath(kind: MediaKind, remoteUserId: string, itemId: string, at: number | null) {
  const user = encodeURIComponent(remoteUserId);
  const item = encodeURIComponent(itemId);
  if (kind === "jellyfin") {
    const date = at === null ? "" : `&datePlayed=${encodeURIComponent(new Date(at).toISOString())}`;
    return `/UserPlayedItems/${item}?userId=${user}${date}`;
  }
  return `/Users/${user}/PlayedItems/${item}${at === null ? "" : `?DatePlayed=${embyDate(at)}`}`;
}
const sessions = z.array(
  z.object({
    UserId: z.string().nullish(),
    NowPlayingItem: item.nullish(),
    PlayState: z.object({ PositionTicks: z.number().nullish() }).nullish(),
  }),
);
/** Where playback stands, 0 to 1; null when the server does not say. */
const share = (at: number | null | undefined, length: number | null | undefined) =>
  at && length && length > 0 ? Math.min(1, Math.max(0, at / length)) : null;
/** Continue watching and Now playing are asked for when Up Next opens, kept this long. */
const NOW_TTL_MS = 60_000;
/** How long a re-import for everyone waits before asking again when the poll has a person. */
const BUSY_WAIT_MS = 15_000;
/** Each row stays short: a home screen, not a library. */
const NOW_MAX = 12;
const itemPage = z.object({
  Items: z.array(item).default([]),
  TotalRecordCount: z.number().nullish(),
});
type RawItem = z.infer<typeof item>;
/** What waits in the queue: the item's part, viewings and all. */
type Queued = { part: MediaPart };

const ids = (r: RawItem["ProviderIds"]) =>
  Object.fromEntries(Object.entries(r ?? {}).flatMap(([k, v]) => (v ? [[k, v]] : [])));

/** When the person last played the item, as the server says; NaN when it does not say. */
const playedAt = (r: RawItem | undefined) =>
  r?.UserData?.LastPlayedDate ? Date.parse(r.UserData.LastPlayedDate) : Number.NaN;

/** Maps a server's item to a film or episode; null for anything else. */
export function toMediaItem(r: RawItem): MediaItem | null {
  if (r.Type !== "Movie" && r.Type !== "Episode") return null;
  const last = r.UserData?.LastPlayedDate ? Date.parse(r.UserData.LastPlayedDate) : Number.NaN;
  return {
    id: r.Id,
    type: r.Type,
    name: r.Name,
    year: r.ProductionYear ?? null,
    providerIds: ids(r.ProviderIds),
    seriesId: r.SeriesId ?? null,
    seriesName: r.SeriesName ?? null,
    season: r.ParentIndexNumber ?? null,
    number: r.IndexNumber ?? null,
    numberEnd: r.IndexNumberEnd ?? null,
    airDate: /^\d{4}-\d{2}-\d{2}/.exec(r.PremiereDate ?? "")?.[0] ?? null,
    // Marked played by hand, the server counts 0: it is one play.
    playCount: Math.max(r.UserData?.PlayCount ?? 0, r.UserData?.Played === true ? 1 : 0),
    lastPlayedAt: Number.isFinite(last) && last > 0 ? last : null,
    played: r.UserData?.Played === true,
    runtimeMs: r.RunTimeTicks ? Math.round(r.RunTimeTicks / 10_000) : null,
  };
}

/**
 * A Plex account the admin linked by its ID on the server (`account:<id>`, ADR 0008): a managed
 * Home user, or anyone without their own sign-in here. Read through the owner's token from the
 * server's own history; its ID there, or null for any other link.
 */
const ACCOUNT = "account:";
/** The Plex account ID of an `account:` link, or null for any other link. */
export const plexAccountOf = (remoteUserId: string) =>
  remoteUserId.startsWith(ACCOUNT) ? remoteUserId.slice(ACCOUNT.length) : null;
/** Whether write back (and On Deck) can work for a link: not for an account without its own token. */
export const ownAccess = (remoteUserId: string) => plexAccountOf(remoteUserId) === null;

/** What `/UserViews` (Emby: `/Users/{id}/Views`) lists: the libraries a person can open. */
const views = z.object({
  Items: z.array(z.object({ CollectionType: z.string().nullish() })),
});
/** A library that can hold films or series; a mixed one has no type. */
const holdsTitles = (type: string | null | undefined) =>
  !type || type === "movies" || type === "tvshows" || type === "mixed";
/** Pages of a short look: a day's additions are few. */
const ADDED_PAGE = 100;

/** A film, series or season of a Jellyfin or Emby list, as the index takes it. */
function listed(r: RawItem): ListedEntry[] {
  const at = r.DateCreated ? Date.parse(r.DateCreated) : Number.NaN;
  const addedAt = Number.isFinite(at) && at > 0 ? at : null;
  if (r.Type === "Season") {
    return r.SeriesId && r.IndexNumber != null
      ? [{ kind: "season", seriesId: r.SeriesId, season: r.IndexNumber, addedAt }]
      : [];
  }
  if (r.Type !== "Movie" && r.Type !== "Series") return [];
  return [
    {
      id: r.Id,
      kind: r.Type === "Movie" ? "movie" : "tv",
      name: r.Name,
      year: r.ProductionYear ?? null,
      providerIds: ids(r.ProviderIds),
      addedAt,
    },
  ];
}

const chunks = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, (i + 1) * size),
  );

/** What one import-again run collects, to reconcile the link afterwards. */
interface ImportTrace {
  /** IDs of the viewings the run produced (added, already there, or deleted by the person). */
  produced: Set<string>;
  /** Items the run put in the unmatched queue. */
  queued: Set<string>;
  /** Viewings the run could not record, for a reason other than the person's own delete. */
  refused: number;
  /** A dated history (Tautulli) was merged in. */
  dated: boolean;
  /** The films and episodes (`episode:<id>` or title key) the run matched and produced. */
  covered: Set<string>;
  /** TMDB or the server failed somewhere: the run is not the whole picture. */
  failed: boolean;
  /** Every viewing ID this link's own derivation gives for the items the server has. */
  derived: Set<string>;
  /** The films and episodes the run produced viewings with real times for. */
  datedItems: Set<string>;
}

const reimportReport = z.object({
  added: z.number(),
  removed: z.number(),
  unmatched: z.number(),
  /** Nothing was removed: TMDB or the server failed, or part of the history could not be recorded. */
  incomplete: z.boolean().default(false),
});

/**
 * Jellyfin, Emby and Plex (phase 5, ADR 0006, ADR 0007, ADR 0008), self-hosted only: the
 * admin connects a server and links each person to their user there, or people link themselves:
 * on Jellyfin and Emby by signing in there once, on Plex with Plex's PIN sign-in (the admin can
 * link someone to the owner, or to any account on the server by its ID). Their history comes in once (one dated
 * viewing per item, the rest of its play count undated; on Plex with Tautulli, its complete
 * dated history instead), and a poll every five minutes picks
 * up what was played since, asking only for user data saved after its cursor. Nothing has to be
 * set up in Jellyfin. Items that cannot be matched wait in a queue with their exact viewings.
 * Every call goes out under the outgoing policy (engineering §7.2); the key is sealed.
 */
/** How long opening an episode may wait for the server to find it. */
const OPEN_WAIT_MS = 3000;

export function createMediaServers(o: {
  dbs: Databases;
  config: Config;
  secretKey: Buffer;
  now: () => number;
  tracking: Tracking;
  catalog: Catalog;
  browse: Browse;
  send?: typeof outgoing;
  log?: (line: string) => void;
  /**
   * Queues write back of one film or episode for a person; `all` writes to every server they are
   * linked to, not only those they turned write back on for (an import they chose to send).
   */
  queueWriteBack?: (
    userId: string,
    titleKey: TitleKey,
    episodeId: number | null,
    o: { all: boolean },
  ) => void;
  /**
   * A webhook call with the right secret: the poll of that server is wanted soon. The caller puts
   * one keyed job in the queue, so a burst polls once, after a restart too (ADR 0003).
   */
  onNudge?: (serverId: string) => void;
  /** Someone was linked: the caller queues a first look at what they can see there. */
  onLinked?: (serverId: string, userId: string) => void;
}) {
  const app = o.dbs.appDb;
  const send = o.send ?? outgoing;
  const log = o.log ?? (() => {});
  const policy: OutgoingPolicy = {
    publicInstance: o.config.MODE === "public",
    allowLoopback: o.config.ALLOW_LOOPBACK_URLS,
  };
  /** Links being imported or polled now (`server:user`): one run at a time each. */
  const running = new Set<string>();
  /** Servers whose links are being imported again from Tautulli now. */
  const reimporting = new Set<string>();
  /** Links being read again now (`server:user`). */
  const reimportingLinks = new Set<string>();
  /** Continue watching and Now playing per person, for a minute; dropped when their links change. */
  const nowCache = new Map<string, { at: number; value: Promise<NowEntry[]> }>();

  const server = (id: string) =>
    app.select().from(mediaServers).where(eq(mediaServers.id, id)).get();
  const keyOf = (s: typeof mediaServers.$inferSelect) =>
    (JSON.parse(decrypt(o.secretKey, s.sealed)) as { apiKey: string }).apiKey;

  /** Jellyfin wants its own authorization header; Emby the older token header. */
  const auth = (kind: MediaKind, apiKey: string): Record<string, string> =>
    kind === "jellyfin"
      ? { authorization: `MediaBrowser Client="Dimfall", Token="${apiKey}"` }
      : { "x-emby-token": apiKey };

  async function call<T>(
    s: { kind: MediaKind; url: string; apiKey: string },
    path: string,
    schema: z.ZodType<T>,
    size: {
      list?: boolean;
      maxBytes?: number;
      method?: "GET" | "POST" | "DELETE";
      /** A JSON body: the request is then a POST unless `method` says otherwise. */
      body?: unknown;
    } = {},
  ): Promise<T> {
    let r: { status: number; text: string; truncated?: boolean };
    try {
      r = await send(
        `${s.url}${path}`,
        {
          method: size.method ?? (size.body === undefined ? "GET" : "POST"),
          headers: {
            accept: "application/json",
            ...(size.body === undefined ? {} : { "content-type": "application/json" }),
            ...auth(s.kind, s.apiKey),
          },
          ...(size.body === undefined ? {} : { body: JSON.stringify(size.body) }),
          timeoutMs: size.list ? 60_000 : 10_000,
          ...(size.list || size.maxBytes ? { maxBytes: size.maxBytes ?? LIST_MAX_BYTES } : {}),
        },
        policy,
      );
    } catch (e) {
      throw new MediaFail(
        "unreachable",
        e instanceof OutgoingBlocked
          ? "That address cannot be reached from this server"
          : "The server could not be reached",
      );
    }
    if (r.status === 401 || r.status === 403) {
      throw new MediaFail("rejected", "The API key was refused", { status: r.status });
    }
    if (r.status >= 400) {
      throw new MediaFail("rejected", `The server answered ${r.status}`, {
        status: r.status,
      });
    }
    // Cut off at the cap: what is there is not the whole answer, so it is not read at all.
    if (r.truncated) {
      throw new MediaFail("rejected", "The server's answer was larger than expected");
    }
    try {
      // A write may answer with an empty body; a read that does is not trusted.
      const write = size.method !== undefined && size.method !== "GET";
      return schema.parse(JSON.parse(write ? r.text || "{}" : r.text));
    } catch {
      throw new MediaFail("rejected", "The server gave something unexpected");
    }
  }

  /** Plex and plex.tv: any address, the token and this app's identity in Plex's headers. */
  const plexRequest: PlexRequest = async (url, r) => {
    let res: { status: number; text: string };
    try {
      res = await send(
        url,
        {
          method: r.method ?? "GET",
          headers: {
            accept: "application/json",
            "x-plex-product": PRODUCT_NAME,
            "x-plex-client-identifier": r.clientId,
            ...(r.token ? { "x-plex-token": r.token } : {}),
          },
          timeoutMs: r.list ? 60_000 : 10_000,
          ...(r.list || r.maxBytes ? { maxBytes: r.maxBytes ?? LIST_MAX_BYTES } : {}),
        },
        policy,
      );
    } catch (e) {
      throw new MediaFail(
        "unreachable",
        e instanceof OutgoingBlocked
          ? "That address cannot be reached from this server"
          : "The server could not be reached",
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new MediaFail("rejected", "The token was refused", { status: res.status });
    }
    if (res.status >= 400) {
      throw new MediaFail("rejected", `The server answered ${res.status}`, {
        status: res.status,
      });
    }
    try {
      const write = r.method !== undefined && r.method !== "GET";
      return r.schema.parse(JSON.parse(write ? res.text || "{}" : res.text));
    } catch {
      throw new MediaFail("rejected", "The server gave something unexpected");
    }
  };

  /** The Tautulli that watches a Plex server, or null. */
  const tautulliOf = (s: typeof mediaServers.$inferSelect) => {
    if (s.kind !== "plex" || !s.tautulliSealed) return null;
    try {
      return JSON.parse(decrypt(o.secretKey, s.tautulliSealed)) as { url: string; apiKey: string };
    } catch {
      return null;
    }
  };

  /**
   * Tautulli's API v2 (ADR 0008): the key in `X-Api-Key`, which Tautulli reads from v2.18 on; an
   * older one answers that the `apikey` parameter is missing, and is asked again with it. The
   * answer's envelope says whether the command worked.
   */
  const tautulliRequest =
    (c: { url: string; apiKey: string }): TautulliRequest =>
    async (params, schema, opts = {}) => {
      const ask = async (keyInAddress: boolean) => {
        const q = new URLSearchParams(params);
        if (keyInAddress) q.set("apikey", c.apiKey);
        try {
          return await send(
            `${c.url}/api/v2?${q}`,
            {
              method: "GET",
              headers: { accept: "application/json", "x-api-key": c.apiKey },
              timeoutMs: opts.list ? 60_000 : 10_000,
              ...(opts.list ? { maxBytes: LIST_MAX_BYTES } : {}),
            },
            policy,
          );
        } catch (e) {
          throw new MediaFail(
            "unreachable",
            e instanceof OutgoingBlocked
              ? "That address cannot be reached from this server"
              : "Tautulli could not be reached",
          );
        }
      };
      let r = await ask(false);
      if (r.status === 401 && /apikey is required/i.test(r.text)) r = await ask(true);
      if (r.status === 401 || r.status === 403) {
        throw new MediaFail("rejected", "Tautulli refused the API key");
      }
      if (r.status === 404) {
        throw new MediaFail("rejected", "Tautulli's API is off, or this is not Tautulli's address");
      }
      if (r.status >= 400) {
        throw new MediaFail("rejected", `Tautulli answered ${r.status}`, { status: r.status });
      }
      if (r.truncated) {
        throw new MediaFail("rejected", "Tautulli's answer was larger than expected");
      }
      let body: z.infer<typeof envelope>;
      try {
        body = envelope.parse(JSON.parse(r.text));
      } catch {
        throw new MediaFail("rejected", "Tautulli gave something unexpected");
      }
      if (body.response.result !== "success") {
        throw new MediaFail("rejected", "Tautulli could not answer that");
      }
      const data = schema.safeParse(body.response.data);
      if (!data.success) throw new MediaFail("rejected", "Tautulli gave something unexpected");
      return data.data;
    };

  /** The Jellystat that watches a Jellyfin server, or null. */
  const jellystatOf = (s: typeof mediaServers.$inferSelect) => {
    if (s.kind !== "jellyfin" || !s.jellystatSealed) return null;
    try {
      return JSON.parse(decrypt(o.secretKey, s.jellystatSealed)) as { url: string; apiKey: string };
    } catch {
      return null;
    }
  };

  /** Jellystat's API (ADR 0007): the key in `x-api-token`. */
  const jellystatRequest =
    (c: { url: string; apiKey: string }): JellystatRequest =>
    async (r, schema, opts = {}) => {
      let res: { status: number; text: string; truncated?: boolean };
      try {
        res = await send(
          `${c.url}${r.path}`,
          {
            method: r.method,
            headers: {
              accept: "application/json",
              "x-api-token": c.apiKey,
              ...(r.body === undefined ? {} : { "content-type": "application/json" }),
            },
            ...(r.body === undefined ? {} : { body: JSON.stringify(r.body) }),
            timeoutMs: opts.list ? 60_000 : 10_000,
            ...(opts.list ? { maxBytes: LIST_MAX_BYTES } : {}),
          },
          policy,
        );
      } catch (e) {
        throw new MediaFail(
          "unreachable",
          e instanceof OutgoingBlocked
            ? "That address cannot be reached from this server"
            : "Jellystat could not be reached",
        );
      }
      if (res.status === 401 || res.status === 403) {
        throw new MediaFail("rejected", "Jellystat refused the API key");
      }
      if (res.status === 404) {
        throw new MediaFail("rejected", "This is not Jellystat's address");
      }
      if (res.status >= 400) {
        throw new MediaFail("rejected", `Jellystat answered ${res.status}`, { status: res.status });
      }
      if (res.truncated) {
        throw new MediaFail("rejected", "Jellystat's answer was larger than expected");
      }
      try {
        return schema.parse(JSON.parse(res.text));
      } catch {
        throw new MediaFail("rejected", "Jellystat gave something unexpected");
      }
    };

  /** How this instance introduces itself to Plex for one server. */
  const clientId = (serverId: string) => `dimfall-${serverId}`;
  /**
   * For a person's sign-in, their own identity: plex.tv lets only the identity that made a PIN read
   * it, so nobody here can read someone else's.
   */
  const pinClientId = (serverId: string, userId: string) => `dimfall-${serverId}-${userId}`;
  /** Open sign-ins, one per person and server: the PIN is theirs alone, for a quarter of an hour. */
  const pins = new Map<string, { pinId: number; expiresAt: number }>();
  const PIN_TTL_MS = 15 * 60_000;

  const conn = (s: typeof mediaServers.$inferSelect) => ({
    kind: s.kind,
    url: s.url,
    apiKey: keyOf(s),
  });

  /** Items of a user: Jellyfin 10.9+ takes the user as a parameter, Emby in the path. */
  const itemsPath = (kind: MediaKind, remoteUserId: string, q: Record<string, string>) => {
    const query = new URLSearchParams(q);
    // Emby leaves the play date and count out of a list unless asked; Jellyfin may refuse these.
    if (kind === "emby" && q.enableUserData === "true") {
      query.set(
        "fields",
        [
          ...(q.fields ? q.fields.split(",") : []),
          "UserDataPlayCount",
          "UserDataLastPlayedDate",
        ].join(","),
      );
    }
    if (kind === "jellyfin") {
      query.set("userId", remoteUserId);
      return `/Items?${query}`;
    }
    return `/Users/${encodeURIComponent(remoteUserId)}/Items?${query}`;
  };

  /**
   * The list behind the index of what is on the server, always as the person: Jellyfin and Emby by
   * their user, Plex by their own token (the owner's for the owner). For a Plex account the admin
   * linked by its ID there is no token of theirs, and the owner's token cannot say what another
   * account may see, so it is not listed.
   */
  const library: LibrarySource = {
    supported: (kind, remoteUserId) => kind !== "plex" || ownAccess(remoteUserId),
    async list(s, l, since, onPage) {
      if (s.kind === "plex") {
        return plexLibrary(
          plexRequest,
          {
            url: s.url,
            token: l.sealed ? decrypt(o.secretKey, l.sealed) : keyOf(s),
            clientId: clientId(s.id),
            since: since === null ? null : Math.floor(since / 1000),
          },
          onPage,
        );
      }
      const c = conn(s);
      const limit = since === null ? PAGE : ADDED_PAGE;
      // Fewer different items than the total says (pages that moved) is not the whole list.
      const different = new Set<string>();
      const all = (total: number | null) => total === null || different.size >= total;
      for (let start = 0, pages = 0; pages < MAX_PAGES; pages++) {
        const page = await call(
          c,
          itemsPath(s.kind, l.remoteUserId, {
            recursive: "true",
            includeItemTypes: "Movie,Series,Season",
            excludeLocationTypes: "Virtual",
            fields: `ProviderIds,DateCreated${s.kind === "emby" ? ",ProductionYear" : ""}`,
            enableUserData: "false",
            enableImages: "false",
            sortBy: "DateCreated,SortName",
            sortOrder: "Descending",
            startIndex: String(start),
            limit: String(limit),
          }),
          itemPage,
          { list: true },
        );
        for (const r of page.Items) different.add(r.Id);
        const got = page.Items.flatMap(listed);
        const fresh =
          since === null ? got : got.filter((e) => e.addedAt !== null && e.addedAt >= since);
        if (!onPage(fresh)) break;
        start += page.Items.length;
        const total = page.TotalRecordCount ?? null;
        // Newest first: a short look stops at the first page that reaches what is known.
        if (since !== null && fresh.length < got.length) return { complete: true };
        if (total !== null ? start >= total : page.Items.length < limit) {
          return { complete: since !== null || all(total) };
        }
        if (page.Items.length === 0) break;
      }
      return { complete: false };
    },
    // Asked of the users list: an answer without the person in it, never a failed call.
    async gone(s, l) {
      if (s.kind === "plex") return false;
      const r = await call(conn(s), "/Users", remoteUsers, { maxBytes: USERS_MAX_BYTES }).catch(
        () => null,
      );
      const me = jellyfinId(l.remoteUserId);
      return r !== null && r.length > 0 && !r.some((u) => jellyfinId(u.Id) === me);
    },
    async noLibraries(s, l) {
      const user = encodeURIComponent(l.remoteUserId);
      const path = s.kind === "emby" ? `/Users/${user}/Views` : `/UserViews?userId=${user}`;
      const r = await call(conn(s), path, views, { list: true }).catch(() => null);
      return r !== null && !r.Items.some((v) => holdsTitles(v.CollectionType));
    },
  };
  const index = createMediaIndex({
    dbs: o.dbs,
    now: o.now,
    catalog: o.catalog,
    browse: o.browse,
    source: library,
    log,
  });

  /**
   * Where a failure belongs: a link with its own token (a Plex account) to that link, so a person
   * whose sharing stopped does not show the whole server as failing; anything else to the server.
   */
  function outcome(l: typeof mediaLinks.$inferSelect, error: string | null) {
    const own =
      l.sealed !== null && !(error && /could not be reached|cannot be reached/.test(error));
    if (own) {
      app
        .update(mediaLinks)
        .set({ lastError: error })
        .where(and(eq(mediaLinks.serverId, l.serverId), eq(mediaLinks.userId, l.userId)))
        .run();
      if (error) return;
    }
    health(l.serverId, error);
  }

  function health(id: string, error: string | null) {
    app
      .update(mediaServers)
      .set(error ? { lastError: error } : { lastOkAt: o.now(), lastError: null })
      .where(eq(mediaServers.id, id))
      .run();
  }

  function list() {
    const servers = app.select().from(mediaServers).all();
    const links = app
      .select({
        serverId: mediaLinks.serverId,
        userId: mediaLinks.userId,
        userName: user.name,
        remoteUserId: mediaLinks.remoteUserId,
        remoteName: mediaLinks.remoteName,
        importedAt: mediaLinks.importedAt,
        cursor: mediaLinks.cursor,
        lastError: mediaLinks.lastError,
        writeBack: mediaLinks.writeBack,
      })
      .from(mediaLinks)
      .innerJoin(user, eq(user.id, mediaLinks.userId))
      .all();
    const waiting = app
      .select({ serverId: mediaUnmatched.serverId })
      .from(mediaUnmatched)
      .where(isNull(mediaUnmatched.ignoredAt))
      .all();
    return servers.map((s) => ({
      id: s.id,
      kind: s.kind,
      url: s.url,
      name: s.name,
      version: s.version,
      lastOkAt: s.lastOkAt,
      lastError: s.lastError,
      webhook: s.hookSealed !== null,
      writeBackDefault: s.writeBackDefault,
      openUrl: s.openUrl,
      opens: s.kind === "plex" || openBase(s.openUrl, s.url) !== null,
      // Its address and how the last look went; the key is never shown again.
      tautulli:
        s.kind === "plex" && s.tautulliSealed !== null
          ? { url: tautulliOf(s)?.url ?? "", error: s.tautulliError }
          : null,
      jellystat:
        s.kind === "jellyfin" && s.jellystatSealed !== null
          ? { url: jellystatOf(s)?.url ?? "", error: s.jellystatError }
          : null,
      links: links
        .filter((l) => l.serverId === s.id)
        .map((l) => ({ ...l, canWriteBack: ownAccess(l.remoteUserId) })),
      unmatched: waiting.filter((w) => w.serverId === s.id).length,
    }));
  }

  /** Saves a server once it answers with its name; the key is never shown again. */
  async function connect(c: { kind: MediaKind; url: string; apiKey: string }) {
    try {
      checkUrl(c.url);
    } catch (e) {
      throw new MediaFail("invalid", (e as Error).message);
    }
    const url = c.url.replace(/\/+$/, "");
    const id = randomUUID();
    let info: { name: string; version: string | null; machineId: string | null };
    try {
      if (c.kind === "plex") {
        info = await plexIdentity(plexRequest, url, c.apiKey, clientId(id));
      } else {
        // The public part of the server's info: name and version. The full `/System/Info` also
        // lists every installed plugin with its changelogs, easily more than a short answer may be.
        const r = await call({ ...c, url }, "/System/Info/Public", systemInfo);
        // The key itself: only an admin's key may list the users, which linking needs anyway.
        await call({ ...c, url }, "/Users", remoteUsers, { maxBytes: USERS_MAX_BYTES });
        info = {
          name: r.ServerName || (c.kind === "jellyfin" ? "Jellyfin" : "Emby"),
          version: r.Version ?? null,
          // How the plugin finds this server again (ADR 0024).
          machineId: r.Id ? (c.kind === "jellyfin" ? jellyfinId(r.Id) : r.Id) : null,
        };
      }
    } catch (e) {
      // Why a connect failed is otherwise only on the admin's screen. Never the key.
      log(`Connecting ${c.kind} at ${url} failed: ${(e as Error).message}`);
      throw e;
    }
    app
      .insert(mediaServers)
      .values({
        id,
        kind: c.kind,
        url,
        machineId: info.machineId,
        sealed: encrypt(o.secretKey, JSON.stringify({ apiKey: c.apiKey })),
        name: info.name,
        version: info.version,
        lastOkAt: o.now(),
        createdAt: o.now(),
      })
      .run();
    return list();
  }

  function remove(id: string) {
    nowCache.clear();
    // The index of its libraries goes with it.
    app.delete(mediaServers).where(eq(mediaServers.id, id)).run();
    return list();
  }

  async function users(id: string) {
    const s = server(id);
    if (!s) throw new MediaFail("not_found", "No such server");
    // Plex: the token's account, the server's owner, and every other account on the server by
    // its ID there (Home users, managed ones too), read from the server's own history. Anyone can
    // still link with their own sign-in instead, which also gives write back.
    if (s.kind === "plex") {
      const owner = await plexAccount(plexRequest, keyOf(s), clientId(s.id));
      const others = await plexServerAccounts(
        plexRequest,
        s.url,
        keyOf(s),
        clientId(s.id),
        owner.id,
      ).catch((e) => {
        log(`The accounts on ${s.name} could not be read: ${(e as Error).message}`);
        return [];
      });
      return [owner, ...others.map((a) => ({ id: `${ACCOUNT}${a.id}`, name: a.name }))];
    }
    const r = await call(conn(s), "/Users", remoteUsers, { maxBytes: USERS_MAX_BYTES });
    return r.map((u) => ({ id: u.Id, name: u.Name }));
  }

  /** What was remembered for a person on a server: their item states and their queue. */
  function forget(serverId: string, userId: string) {
    index.forget(serverId, userId);
    for (const t of [mediaItemState, mediaUnmatched, jellyfinEvents]) {
      app
        .delete(t)
        .where(and(eq(t.serverId, serverId), eq(t.userId, userId)))
        .run();
    }
  }

  const linkOf = (serverId: string, userId: string) =>
    app
      .select()
      .from(mediaLinks)
      .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
      .get();

  /**
   * Links a person to a user on the server. Their history then comes in, in the background; if it
   * fails, the next poll tries it again.
   */
  async function link(id: string, userId: string, remoteUserId: string) {
    const remote = (await users(id)).find((u) => u.id === remoteUserId);
    if (!remote) throw new MediaFail("not_found", "No such user on the server");
    return saveLink(id, userId, remote, null);
  }

  function saveLink(
    id: string,
    userId: string,
    remote: { id: string; name: string },
    token: string | null,
  ) {
    const remoteUserId = remote.id;
    const sealed = token === null ? null : encrypt(o.secretKey, token);
    // On Plex, an account linked by its ID and the same account signed in are one person.
    const plain = plexAccountOf(remoteUserId) ?? remoteUserId;
    const forms = server(id)?.kind === "plex" ? [plain, `${ACCOUNT}${plain}`] : [remoteUserId];
    const other = app
      .select({ userId: mediaLinks.userId })
      .from(mediaLinks)
      .where(and(eq(mediaLinks.serverId, id), inArray(mediaLinks.remoteUserId, forms)))
      .all()
      .find((x) => x.userId !== userId);
    if (other && other.userId !== userId) {
      throw new MediaFail("taken", "That user is linked to someone else");
    }
    const before = linkOf(id, userId);
    // The same person again (a new Plex token, say) keeps their history and their place in the poll.
    const same = before?.remoteUserId === remoteUserId && before.importedAt !== null;
    nowCache.delete(userId);
    // Only a new link starts from the server's default; the person's own choice stays after that.
    const writeBack = server(id)?.writeBackDefault === true && ownAccess(remoteUserId);
    // Another user there is another history: what was remembered for the old one goes.
    if (before && before.remoteUserId !== remoteUserId) forget(id, userId);
    app
      .insert(mediaLinks)
      .values({
        serverId: id,
        userId,
        remoteUserId,
        remoteName: remote.name,
        sealed,
        writeBack,
        createdAt: o.now(),
      })
      .onConflictDoUpdate({
        target: [mediaLinks.serverId, mediaLinks.userId],
        set: {
          remoteUserId,
          remoteName: remote.name,
          sealed,
          lastError: null,
          ...(same ? {} : { cursor: null, importedAt: null }),
        },
      })
      .run();
    if (!same) {
      o.onLinked?.(id, userId);
      void importHistory(id, userId).catch((e) =>
        log(`History import from ${remote.name} failed: ${(e as Error).message}`),
      );
    }
    return list();
  }

  function unlink(id: string, userId: string) {
    nowCache.delete(userId);
    app
      .delete(mediaLinks)
      .where(and(eq(mediaLinks.serverId, id), eq(mediaLinks.userId, userId)))
      .run();
    forget(id, userId);
    return list();
  }

  /** Played films and episodes of a user, page by page, and the series they belong to. */
  async function fetchPlayed(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
    since: number | null,
  ): Promise<{
    items: MediaItem[];
    series: Map<string, MediaSeries>;
    /** Every viewing by item, newest first, when the source dates each one (Plex's history). */
    plays?: Map<string, number[]>;
  }> {
    const account = s.kind === "plex" ? plexAccountOf(l.remoteUserId) : null;
    if (account !== null) {
      return plexHistory(plexRequest, {
        url: s.url,
        token: keyOf(s),
        clientId: clientId(s.id),
        account,
        since: since === null ? null : Math.floor(since / 1000),
      });
    }
    if (s.kind === "plex") {
      const token = l.sealed ? decrypt(o.secretKey, l.sealed) : keyOf(s);
      return plexPlayed(
        plexRequest,
        s.url,
        token,
        clientId(s.id),
        since === null ? null : Math.floor(since / 1000),
      );
    }
    const remoteUserId = l.remoteUserId;
    const c = conn(s);
    const raw: RawItem[] = [];
    for (let start = 0, pages = 0; pages < MAX_PAGES; pages++) {
      const page = await call(
        c,
        itemsPath(s.kind, remoteUserId, {
          recursive: "true",
          isPlayed: "true",
          includeItemTypes: "Movie,Episode",
          fields: "ProviderIds",
          enableUserData: "true",
          // A stable order for the whole history; the newest first for the poll.
          ...(since
            ? { sortBy: "DatePlayed", sortOrder: "Descending" }
            : { sortBy: "SortName,Id", sortOrder: "Ascending" }),
          startIndex: String(start),
          limit: String(PAGE),
        }),
        itemPage,
        { list: true },
      );
      raw.push(...page.Items);
      start += page.Items.length;
      const total = page.TotalRecordCount ?? null;
      if (page.Items.length === 0 || (total !== null ? start >= total : page.Items.length < PAGE)) {
        break;
      }
      // The poll goes back by play date until it reaches what it saw before. Not by
      // `minDateLastSavedForUser`: from Jellyfin 10.11 that is the item's own save date, which a
      // library scan moves and a viewing does not.
      if (since !== null && !(playedAt(page.Items.at(-1)) >= since)) break;
    }
    const items = raw
      .filter((r) => since === null || playedAt(r) >= since)
      .flatMap((r) => toMediaItem(r) ?? []);
    return { items, series: await seriesOf(c, s.kind, remoteUserId, items) };
  }

  /**
   * The viewings in Jellyfin's Playback Reporting log for a person, by item, newest first (ADR 0007);
   * nothing when the plugin is not there, on Emby, or when it cannot be read: the import then
   * has the play counts only, and says so in one line. Asked once per import: the plugin's list entry
   * (`/Plugins`), then its sessions for this person, a page at a time, as a read-only query.
   */
  async function playbackPlays(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
    items: MediaItem[],
    trace?: ImportTrace,
    /** The plugin's kept sessions by item: the same session in a log is not counted again. */
    kept?: Map<string, Span[]>,
  ) {
    const user = pluginId(l.remoteUserId);
    if (s.kind !== "jellyfin" || !user) return undefined;
    const itemOf = new Map<string, MediaItem>();
    for (const i of items) {
      const key = pluginId(i.id);
      if (key) itemOf.set(key, i);
    }
    // Two logs, each read on its own: one that cannot be read never blocks the other, or the import.
    let rows: PlaybackRow[] | null = null;
    try {
      rows = await playbackRows(s, user, itemOf);
    } catch (e) {
      // The plugin is there but its log could not be read: the run lacks the dated viewings.
      if (trace) trace.failed = true;
      log(
        `Playback Reporting on ${s.name} could not be read (${(e as Error).message}); using the play counts`,
      );
    }
    let sessions: PlaybackRow[] = [];
    const js = jellystatOf(s);
    if (js) {
      try {
        const read = await jellystatHistory(jellystatRequest(js), l.remoteUserId);
        jellystatHealth(s.id, read.complete ? null : "Jellystat's history stopped early");
        // Paging that stopped early: what came is used, but the run is not the whole picture.
        if (!read.complete && trace) trace.failed = true;
        sessions = jellystatRows(
          read.rows,
          new Map([...itemOf].map(([k, i]) => [k, i.id])),
          // Both logs have a session when the same item ends within ten minutes: the plugin's wins.
          rows ? loggedEnds(rows, items, l.userId) : [],
        );
      } catch (e) {
        const reason = e instanceof MediaFail ? e.message : "Jellystat gave something unexpected";
        jellystatHealth(s.id, reason);
        if (trace) trace.failed = true;
        log(`Jellystat on ${s.name} could not be read (${reason}); the other sources are used`);
      }
    }
    if (!rows && sessions.length === 0) return undefined;
    const runtime = new Map(items.map((i) => [i.id, i.runtimeMs ?? null]));
    const clock = clockOf(rows ?? [], items, l.userId);
    const all = [...(rows ?? []), ...sessions].filter((r) => {
      const spans = kept?.get(jellyfinId(r.itemId));
      const start = spans && parseStamp(r.stamp, clock.timeZone, clock.offsetMinutes);
      return !start || !spans?.some((s) => overlapsSession(start, start + r.seconds * 1000, s));
    });
    // Every session of an item, short ones too: Jellyfin raised the play count for each stop.
    const counted = new Map<string, number>();
    for (const r of all) counted.set(r.itemId, (counted.get(r.itemId) ?? 0) + 1);
    return {
      plays: playsOf(all, (id) => runtime.get(id), { ...clock, now: o.now() }),
      sessions: counted,
    };
  }

  /**
   * The plugin writes the Jellyfin process's local time without an offset (UTC in the official
   * Docker image). The server's own played dates, in UTC, tell what it is; only where they
   * cannot, the person's zone is the guess, else this server's. A history that crosses a
   * summer-time change shows more than one offset: then a zone is looked for, the person's, this
   * instance's (`TZ`), the common ones.
   */
  function clockOf(rows: PlaybackRow[], items: MediaItem[], userId: string) {
    const lastPlayed = new Map(items.map((i) => [i.id, i.lastPlayedAt]));
    const guess =
      o.tracking.prefs(userId).timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    return serverClock(rows, (id) => lastPlayed.get(id), guess, [
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ]);
  }

  /** When each Playback Reporting session ended, as instants. */
  function loggedEnds(rows: PlaybackRow[], items: MediaItem[], userId: string) {
    const clock = clockOf(rows, items, userId);
    return rows.flatMap((r) => {
      const start = parseStamp(r.stamp, clock.timeZone, clock.offsetMinutes);
      return start === null || !Number.isFinite(r.seconds)
        ? []
        : [{ itemId: r.itemId, end: start + r.seconds * 1000 }];
    });
  }

  /**
   * The rows of the Playback Reporting log for a person's items; null when the plugin is not
   * there. Its list entry (`/Plugins`), then its sessions, a page at a time, as a read-only query.
   */
  async function playbackRows(
    s: typeof mediaServers.$inferSelect,
    user: string,
    itemOf: Map<string, MediaItem>,
  ): Promise<PlaybackRow[] | null> {
    const c = conn(s);
    const list = await call(c, "/Plugins", installedPlugins, { maxBytes: USERS_MAX_BYTES });
    const there = list.some(
      (p) =>
        p.Id.replace(/-/g, "").toLowerCase() === PLAYBACK_PLUGIN_ID &&
        (p.Status === undefined || p.Status === null || p.Status === "Active" || p.Status === 0),
    );
    if (!there) return null;
    const rows: PlaybackRow[] = [];
    let after = 0;
    for (let pages = 0; ; pages++) {
      if (pages >= PLAYBACK_MAX_PAGES) throw new MediaFail("rejected", "The log is too long");
      const sql = playbackQuery(user, after);
      const page = await busyRetry(() =>
        call(c, "/user_usage_stats/submit_custom_query", playbackAnswer, {
          list: true,
          maxBytes: PLAYBACK_MAX_BYTES,
          body: { CustomQueryString: sql, ReplaceUserId: false },
        }),
      );
      if (page.results.length === 0) {
        if (page.message?.startsWith("Error")) throw new MediaFail("rejected", "The query failed");
        break;
      }
      const names = page.colums.map((c) => c.toLowerCase());
      const [iRow, iDate, iItem, iSeconds] = ["rowid", "datecreated", "itemid", "playduration"].map(
        (name) => names.indexOf(name),
      );
      if ([iRow, iDate, iItem, iSeconds].some((i) => i === undefined || i < 0)) {
        throw new MediaFail("rejected", "The log has other columns than expected");
      }
      for (const r of page.results) {
        const cell = (i: number | undefined) => {
          const v = r[i as number];
          return v === null || v === undefined ? "" : String(v);
        };
        const rowId = Number(cell(iRow));
        if (!Number.isSafeInteger(rowId) || rowId <= after) {
          throw new MediaFail("rejected", "The log is not in order");
        }
        after = rowId;
        const item = itemOf.get(pluginId(cell(iItem)) ?? "");
        if (!item) continue;
        rows.push({ itemId: item.id, stamp: cell(iDate), seconds: Number(cell(iSeconds)) });
      }
    }
    return rows;
  }

  /** The series of a set of episodes, with their provider IDs for the matcher. */
  async function seriesOf(
    c: ReturnType<typeof conn>,
    kind: MediaKind,
    remoteUserId: string,
    items: MediaItem[],
  ) {
    const seriesIds = [...new Set(items.flatMap((i) => (i.seriesId ? [i.seriesId] : [])))];
    const series = new Map<string, MediaSeries>();
    for (const part of chunks(seriesIds, SERIES_PAGE)) {
      const page = await call(
        c,
        itemsPath(kind, remoteUserId, { ids: part.join(","), fields: "ProviderIds" }),
        itemPage,
        { list: true },
      );
      for (const r of page.Items) {
        series.set(r.Id, {
          id: r.Id,
          name: r.Name,
          year: r.ProductionYear ?? null,
          providerIds: ids(r.ProviderIds),
        });
      }
    }
    return series;
  }

  /**
   * The TMDB title of each part's film or series and the episode it asks for: a title the admin
   * chose, else the IDs the server gives, else a search.
   */
  async function matchParts(serverId: string, parts: MediaPart[]) {
    const pending = partsPending(parts);
    const matches = new Map<string, string | null>(knownMatches(pending.lookups));
    // A title the admin chose wins over the IDs the server gives and over a search.
    for (const refs of chunks(
      pending.lookups.map((l) => l.ref),
      WRITE_BATCH,
    )) {
      for (const m of app
        .select({ ref: mediaMatches.ref, titleKey: mediaMatches.titleKey })
        .from(mediaMatches)
        .where(and(eq(mediaMatches.serverId, serverId), inArray(mediaMatches.ref, refs)))
        .all()) {
        matches.set(m.ref, m.titleKey);
      }
    }
    const ask = pending.lookups.filter((l) => !matches.has(l.ref));
    for (const batch of chunks(ask, RESOLVE_BATCH)) {
      for (const r of await o.browse.resolve(batch)) matches.set(r.ref, r.key);
    }
    const answers = new Map<string, number | null>();
    for (const [key, asks] of episodeAsks(pending, matches)) {
      const find = () => findImportEpisodes(o.dbs.catalogDb, o.catalog, key as TitleKey, asks);
      let found = await find();
      // An episode Dimfall does not know may be newer than its copy of the series.
      if (found.includes(null) && (await o.catalog.renew(key as TitleKey))) found = await find();
      asks.forEach((a, i) => {
        answers.set(episodeAnswerKey(key, a), found[i] ?? null);
      });
    }
    return { matches, answers };
  }

  /**
   * A dated history's matched plays against what the person has stored for those films and
   * episodes (`reconcileDated`): undated fill-ins of this link get the plays' dates, and only
   * the plays that are not in yet are returned to be added.
   */
  function mergeDated<
    E extends { id: string; titleKey: string; episodeId: number | null; watchedAt: string | null },
  >(userId: string, events: E[], fillIns: Set<string>): E[] {
    const itemOf = (e: E) => (e.episodeId === null ? e.titleKey : `episode:${e.episodeId}`);
    const dated = events.filter((e) => e.watchedAt !== null);
    const stored: StoredViewing[] = [];
    for (const part of chunks([...new Set(dated.map(itemOf))], WRITE_BATCH)) {
      for (const r of app
        .select({
          id: watchEvents.id,
          item: watchEvents.itemId,
          watchedAt: watchEvents.watchedAt,
          precision: watchEvents.precision,
          deletedAt: watchEvents.deletedAt,
        })
        .from(watchEvents)
        .where(and(eq(watchEvents.userId, userId), inArray(watchEvents.itemId, part)))
        .all()) {
        stored.push({ ...r, deleted: r.deletedAt !== null });
      }
    }
    const r = reconcileDated(
      dated.map((e) => ({ id: e.id, item: itemOf(e), at: Date.parse(e.watchedAt as string) })),
      stored,
      fillIns,
    );
    if (r.date.length) {
      o.tracking.dateViewings(
        userId,
        r.date.map((d) => ({ id: d.id, watchedAt: d.at })),
      );
    }
    const add = new Set(r.add);
    // A viewing without a date that waited in the queue is not one of the history's plays.
    return events.filter((e) => e.watchedAt === null || add.has(e.id));
  }

  /**
   * A dated history's plays of an item that waits in the queue, merged into its queued viewings by
   * the same rule as stored ones: queued fill-ins get the plays' dates, only the other plays join.
   */
  function mergeQueued(p: MediaPart, queued: MediaPart["events"], fillIns: Set<string>) {
    const when = (at: string | null) => (at === null ? null : Date.parse(at));
    const r = reconcileDated(
      p.events.flatMap((e) =>
        e.watchedAt === null ? [] : [{ id: e.id, item: p.itemId, at: Date.parse(e.watchedAt) }],
      ),
      queued.map((e) => ({
        id: e.id,
        item: p.itemId,
        watchedAt: when(e.watchedAt),
        precision: e.precision,
        deleted: false,
      })),
      fillIns,
    );
    const dates = new Map(r.date.map((d) => [d.id, d.at]));
    const add = new Set(r.add);
    return [
      ...queued.map((e) => {
        const at = dates.get(e.id);
        return at === undefined
          ? e
          : { ...e, watchedAt: new Date(at).toISOString(), precision: "exact" as const };
      }),
      ...p.events.filter((e) => add.has(e.id)),
    ];
  }

  /**
   * The facts of an episode for matching it by other rules: kept with the part, or (for a part
   * queued before they were kept) asked of the server; and how many episodes the server has in the
   * season, which tells a split double episode from a stray one. Without the server, what there is.
   */
  async function hintOf(
    serverId: string,
    userId: string,
    p: MediaPart,
    trace?: ImportTrace,
  ): Promise<EpisodeHint> {
    let hint = p.hint ?? { name: "", airDate: null, seriesId: null, seasonCount: null };
    const s = server(serverId);
    const l = linkOf(serverId, userId);
    if (!s || !l || s.kind === "plex" || !p.episode) return hint;
    try {
      const c = conn(s);
      if (!p.hint) {
        const page = await call(
          c,
          itemsPath(s.kind, l.remoteUserId, { ids: p.itemId, enableImages: "false" }),
          itemPage,
          { list: true },
        );
        const r = page.Items[0];
        if (r) {
          hint = {
            name: r.Name,
            airDate: toMediaItem(r)?.airDate ?? null,
            seriesId: r.SeriesId ?? null,
            seasonCount: null,
          };
        }
      }
      if (hint.seasonCount === null && hint.seriesId) {
        const page = await call(
          c,
          itemsPath(s.kind, l.remoteUserId, {
            parentId: hint.seriesId,
            recursive: "true",
            includeItemTypes: "Episode",
            parentIndexNumber: String(p.episode.season),
            isMissing: "false",
            enableUserData: "false",
            enableImages: "false",
            limit: "1",
          }),
          itemPage,
          { list: true },
        );
        hint = { ...hint, seasonCount: page.TotalRecordCount ?? null };
      }
    } catch (e) {
      if (trace) trace.failed = true;
      log(`Could not read ${p.label} again from ${s.name} (${(e as Error).message})`);
    }
    return hint;
  }

  /**
   * Episodes TMDB does not have at the server's number, matched by the other rules (what real
   * servers showed, ADR 0007): a double episode the server split, a special, then a revival TMDB
   * keeps as another show (searched by name, matched by air day, remembered per item). Adds what it
   * finds to `matches` and `answers` and returns the parts, those it matched with the episode they
   * now stand for. What still does not match comes back as it was, with its hint, to wait.
   */
  async function rematch(
    serverId: string,
    userId: string,
    parts: MediaPart[],
    matches: Map<string, string | null>,
    answers: Map<string, number | null>,
    trace?: ImportTrace,
  ): Promise<MediaPart[]> {
    const known = new Map<string, Awaited<ReturnType<typeof tmdbEpisodes>>>();
    const episodesOf = async (key: string) => {
      const hit = known.get(key);
      if (hit) return hit;
      const list = await tmdbEpisodes(o.dbs.catalogDb, o.catalog, key as TitleKey).catch(() => {
        if (trace) trace.failed = true;
        return [];
      });
      known.set(key, list);
      return list;
    };
    const out: MediaPart[] = [];
    for (const p of parts) {
      const key = p.lookup ? matches.get(p.lookup.ref) : null;
      const state = partOutcome(p, matches, answers);
      if ((state !== "episode" && state !== null) || !p.lookup || !p.episode || !key) {
        out.push(p);
        continue;
      }
      const first = p.episode;
      const lookup = p.lookup;
      if (state === null) {
        // The number matched: only a name that clearly says another episode moves it, from the
        // facts kept with the part (no call to the server). A file of several episodes stays.
        const single = p.events.every(
          (e) =>
            !e.episode || (e.episode.season === first.season && e.episode.number === first.number),
        );
        if (!p.hint || !single || !key.startsWith("tv:")) {
          out.push(p);
          continue;
        }
        const named = byName(first, p.hint, await episodesOf(key));
        if (named) {
          const at = { season: named.season, number: named.number };
          answers.set(episodeAnswerKey(key, at), named.id);
          out.push({
            ...p,
            episode: at,
            events: p.events.map((e) => ({ ...e, episode: at })),
          });
        } else out.push(p);
        continue;
      }
      const hint = await hintOf(serverId, userId, p, trace);
      const mine = await episodesOf(key);
      /** The part standing for another episode (and, for a revival, another show's reference). */
      const stands = (at: { season: number; number: number }, ref: string): MediaPart => ({
        ...p,
        hint,
        episode: at,
        lookup: { ...lookup, ref },
        events: p.events.map((e) =>
          e.episode?.season === first.season && e.episode.number === first.number
            ? { ...e, ref, episode: at }
            : { ...e, ref },
        ),
      });

      // The same show, another number.
      const same = byName(first, hint, mine) ?? rematchEpisode(first, hint, mine);
      if (same) {
        const at = { season: same.season, number: same.number };
        answers.set(episodeAnswerKey(key, at), same.id);
        out.push(stands(at, lookup.ref));
        continue;
      }

      // TMDB lacks the whole season: a show of the same name may have it.
      if (!tmdbHasSeason(first.season, mine) && lookup.title) {
        const memory = `revival:${p.itemId}`;
        const saved = app
          .select({ titleKey: mediaMatches.titleKey })
          .from(mediaMatches)
          .where(and(eq(mediaMatches.serverId, serverId), eq(mediaMatches.ref, memory)))
          .get();
        let candidates: string[] = saved ? [saved.titleKey] : [];
        if (!saved) {
          try {
            const year = Number(hint.airDate?.slice(0, 4)) || null;
            candidates = (await o.browse.showsNamed(lookup.title))
              .filter((c) => c.key !== key && (year === null || c.year === null || c.year <= year))
              .map((c) => c.key);
          } catch (e) {
            if (trace) trace.failed = true;
            log(`Searching for ${p.label} failed (${(e as Error).message})`);
          }
        }
        const hits: { key: string; at: { season: number; number: number }; id: number }[] = [];
        for (const c of candidates) {
          const theirs = await episodesOf(c);
          const hit = inRevival(hint, theirs) ?? inRevivalByName(hint, theirs);
          if (hit)
            hits.push({ key: c, at: { season: hit.season, number: hit.number }, id: hit.id });
        }
        // Only one clear hit.
        const one = hits.length === 1 ? hits[0] : undefined;
        if (one) {
          if (!saved) {
            app
              .insert(mediaMatches)
              .values({ serverId, ref: memory, titleKey: one.key, chosenAt: o.now() })
              .onConflictDoNothing()
              .run();
          }
          const ref = `${lookup.ref}~${one.key}`;
          matches.set(ref, one.key);
          answers.set(episodeAnswerKey(one.key, one.at), one.id);
          out.push(stands(one.at, ref));
          continue;
        }
      }
      out.push({ ...p, hint });
    }
    return out;
  }

  /**
   * Matches the parts, records their viewings, and keeps what could not be matched in the queue
   * with its exact viewings. A part that was waiting brings its queued viewings along, so a later
   * match records them all, under the same IDs.
   */
  async function record(
    serverId: string,
    userId: string,
    kind: MediaKind,
    parts: MediaPart[],
    /**
     * A dated history (Tautulli): the undated viewings of this link it may date. Its plays are then
     * merged into what is stored (`reconcileDated`), and queued fill-ins give way to them.
     */
    fillIns?: Set<string>,
    /** Import again: collects what this run produced (see `ImportTrace`). */
    trace?: ImportTrace,
  ) {
    if (trace) for (const p of parts) for (const e of p.events) trace.derived.add(e.id);
    const queued = new Map(
      parts.length
        ? chunks(
            parts.map((p) => p.itemId),
            WRITE_BATCH,
          ).flatMap((itemIds) =>
            app
              .select({ itemId: mediaUnmatched.itemId, raw: mediaUnmatched.raw })
              .from(mediaUnmatched)
              .where(
                and(
                  eq(mediaUnmatched.serverId, serverId),
                  eq(mediaUnmatched.userId, userId),
                  inArray(mediaUnmatched.itemId, itemIds),
                ),
              )
              .all()
              .map((r) => [r.itemId, (r.raw as Queued).part] as const),
          )
        : [],
    );
    const joined = parts.map((p) => {
      const before = queued.get(p.itemId);
      if (!before) return p;
      if (fillIns) return { ...p, events: mergeQueued(p, before.events, fillIns) };
      const have = new Set(p.events.map((e) => e.id));
      return { ...p, events: [...before.events.filter((e) => !have.has(e.id)), ...p.events] };
    });

    const { matches, answers } = await matchParts(serverId, joined);
    const merged = await rematch(serverId, userId, joined, matches, answers, trace);
    const outcome = new Map(merged.map((p) => [p.itemId, partOutcome(p, matches, answers)]));
    // Only the viewings of parts that matched in full: the rest wait, all of their viewings. Items
    // that are the same film or episode (a series kept in two folders) count once; a dated history
    // (Tautulli) is merged by its own rule.
    const complete = merged.filter((p) => outcome.get(p.itemId) === null);
    const ready = partsPending(
      fillIns
        ? complete
        : mergeSameTarget(
            complete,
            (p, e) => {
              const k = p.lookup ? matches.get(p.lookup.ref) : null;
              if (!k) return null;
              if (!e.episode) return k.startsWith("movie:") ? k : null;
              const id = answers.get(episodeAnswerKey(k, e.episode)) ?? null;
              return id === null ? null : `${k}|${id}`;
            },
            { source: kind, serverId, userId },
          ),
    );
    const applied = applyMatches(ready, matches, answers);
    const toAdd = fillIns ? mergeDated(userId, applied.events, fillIns) : applied.events;
    const inHistory =
      kind === "jellyfin" ? coveredSessionViewings(app, serverId, userId, toAdd) : null;
    const events = inHistory ? toAdd.filter((e) => !inHistory.skip.has(e.id)) : toAdd;
    for (const id of inHistory?.stands ?? []) trace?.produced.add(id);
    // In chunks, so a first import does not hold one long write.
    const result = {
      created: [] as string[],
      existing: [] as string[],
      rejected: [] as { id: string; code: string }[],
    };
    for (const batch of chunks(events, WRITE_BATCH)) {
      const part = await o.tracking.addEvents(
        userId,
        batch.map((e) => ({
          id: e.id,
          titleKey: e.titleKey as TitleKey,
          episodeId: e.episodeId,
          watchedAt: e.watchedAt === null ? null : Date.parse(e.watchedAt),
          precision: e.precision,
          source: kind,
          sourceRef: serverId,
        })),
        { unlimited: true },
      );
      result.created.push(...part.created);
      result.existing.push(...part.existing);
      result.rejected.push(...part.rejected);
    }
    // A viewing stored before its session log was read (Jellystat set up later) has no date or only
    // the server's day; the same slot keeps its ID, so the log's moment is written onto it.
    const exact = events.filter((e) => e.watchedAt !== null && e.precision === "exact");
    if (!fillIns && exact.length) {
      o.tracking.dateViewings(
        userId,
        exact.map((e) => ({ id: e.id, watchedAt: Date.parse(e.watchedAt as string) })),
        { day: true },
      );
    }
    if (trace) {
      // A viewing the person deleted stays deleted: the run still produces it. Any other refusal
      // means the run is not the whole picture, so nothing is removed on its account.
      const refused = new Map(result.rejected.map((r) => [r.id, r.code]));
      for (const e of events) {
        const why = refused.get(e.id);
        if (why === undefined || why === "deleted") {
          trace.produced.add(e.id);
          const item = e.episodeId === null ? e.titleKey : `episode:${e.episodeId}`;
          trace.covered.add(item);
          if (e.watchedAt !== null && e.precision === "exact") trace.datedItems.add(item);
        } else trace.refused += 1;
      }
      if (fillIns) trace.dated = true;
      for (const [itemId, reason] of outcome) if (reason) trace.queued.add(itemId);
    }
    if (result.rejected.length) {
      log(`${result.rejected.length} viewings from the media server were refused`);
    }

    const t = o.now();
    for (const batch of chunks(merged, WRITE_BATCH)) {
      app.transaction((tx) => {
        for (const p of batch) {
          const reason = outcome.get(p.itemId) ?? null;
          if (reason) {
            const raw = { part: p } satisfies Queued;
            tx.insert(mediaUnmatched)
              .values({
                serverId,
                userId,
                itemId: p.itemId,
                label: p.label,
                raw,
                reason,
                seenAt: t,
              })
              .onConflictDoUpdate({
                target: [mediaUnmatched.serverId, mediaUnmatched.userId, mediaUnmatched.itemId],
                set: { label: p.label, raw, reason, seenAt: t },
              })
              .run();
          } else if (queued.has(p.itemId)) {
            tx.delete(mediaUnmatched)
              .where(
                and(
                  eq(mediaUnmatched.serverId, serverId),
                  eq(mediaUnmatched.userId, userId),
                  eq(mediaUnmatched.itemId, p.itemId),
                ),
              )
              .run();
          }
        }
      });
    }
    return {
      createdIds: result.created,
      created: result.created.length,
      existing: result.existing.length,
      unmatched: [...outcome.values()].filter(Boolean).length,
    };
  }

  function remember(serverId: string, userId: string, items: MediaItem[]) {
    for (const batch of chunks(items, WRITE_BATCH)) {
      app.transaction((tx) => {
        for (const it of batch) {
          const v = { playCount: it.playCount, lastPlayedAt: it.lastPlayedAt };
          tx.insert(mediaItemState)
            .values({ serverId, userId, itemId: it.id, ...v })
            .onConflictDoUpdate({
              target: [mediaItemState.serverId, mediaItemState.userId, mediaItemState.itemId],
              set: v,
            })
            .run();
        }
      });
    }
  }

  /** Runs `work` for a link unless it is already running; false when it was. */
  async function exclusive(serverId: string, userId: string, work: () => Promise<void>) {
    const key = `${serverId}:${userId}`;
    if (running.has(key)) return false;
    running.add(key);
    try {
      await work();
      return true;
    } finally {
      running.delete(key);
    }
  }

  /**
   * A complete, dated history (Tautulli's plays on a Plex server) merged into what the person has:
   * the undated fill-ins of this link (the slots of a play-count import, as many as Plex or this
   * history counts) get the plays' dates, the rest is added once (`reconcileDated`).
   */
  async function importDated(
    s: typeof mediaServers.$inferSelect,
    userId: string,
    history: PlexPlay[],
    trace?: ImportTrace,
  ) {
    const fetched = await plexPlayItems(
      plexRequest,
      { url: s.url, token: keyOf(s), clientId: clientId(s.id) },
      history,
    );
    const known = knownStates(s.id, userId, fetched.items);
    const fills = new Set(
      fetched.items.flatMap((i) =>
        fillInIds(s.kind, {
          serverId: s.id,
          userId,
          itemId: i.id,
          slots: Math.max(i.playCount, known.get(i.id)?.playCount ?? 0),
        }),
      ),
    );
    const r = await record(
      s.id,
      userId,
      s.kind,
      datedParts(fetched.items, fetched.series, {
        serverId: s.id,
        userId,
        plays: fetched.plays,
      }),
      fills,
      trace,
    );
    // What the poll compares with: never less than it already knew.
    remember(
      s.id,
      userId,
      fetched.items.map((i) => {
        const k = known.get(i.id);
        if (!k) return i;
        const last = Math.max(i.lastPlayedAt ?? 0, k.lastPlayedAt ?? 0);
        return { ...i, playCount: Math.max(i.playCount, k.playCount), lastPlayedAt: last || null };
      }),
    );
    return r;
  }

  /**
   * The parts of an import with the plugin's kept sessions as one more session log: a date inside
   * a session is that session, and a counted one keeps its viewing and ID (ADR 0024).
   */
  function withSessions(
    parts: MediaPart[],
    items: MediaItem[],
    series: Map<string, MediaSeries>,
    spans: ReturnType<typeof sessionSpans>,
    base: { source: string; serverId: string; userId: string },
    trace?: ImportTrace,
  ) {
    const byItem = new Map(
      items.flatMap((i) => {
        const mine = spans.get(jellyfinId(i.id));
        return mine ? [[i.id, mine] as const] : [];
      }),
    );
    const stored = new Set<string>();
    for (const ids of chunks(
      parts.flatMap((p) => (byItem.has(p.itemId) ? p.events.map((e) => e.id) : [])),
      WRITE_BATCH,
    )) {
      for (const r of app
        .select({ id: watchEvents.id })
        .from(watchEvents)
        .where(and(eq(watchEvents.userId, base.userId), inArray(watchEvents.id, ids)))
        .all()) {
        stored.add(r.id);
      }
    }
    // Sessions of items the server no longer lists keep their viewings too.
    for (const s of [...spans.values()].flat()) {
      if (!s.counted) continue;
      for (const id of sessionViewingIds({ ...base, eventId: s.id, startedAt: s.startedAt })) {
        trace?.produced.add(id);
      }
    }
    const left = withoutSessionPlays(parts, byItem, stored);
    const partOf = new Map(left.map((p) => [p.itemId, p] as const));
    for (const item of items) {
      const counted = byItem.get(item.id)?.filter((s) => s.counted) ?? [];
      const part = counted.length ? partOf.get(item.id) : undefined;
      if (!part) continue;
      for (const s of counted) {
        const own = sessionPart(item, series, { ...base, eventId: s.id, startedAt: s.startedAt });
        part.events = [...part.events, ...own.events];
      }
    }
    return left.filter((p) => p.events.length > 0);
  }

  /** The first import for a link; afterwards the poll takes over from this moment. */
  async function importHistory(serverId: string, userId: string, trace?: ImportTrace) {
    const s = server(serverId);
    const l = linkOf(serverId, userId);
    if (!s || !l) throw new MediaFail("not_found", "No such link");
    const out: { r: Awaited<ReturnType<typeof record>> | null } = { r: null };
    await exclusive(serverId, userId, async () => {
      try {
        const started = o.now();
        const fetched = await fetchPlayed(s, l, null);
        const { items, series } = fetched;
        // Items the poll already knows are not imported anew: their plays since are the poll's
        // viewings, and slotting them again would count the newest one twice.
        // Import again reads everything as new: the same slots and IDs, whatever the poll knew.
        const known = trace ? new Map<string, ItemState>() : knownStates(serverId, userId, items);
        const fresh = items.filter((i) => !known.has(i.id));
        const seen = items.filter((i) => known.has(i.id));
        // The server's own history dates every viewing; otherwise Jellyfin's log may.
        const spans = s.kind === "jellyfin" ? sessionSpans(app, serverId, userId) : new Map();
        const logs =
          fetched.plays || !fresh.length
            ? undefined
            : await playbackPlays(s, l, fresh, trace, spans);
        const plays = fetched.plays ?? logs?.plays;
        // A date the server gives for many items within seconds is a bulk mark, not a viewing time.
        // Logged items count too: a season marked played after it was watched is still a mark.
        const bulk = bulkMarked(items);
        const base = { source: s.kind, serverId, userId };
        const read = [
          ...mediaParts(fresh, series, { ...base, plays, sessions: logs?.sessions, bulk }),
          ...(seen.length ? mediaParts(seen, series, { ...base, known, bulk }) : []),
        ];
        out.r = await record(
          serverId,
          userId,
          s.kind,
          spans.size ? withSessions(read, items, series, spans, base, trace) : read,
          undefined,
          trace,
        );
        remember(serverId, userId, items);
        // Plex with Tautulli: its complete, dated history on top, merged into what is there.
        // Plex's own sources come first, so what was watched before Tautulli was installed stays.
        const history = await tautulliPlays(s, l);
        // Tautulli set up but not read: the run lacks what it would have given.
        if (!history && s.kind === "plex" && tautulliOf(s) && trace) trace.failed = true;
        if (history) {
          const r = await importDated(s, userId, history, trace);
          out.r = {
            createdIds: [...out.r.createdIds, ...r.createdIds],
            created: out.r.created + r.created,
            existing: out.r.existing + r.existing,
            unmatched: r.unmatched,
          };
        }
        app
          .update(mediaLinks)
          .set({ importedAt: o.now(), cursor: started })
          .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
          .run();
        outcome(l, null);
      } catch (e) {
        outcome(l, (e as Error).message);
        throw e;
      }
    });
    return out.r;
  }

  function tautulliHealth(serverId: string, error: string | null) {
    app
      .update(mediaServers)
      .set({ tautulliError: error })
      .where(eq(mediaServers.id, serverId))
      .run();
  }

  /**
   * A link's watched plays from Tautulli, when it watches this Plex server; null without Tautulli,
   * for an account Tautulli does not know, or when it cannot be read: the import then has what it
   * read from Plex alone, and a fault shows on the server in Manage.
   */
  async function tautulliPlays(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
  ): Promise<PlexPlay[] | null> {
    const c = tautulliOf(s);
    if (!c) return null;
    // Tautulli's `user_id` is the plex.tv account ID: the owner's and a PIN link's own, and an
    // account linked by its ID on the server has that same ID there.
    const account = plexAccountOf(l.remoteUserId) ?? l.remoteUserId;
    try {
      const request = tautulliRequest(c);
      const known = await tautulliUsers(request);
      if (!known.has(account)) {
        tautulliHealth(s.id, null);
        log(`Tautulli on ${s.name} has no history for ${l.remoteName}; Plex alone is read`);
        return null;
      }
      const plays = await tautulliHistory(request, account);
      tautulliHealth(s.id, null);
      return plays;
    } catch (e) {
      const reason = e instanceof MediaFail ? e.message : "Tautulli gave something unexpected";
      tautulliHealth(s.id, reason);
      log(`Tautulli on ${s.name} could not be read (${reason}); Plex alone is read`);
      return null;
    }
  }

  /** Whether a Tautulli answers with this key, and watches this Plex server. */
  async function tautulliCheck(
    s: typeof mediaServers.$inferSelect,
    c: { url: string; apiKey: string },
  ) {
    const info = await tautulliServer(tautulliRequest(c));
    if (s.machineId && info.machineId !== s.machineId) {
      throw new MediaFail("invalid", "That Tautulli watches another Plex server");
    }
  }

  /**
   * Sets up the Tautulli that watches a Plex server (kept only when it answers), or removes it with
   * null. Viewings it brought in stay.
   */
  async function setTautulli(serverId: string, c: { url: string; apiKey: string } | null) {
    const s = plexServer(serverId);
    if (c === null) {
      app
        .update(mediaServers)
        .set({ tautulliSealed: null, tautulliError: null })
        .where(eq(mediaServers.id, s.id))
        .run();
      return list();
    }
    let parsed: URL;
    try {
      parsed = checkUrl(c.url);
    } catch (e) {
      throw new MediaFail("invalid", (e as Error).message);
    }
    // Its address only: a query or fragment (a key pasted along, say) is never kept or shown.
    if (parsed.search || parsed.hash) {
      throw new MediaFail("invalid", "Only Tautulli's address, without ? or #");
    }
    const url = c.url.replace(/\/+$/, "");
    try {
      await tautulliCheck(s, { url, apiKey: c.apiKey });
    } catch (e) {
      // Why it failed is otherwise only on the admin's screen. Never the key.
      log(`Connecting Tautulli at ${url} failed: ${(e as Error).message}`);
      throw e;
    }
    app
      .update(mediaServers)
      .set({
        tautulliSealed: encrypt(o.secretKey, JSON.stringify({ url, apiKey: c.apiKey })),
        tautulliError: null,
      })
      .where(eq(mediaServers.id, s.id))
      .run();
    return list();
  }

  /** Asks the Tautulli that is set up whether it still answers; its status shows the result. */
  async function testTautulli(serverId: string) {
    const s = plexServer(serverId);
    const c = tautulliOf(s);
    if (!c) throw new MediaFail("not_found", "Tautulli is not set up for this server");
    try {
      await tautulliCheck(s, c);
      tautulliHealth(s.id, null);
    } catch (e) {
      tautulliHealth(s.id, (e as Error).message);
      throw e;
    }
    return list();
  }

  /**
   * Brings everyone's history on a Plex server in again, from Tautulli: for people linked before
   * it was set up. Their links show the import running; each is merged into what they have, so
   * nothing is counted twice. Returns at once; `done` is when all of them are through.
   */
  function reimportTautulli(serverId: string) {
    const s = plexServer(serverId);
    if (!tautulliOf(s)) throw new MediaFail("not_found", "Tautulli is not set up for this server");
    return reimportAll(s);
  }

  function reimportAll(s: typeof mediaServers.$inferSelect) {
    // Already running for this server: once is enough.
    if (reimporting.has(s.id)) return { servers: list(), done: Promise.resolve() };
    reimporting.add(s.id);
    const links = app.select().from(mediaLinks).where(eq(mediaLinks.serverId, s.id)).all();
    // Not imported yet: shown as coming in, and the poll tries again if this stops halfway (the
    // process ends, say); while it runs, the poll leaves these imports to it.
    app.update(mediaLinks).set({ importedAt: null }).where(eq(mediaLinks.serverId, s.id)).run();
    const done = (async () => {
      try {
        for (const l of links) {
          await importHistory(s.id, l.userId).catch((e) =>
            log(`History import from ${l.remoteName} failed: ${(e as Error).message}`),
          );
        }
      } finally {
        reimporting.delete(s.id);
      }
    })();
    return { servers: list(), done };
  }

  const jellyfinServer = (id: string) => {
    const s = server(id);
    if (s?.kind !== "jellyfin") throw new MediaFail("not_found", "No such Jellyfin server");
    return s;
  };

  function jellystatHealth(serverId: string, error: string | null) {
    app
      .update(mediaServers)
      .set({ jellystatError: error })
      .where(eq(mediaServers.id, serverId))
      .run();
  }

  /**
   * Sets up the Jellystat that watches a Jellyfin server (kept only when it answers), or removes
   * it with null. Viewings it brought in stay.
   */
  async function setJellystat(serverId: string, c: { url: string; apiKey: string } | null) {
    const s = jellyfinServer(serverId);
    if (c === null) {
      app
        .update(mediaServers)
        .set({ jellystatSealed: null, jellystatError: null })
        .where(eq(mediaServers.id, s.id))
        .run();
      return list();
    }
    let parsed: URL;
    try {
      parsed = checkUrl(c.url);
    } catch (e) {
      throw new MediaFail("invalid", (e as Error).message);
    }
    if (parsed.search || parsed.hash) {
      throw new MediaFail("invalid", "Only Jellystat's address, without ? or #");
    }
    const url = c.url.replace(/\/+$/, "");
    try {
      await jellystatCheck(jellystatRequest({ url, apiKey: c.apiKey }));
    } catch (e) {
      // Never the key.
      log(`Connecting Jellystat at ${url} failed: ${(e as Error).message}`);
      throw e;
    }
    app
      .update(mediaServers)
      .set({
        jellystatSealed: encrypt(o.secretKey, JSON.stringify({ url, apiKey: c.apiKey })),
        jellystatError: null,
      })
      .where(eq(mediaServers.id, s.id))
      .run();
    return list();
  }

  /** Asks the Jellystat that is set up whether it still answers; its status shows the result. */
  async function testJellystat(serverId: string) {
    const s = jellyfinServer(serverId);
    const c = jellystatOf(s);
    if (!c) throw new MediaFail("not_found", "Jellystat is not set up for this server");
    try {
      await jellystatCheck(jellystatRequest(c));
      jellystatHealth(s.id, null);
    } catch (e) {
      jellystatHealth(s.id, (e as Error).message);
      throw e;
    }
    return list();
  }

  /**
   * Brings everyone's history on a Jellyfin server in again, with Jellystat's sessions: for people
   * linked before it was set up. Each is read again as Import again does, so nothing is
   * counted twice. Returns at once; `done` is when all of them are through.
   */
  function reimportJellystat(serverId: string) {
    const s = jellyfinServer(serverId);
    if (!jellystatOf(s))
      throw new MediaFail("not_found", "Jellystat is not set up for this server");
    // Each person's history is read again with the current rules (Import again), so what
    // Jellystat now dates replaces the bulk-marked and day-precision viewings it explains.
    if (reimporting.has(s.id)) return { servers: list(), done: Promise.resolve() };
    reimporting.add(s.id);
    const links = app.select().from(mediaLinks).where(eq(mediaLinks.serverId, s.id)).all();
    const done = (async () => {
      try {
        for (const l of links) {
          // The five-minute poll may be reading this person right now: wait for it, a few times.
          for (let tries = 0; ; tries++) {
            try {
              await reimportLink(s.id, l.userId).done;
              break;
            } catch (e) {
              if (e instanceof MediaFail && e.code === "busy" && tries < 10) {
                await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
                continue;
              }
              log(`History import from ${l.remoteName} failed: ${(e as Error).message}`);
              break;
            }
          }
        }
      } finally {
        reimporting.delete(s.id);
      }
    })();
    return { servers: list(), done };
  }

  /**
   * Import again for one link (one person on one server): reads the whole history again with the
   * current rules, then makes this link's viewings match: the ones the run no longer produces are
   * removed (soft delete, as the person's own delete), missing ones are added, matching ones stay.
   * Viewings of other sources, other servers or other people are never touched, and a viewing the
   * person deleted stays deleted. Returns at once; `done` is when it is through.
   */
  function reimportLink(serverId: string, userId: string, opts: { removeMissing?: boolean } = {}) {
    const s = server(serverId);
    const l = linkOf(serverId, userId);
    if (!s || !l) throw new MediaFail("not_found", "No such link");
    const key = `${serverId}:${userId}`;
    // One run per link at a time: pressed again, it is the same run.
    if (reimportingLinks.has(key)) return { servers: list(), done: Promise.resolve() };
    // The poll (or another import) of this link is running: say so, rather than doing nothing.
    if (running.has(key)) {
      throw new MediaFail("busy", "This server is being read right now; try again in a minute");
    }
    reimportingLinks.add(key);
    const before = { importedAt: l.importedAt, cursor: l.cursor };
    // Shown as coming in; if it fails the link goes back to how it was.
    app
      .update(mediaLinks)
      .set({ importedAt: null })
      .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
      .run();
    const done = (async () => {
      try {
        const trace: ImportTrace = {
          produced: new Set(),
          queued: new Set(),
          refused: 0,
          dated: false,
          covered: new Set(),
          failed: false,
          derived: new Set(),
          datedItems: new Set(),
        };
        const r = await importHistory(serverId, userId, trace);
        if (!r) throw new MediaFail("invalid", "Another import of this link is running");
        const incomplete = trace.failed || trace.refused > 0 || trace.dated;
        const { removed, restored } = reconcileLink(
          s.kind,
          serverId,
          userId,
          trace,
          opts.removeMissing === true,
        );
        // The queue is rebuilt: what this run did not queue is gone (the admin's ignored stay).
        for (const row of app
          .select({ itemId: mediaUnmatched.itemId, ignoredAt: mediaUnmatched.ignoredAt })
          .from(mediaUnmatched)
          .where(and(eq(mediaUnmatched.serverId, serverId), eq(mediaUnmatched.userId, userId)))
          .all()) {
          if (trace.queued.has(row.itemId) || row.ignoredAt !== null) continue;
          app
            .delete(mediaUnmatched)
            .where(
              and(
                eq(mediaUnmatched.serverId, serverId),
                eq(mediaUnmatched.userId, userId),
                eq(mediaUnmatched.itemId, row.itemId),
              ),
            )
            .run();
        }
        const unmatched = app
          .select({ itemId: mediaUnmatched.itemId })
          .from(mediaUnmatched)
          .where(
            and(
              eq(mediaUnmatched.serverId, serverId),
              eq(mediaUnmatched.userId, userId),
              isNull(mediaUnmatched.ignoredAt),
            ),
          )
          .all().length;
        app
          .update(mediaLinks)
          .set({
            lastReimport: JSON.stringify({
              added: r.created + restored,
              removed,
              unmatched,
              incomplete,
            }),
          })
          .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
          .run();
        nowCache.delete(userId);
      } catch (e) {
        log(`Reading ${l.remoteName} again failed: ${(e as Error).message}`);
        app
          .update(mediaLinks)
          .set({
            ...before,
            // Nothing was read, so nothing was removed; the card says so.
            lastReimport: JSON.stringify({
              added: 0,
              removed: 0,
              unmatched: 0,
              incomplete: true,
            }),
          })
          .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
          .run();
      } finally {
        reimportingLinks.delete(key);
      }
    })();
    return { servers: list(), done };
  }

  /**
   * Makes this link's viewings match the run: tags what it produced, brings back what an earlier
   * import again removed and this run produces again, and removes what it no longer produces (see
   * `viewingsToRemove`). What it removes is remembered on the link, apart from the person's own
   * deletes, which always win. Returns how many were removed and how many came back.
   */
  function reconcileLink(
    kind: MediaKind,
    serverId: string,
    userId: string,
    trace: ImportTrace,
    removeMissing: boolean,
  ) {
    // The run's own viewings are this server's from now on, however they were first recorded.
    for (const ids of chunks([...trace.produced], WRITE_BATCH)) {
      app
        .update(watchEvents)
        .set({ sourceRef: serverId })
        .where(
          and(
            eq(watchEvents.userId, userId),
            inArray(watchEvents.id, ids),
            isNull(watchEvents.sourceRef),
          ),
        )
        .run();
    }
    // What an earlier run removed, as long as it is still deleted at that moment: a viewing the
    // person brought back and deleted again is theirs.
    const before = JSON.parse(linkOf(serverId, userId)?.reimportRemoved ?? "{}") as Record<
      string,
      number
    >;
    const mine: Record<string, number> = {};
    for (const ids of chunks(Object.keys(before), WRITE_BATCH)) {
      for (const r of app
        .select({ id: watchEvents.id, deletedAt: watchEvents.deletedAt })
        .from(watchEvents)
        .where(and(eq(watchEvents.userId, userId), inArray(watchEvents.id, ids)))
        .all()) {
        if (r.deletedAt !== null && r.deletedAt === before[r.id]) mine[r.id] = r.deletedAt;
      }
    }
    const back = Object.keys(mine).filter((id) => trace.produced.has(id));
    for (const ids of chunks(back, WRITE_BATCH)) o.tracking.restoreEvents(userId, ids);
    for (const id of back) delete mine[id];

    // Tautulli's dating merges into what is stored, and a refused viewing or a TMDB or server
    // fault means the run was not the whole picture: nothing is taken away then. Nothing is taken
    // away either unless asked: a replaced file can show as unplayed on the server.
    let gone: string[] = [];
    if (removeMissing && !(trace.dated || trace.refused > 0 || trace.failed)) {
      gone = viewingsToRemove(
        app
          .select({
            id: watchEvents.id,
            item: watchEvents.itemId,
            source: watchEvents.source,
            sourceRef: watchEvents.sourceRef,
            precision: watchEvents.precision,
            deletedAt: watchEvents.deletedAt,
          })
          .from(watchEvents)
          .where(and(eq(watchEvents.userId, userId), eq(watchEvents.source, kind)))
          .all()
          .map((r) => ({
            id: r.id,
            item: r.item,
            source: r.source,
            sourceRef: r.sourceRef,
            exact: r.precision === "exact",
            deleted: r.deletedAt !== null,
          })),
        trace.produced,
        { covered: trace.covered, derived: trace.derived, dated: trace.datedItems },
        { kind, serverId },
      );
      for (const ids of chunks(gone, WRITE_BATCH)) {
        o.tracking.deleteEvents(userId, ids);
        for (const r of app
          .select({ id: watchEvents.id, deletedAt: watchEvents.deletedAt })
          .from(watchEvents)
          .where(and(eq(watchEvents.userId, userId), inArray(watchEvents.id, ids)))
          .all()) {
          if (r.deletedAt !== null) mine[r.id] = r.deletedAt;
        }
      }
    }
    app
      .update(mediaLinks)
      .set({ reimportRemoved: JSON.stringify(mine) })
      .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
      .run();
    return { removed: gone.length, restored: back.length };
  }

  /** What was remembered of these items for a person on a server: what the poll compares with. */
  function knownStates(serverId: string, userId: string, items: MediaItem[]) {
    const known = new Map<string, ItemState>();
    for (const part of chunks(
      items.map((i) => i.id),
      WRITE_BATCH,
    )) {
      for (const x of app
        .select()
        .from(mediaItemState)
        .where(
          and(
            eq(mediaItemState.serverId, serverId),
            eq(mediaItemState.userId, userId),
            inArray(mediaItemState.itemId, part),
          ),
        )
        .all()) {
        known.set(x.itemId, { playCount: x.playCount, lastPlayedAt: x.lastPlayedAt });
      }
    }
    return known;
  }

  /** What one linked user played since the last look. */
  async function pollLink(s: typeof mediaServers.$inferSelect, l: typeof mediaLinks.$inferSelect) {
    const started = o.now();
    const overlap = s.kind === "plex" ? OVERLAP_MS : START_DATED_OVERLAP_MS;
    // Read before asking Jellyfin, so a mark that arrives meanwhile waits for the next look.
    const marks = s.kind === "jellyfin" ? openMarks(app, s.id, l.userId, started) : [];
    const fetched = await fetchPlayed(s, l, (l.cursor ?? started) - overlap);
    // A mark that overrides an unfinished session keeps its old date: ask for the item itself.
    for (const m of marks) {
      if (!m.lifted || fetched.items.some((i) => jellyfinId(i.id) === m.itemId)) continue;
      const found = await readItem(s.id, l.userId, m.itemId);
      if (!found?.item.played) continue;
      fetched.items.push(found.item);
      for (const [id, x] of found.series) fetched.series.set(id, x);
    }
    const { series } = fetched;
    const known = knownStates(l.serverId, l.userId, fetched.items);
    // The server's history gives the viewings since, not the whole play count: add the new ones.
    const listed = fetched.plays
      ? fetched.items.map((i) => {
          const k = known.get(i.id);
          if (!k) return i;
          const newer = (fetched.plays?.get(i.id) ?? []).filter(
            (t) => k.lastPlayedAt === null || t > k.lastPlayedAt,
          ).length;
          return {
            ...i,
            playCount: k.playCount + newer,
            lastPlayedAt: Math.max(i.lastPlayedAt ?? 0, k.lastPlayedAt ?? 0) || null,
          };
        })
      : fetched.items;
    // Jellyfin can call an item played before the end: what is still playing waits.
    const playing = s.kind === "jellyfin" ? await stillOnScreen(s, l, listed) : new Set<string>();
    const items = listed.filter((i) => !playing.has(i.id));
    // A date inside a session the plugin reported: the session has decided, counted or not.
    const spans = s.kind === "jellyfin" ? sessionSpans(app, s.id, l.userId) : new Map();
    const open = items.filter((i) => !coveredBy(i.lastPlayedAt, spans.get(jellyfinId(i.id)) ?? []));
    // Many items dated within seconds since the last look: a bulk mark, undated (needs three in a run).
    const bulk = bulkMarked(
      open.filter((i) => {
        const k = known.get(i.id);
        return (
          !fetched.plays?.get(i.id)?.length &&
          (!k || k.lastPlayedAt === null || (i.lastPlayedAt ?? 0) > k.lastPlayedAt)
        );
      }),
    );
    const parts = mediaParts(open, series, {
      source: s.kind,
      serverId: s.id,
      userId: l.userId,
      known,
      bulk,
    });
    const r = await record(s.id, l.userId, s.kind, parts);
    remember(s.id, l.userId, items);
    // What a mark led to is noted, so unmarking it soon after can undo it.
    const created = new Set(r.createdIds);
    for (const m of marks) {
      const item = items.find((i) => jellyfinId(i.id) === m.itemId);
      if (!item) continue;
      const events = parts.find((p) => p.itemId === item.id)?.events ?? [];
      const viewings = events.map((e) => e.id).filter((id) => created.has(id));
      noteMark(app, s.id, m.id, viewings, started);
    }
    app
      .update(mediaLinks)
      .set({ cursor: started })
      .where(and(eq(mediaLinks.serverId, l.serverId), eq(mediaLinks.userId, l.userId)))
      .run();
    return r.created;
  }

  /** Items the plugin lists as playing and Jellyfin's own list of sessions agrees on. */
  async function stillOnScreen(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
    items: MediaItem[],
  ) {
    const listed = playingItems(app, s.id, l.remoteUserId, o.now());
    if (!items.some((i) => listed.has(jellyfinId(i.id)))) return new Set<string>();
    const now = await call(conn(s), "/Sessions", sessions, { list: true });
    const user = jellyfinId(l.remoteUserId);
    const shown = new Set(
      now.flatMap((x) =>
        x.NowPlayingItem && jellyfinId(x.UserId ?? "") === user
          ? [jellyfinId(x.NowPlayingItem.Id)]
          : [],
      ),
    );
    return new Set(
      items
        .filter((i) => listed.has(jellyfinId(i.id)) && shown.has(jellyfinId(i.id)))
        .map((i) => i.id),
    );
  }

  /** One item as the server has it now for a person; null when it is gone. */
  async function readItem(serverId: string, userId: string, itemId: string) {
    const s = server(serverId);
    const l = linkOf(serverId, userId);
    if (!s || !l) return null;
    const c = conn(s);
    const page = await call(
      c,
      itemsPath(s.kind, l.remoteUserId, {
        ids: itemId,
        fields: "ProviderIds",
        enableUserData: "true",
      }),
      itemPage,
      { list: true },
    );
    const raw = page.Items.find((r) => jellyfinId(r.Id) === itemId);
    const item = raw ? toMediaItem(raw) : null;
    if (!item) return null;
    return { item, series: await seriesOf(c, s.kind, l.remoteUserId, [item]) };
  }

  /** Servers connected before their ID was kept get it at the next poll. */
  async function learnId(s: typeof mediaServers.$inferSelect) {
    const info = await call(conn(s), "/System/Info/Public", systemInfo).catch(() => null);
    if (!info?.Id) return;
    app
      .update(mediaServers)
      .set({ machineId: s.kind === "jellyfin" ? jellyfinId(info.Id) : info.Id })
      .where(eq(mediaServers.id, s.id))
      .run();
  }

  /**
   * The five-minute poll. A link whose history has not come in (it failed, or the process stopped)
   * gets its import now; a server that cannot be reached is skipped for the rest of the round.
   */
  async function poll(onlyServer?: string, opts: { importsToo?: boolean } = {}) {
    let created = 0;
    const down = new Set<string>();
    const links = app.select().from(mediaLinks);
    for (const l of onlyServer
      ? links.where(eq(mediaLinks.serverId, onlyServer)).all()
      : links.all()) {
      const s = server(l.serverId);
      if (!s || down.has(s.id)) continue;
      try {
        if (l.importedAt === null) {
          // A first import that keeps failing is the scheduled poll's to retry, not a webhook's:
          // a chatty or leaked webhook must not restart a full history fetch every few seconds.
          if (opts.importsToo === false || reimporting.has(s.id)) continue;
          created += (await importHistory(s.id, l.userId))?.created ?? 0;
          continue;
        }
        await exclusive(s.id, l.userId, async () => {
          created += await pollLink(s, l);
        });
        outcome(l, null);
        if (s.kind !== "plex" && s.machineId === null) await learnId(s);
      } catch (e) {
        if (l.importedAt !== null) outcome(l, (e as Error).message);
        if (e instanceof MediaFail && e.code === "unreachable") down.add(s.id);
        log(`Polling ${s.name} failed: ${(e as Error).message}`);
      }
    }
    return created;
  }

  const plexServer = (id: string) => {
    const s = server(id);
    if (s?.kind !== "plex") throw new MediaFail("not_found", "No such Plex server");
    return s;
  };

  /** Starts Plex's sign-in for a person: they approve the code on app.plex.tv. */
  async function plexPin(serverId: string, userId: string) {
    const s = plexServer(serverId);
    const r = await plexPinStart(plexRequest, pinClientId(s.id, userId), PRODUCT_NAME);
    pins.set(`${s.id}:${userId}`, { pinId: r.pinId, expiresAt: o.now() + PIN_TTL_MS });
    return r;
  }

  /**
   * Whether the person approved: then their account, and its own token to this server, are saved
   * and their history comes in. False while they have not; refused when the account cannot open
   * this server.
   */
  async function plexPinCheck(serverId: string, userId: string, pinId: number) {
    const s = plexServer(serverId);
    const open = pins.get(`${s.id}:${userId}`);
    if (!open || open.pinId !== pinId || open.expiresAt < o.now()) {
      throw new MediaFail("not_found", "No such sign-in");
    }
    const cid = pinClientId(s.id, userId);
    const token = await plexPinToken(plexRequest, cid, pinId);
    if (!token) return false;
    pins.delete(`${s.id}:${userId}`);
    const account = await plexAccount(plexRequest, token, cid);
    const before = linkOf(s.id, userId);
    if (before?.remoteUserId === account.id && before.sealed) return true;
    const serverToken = s.machineId
      ? await plexServerToken(plexRequest, token, cid, s.machineId)
      : null;
    if (!serverToken) {
      throw new MediaFail("not_found", "That Plex account cannot open this server");
    }
    saveLink(serverId, userId, account, serverToken);
    return true;
  }

  /**
   * Sign-in attempts, kept for the window: per person and server (`me:server:user`), and per
   * username on a server (`name:server:username`).
   */
  const signInTries = new Map<string, number[]>();
  const recentTries = (key: string) =>
    (signInTries.get(key) ?? []).filter((t) => o.now() - t < SIGN_IN_WINDOW_MS);
  /** Takes back one attempt that did not test a password. */
  const untry = (key: string, at: number) => {
    const list = signInTries.get(key) ?? [];
    const i = list.indexOf(at);
    if (i >= 0) signInTries.set(key, [...list.slice(0, i), ...list.slice(i + 1)]);
  };

  /**
   * Who this instance is to Jellyfin or Emby when a person signs in: one device per person and
   * server, so signing in again replaces the device rather than adding one. A token only to log
   * that session out again.
   */
  const deviceAuth = (
    kind: MediaKind,
    serverId: string,
    userId: string,
    token?: string,
  ): Record<string, string> => {
    const fields = [
      `Client="${PRODUCT_NAME}"`,
      `Device="${PRODUCT_NAME} server"`,
      `DeviceId="${pinClientId(serverId, userId)}"`,
      `Version="1"`,
      ...(token ? [`Token="${token}"`] : []),
    ].join(", ");
    return kind === "jellyfin"
      ? { authorization: `MediaBrowser ${fields}` }
      : { "x-emby-authorization": `Emby ${fields}`, ...(token ? { "x-emby-token": token } : {}) };
  };

  /**
   * A person links themselves to their own Jellyfin or Emby user by signing in there once (ADR
   * 0007). Only the user's ID and name are kept: the password is passed through and forgotten, and
   * the session the sign-in opens is logged out at once, since the server's key already reads that
   * user's history. Sign-ins are limited per person and server, and wrong passwords per username
   * there, whoever types them; an unknown user and a wrong password get the same answer.
   */
  async function signIn(serverId: string, userId: string, username: string, password: string) {
    const { server: s, remote } = await authenticateByName(serverId, userId, username, password);
    // Already linked to this very user: nothing to bring in again.
    if (linkOf(s.id, userId)?.remoteUserId === remote.id) return list();
    return saveLink(s.id, userId, remote, null);
  }

  /**
   * The check behind signIn, for whoever needs to know that a password is right: Jellyfin's or
   * Emby's own answer, with its tries limits and the session logged out at once. `who` is the
   * person typing (their account ID, or the name for someone not signed in), for the per-person limit.
   */
  async function authenticateByName(
    serverId: string,
    who: string,
    username: string,
    password: string,
  ) {
    const s = server(serverId);
    if (!s || s.kind === "plex")
      throw new MediaFail("not_found", "No such Jellyfin or Emby server");
    const userId = who;
    const mineKey = `me:${s.id}:${userId}`;
    const nameKey = `name:${s.id}:${username.toLowerCase()}`;
    const limits = [
      [mineKey, SIGN_IN_TRIES],
      [nameKey, SIGN_IN_NAME_TRIES],
    ] as const;
    const full = limits.flatMap(([key, max]) => {
      const recent = recentTries(key);
      return recent.length >= max ? [(recent[0] ?? o.now()) + SIGN_IN_WINDOW_MS - o.now()] : [];
    });
    if (full.length) {
      throw new MediaFail("too_many_attempts", "Too many wrong passwords; try again later", {
        retryAfter: Math.max(1, Math.ceil(Math.max(...full) / 1000)),
      });
    }
    // Each attempt is written down before the call, so parallel guesses all count. A success
    // never wipes the person's count: signing in as yourself must not buy more guesses.
    const at = o.now();
    for (const [key] of limits) signInTries.set(key, [...recentTries(key), at]);
    /** A server that is down or answers oddly tested no password: the attempt does not count. */
    const notCounted = () => {
      for (const [key] of limits) untry(key, at);
    };

    let r: { status: number; text: string };
    try {
      r = await send(
        `${s.url}/Users/AuthenticateByName`,
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            ...deviceAuth(s.kind, s.id, userId),
          },
          body: JSON.stringify({ Username: username, Pw: password }),
          timeoutMs: 10_000,
          maxBytes: USERS_MAX_BYTES,
        },
        policy,
      );
    } catch (e) {
      notCounted();
      throw new MediaFail(
        "unreachable",
        e instanceof OutgoingBlocked
          ? "That address cannot be reached from this server"
          : "The server could not be reached",
      );
    }
    if (r.status === 401 || r.status === 403) {
      throw new MediaFail("wrong_credentials", "Wrong username or password");
    }
    let body: unknown = null;
    try {
      if (r.status < 400) body = JSON.parse(r.text);
    } catch {}
    // Nothing keeps the session: it is closed first, whatever happens with the link.
    const token = sessionToken.safeParse(body).data?.AccessToken;
    if (token) {
      await send(
        `${s.url}/Sessions/Logout`,
        {
          method: "POST",
          headers: { ...deviceAuth(s.kind, s.id, userId, token) },
          timeoutMs: 10_000,
        },
        policy,
      ).catch(() => log(`Closing the sign-in session on ${s.name} failed`));
    }
    const got = signedIn.safeParse(body);
    if (!got.success) {
      notCounted();
      throw new MediaFail(
        "rejected",
        r.status >= 400
          ? `The server answered ${r.status}`
          : "The server gave something unexpected",
      );
    }
    // The password was right: that username's failed tries end, as they do on the server.
    signInTries.delete(nameKey);
    const remote = { id: got.data.User.Id, name: got.data.User.Name || username };
    return { server: s, remote };
  }

  /** What the last import again did, for the person's own card. */
  function reportOf(userId: string, serverId: string) {
    const raw = linkOf(serverId, userId)?.lastReimport;
    if (!raw) return null;
    try {
      return reimportReport.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  /**
   * Every server for the person: Plex ones they can link to themselves, Jellyfin and Emby ones they
   * can sign in to (ADR 0007), and for each whether they are linked and write back.
   */
  function mine(userId: string) {
    return list().map((s) => {
      const l = s.links.find((x) => x.userId === userId);
      return {
        id: s.id,
        kind: s.kind,
        name: s.name,
        link: l
          ? {
              remoteName: l.remoteName,
              importedAt: l.importedAt,
              error: l.lastError,
              writeBack: l.writeBack,
              canWriteBack: l.canWriteBack,
              reimport: reportOf(userId, s.id),
            }
          : null,
      };
    });
  }

  function unmatched() {
    return app
      .select({
        serverId: mediaUnmatched.serverId,
        userId: mediaUnmatched.userId,
        userName: user.name,
        itemId: mediaUnmatched.itemId,
        label: mediaUnmatched.label,
        reason: mediaUnmatched.reason,
        seenAt: mediaUnmatched.seenAt,
        raw: mediaUnmatched.raw,
      })
      .from(mediaUnmatched)
      .innerJoin(user, eq(user.id, mediaUnmatched.userId))
      .where(isNull(mediaUnmatched.ignoredAt))
      .all()
      .map(({ raw, ...row }) => {
        const part = (raw as Queued).part;
        return {
          ...row,
          kind: part.kind,
          // What to search for when choosing by hand: the film, or the series of an episode.
          // An episode without a series cannot be given one here.
          search: part.lookup
            ? { title: part.lookup.title ?? "", year: part.lookup.year ?? null }
            : null,
        };
      });
  }

  /**
   * The admin chose the title for a queued item. The choice is kept for its film or
   * series on this server, and every queued item under it, of everyone, is matched again with it.
   * An episode the chosen series does not have stays in the queue.
   */
  async function pick(serverId: string, userId: string, itemId: string, key: TitleKey) {
    const row = app
      .select()
      .from(mediaUnmatched)
      .where(
        and(
          eq(mediaUnmatched.serverId, serverId),
          eq(mediaUnmatched.userId, userId),
          eq(mediaUnmatched.itemId, itemId),
        ),
      )
      .get();
    const s = server(serverId);
    if (!row || !s) throw new MediaFail("not_found", "Not in the queue");
    const part = (row.raw as Queued).part;
    if (!part.lookup) throw new MediaFail("invalid", "This item has no film or series to choose");
    if (!key.startsWith(`${part.kind}:`)) {
      throw new MediaFail("invalid", part.kind === "movie" ? "Choose a film" : "Choose a series");
    }
    const known = await o.catalog.ensure(key).catch(() => undefined);
    if (!known) throw new MediaFail("not_found", "Unknown title");
    const ref = part.lookup.ref;
    app
      .insert(mediaMatches)
      .values({ serverId, ref, titleKey: key, chosenAt: o.now() })
      .onConflictDoUpdate({
        target: [mediaMatches.serverId, mediaMatches.ref],
        set: { titleKey: key, chosenAt: o.now() },
      })
      .run();
    index.chosen(serverId, ref, key);

    const waiting = app
      .select()
      .from(mediaUnmatched)
      .where(and(eq(mediaUnmatched.serverId, serverId), isNull(mediaUnmatched.ignoredAt)))
      .all()
      .filter((r) => (r.raw as Queued).part.lookup?.ref === ref);
    const byUser = new Map<string, MediaPart[]>();
    for (const r of waiting) {
      byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), (r.raw as Queued).part]);
    }
    for (const [u, parts] of byUser) {
      // Skipped while a poll or import runs for this person: the choice is kept, and the item
      // leaves the queue with the next "Try again".
      await exclusive(serverId, u, async () => {
        await record(serverId, u, s.kind, parts);
      });
    }
    return unmatched();
  }

  function ignore(serverId: string, userId: string, itemId: string) {
    app
      .update(mediaUnmatched)
      .set({ ignoredAt: o.now() })
      .where(
        and(
          eq(mediaUnmatched.serverId, serverId),
          eq(mediaUnmatched.userId, userId),
          eq(mediaUnmatched.itemId, itemId),
        ),
      )
      .run();
    return unmatched();
  }

  /**
   * Tries the queue again (after the catalog caught up, or the matcher improved), with the exact
   * viewings that wait there, so nothing is added twice.
   */
  async function retry() {
    const rows = app.select().from(mediaUnmatched).where(isNull(mediaUnmatched.ignoredAt)).all();
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = `${r.serverId}:${r.userId}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    for (const group of groups.values()) {
      const first = group[0];
      const s = first ? server(first.serverId) : undefined;
      if (!first || !s) continue;
      try {
        await exclusive(s.id, first.userId, async () => {
          await record(
            s.id,
            first.userId,
            s.kind,
            group.map((g) => (g.raw as Queued).part),
          );
        });
      } catch (e) {
        log(`Matching the queue again failed: ${(e as Error).message}`);
      }
    }
    return unmatched();
  }

  /** One link's resume points and sessions, as items with where playback stands. */
  async function fetchNow(s: typeof mediaServers.$inferSelect, l: typeof mediaLinks.$inferSelect) {
    if (s.kind === "plex") {
      const owner = keyOf(s);
      const account = plexAccountOf(l.remoteUserId);
      return plexNow(plexRequest, {
        url: s.url,
        // An account linked by its ID has no token of its own: no On Deck, only Now playing.
        token: account !== null ? null : l.sealed ? decrypt(o.secretKey, l.sealed) : owner,
        ownerToken: owner,
        clientId: clientId(s.id),
        account: account ?? l.remoteUserId,
      });
    }
    const c = conn(s);
    const deck = await call(
      c,
      itemsPath(s.kind, l.remoteUserId, {
        recursive: "true",
        filters: "IsResumable",
        includeItemTypes: "Movie,Episode",
        fields: "ProviderIds",
        enableUserData: "true",
        sortBy: "DatePlayed",
        sortOrder: "Descending",
        limit: String(NOW_MAX),
      }),
      itemPage,
      { list: true },
    );
    // Each session carries the client's whole device profile: a few of them are well over a
    // short answer's cap.
    const live = await call(c, "/Sessions?activeWithinSeconds=120", sessions, {
      list: true,
    }).catch(() => []);
    const resume = deck.Items.flatMap((r) => {
      const it = toMediaItem(r);
      const progress = share(r.UserData?.PlaybackPositionTicks, r.RunTimeTicks);
      return it && progress ? [{ item: it, progress }] : [];
    });
    const playing = live.flatMap((x) => {
      const r = x.NowPlayingItem;
      const it = r && x.UserId === l.remoteUserId ? toMediaItem(r) : null;
      return it ? [{ item: it, progress: share(x.PlayState?.PositionTicks, r?.RunTimeTicks) }] : [];
    });
    const series = await seriesOf(c, s.kind, l.remoteUserId, [
      ...resume.map((x) => x.item),
      ...playing.map((x) => x.item),
    ]);
    return { resume, playing, series };
  }

  /**
   * Continue watching and Now playing for a person (phase 5): what they stopped halfway
   * and what plays now on each server they are linked to, matched like their viewings. Asked for
   * when Up Next opens and kept a minute; a server that does not answer just adds nothing.
   */
  function now(userId: string): Promise<NowEntry[]> {
    const hit = nowCache.get(userId);
    if (hit && o.now() - hit.at < NOW_TTL_MS) return hit.value;
    const value = (async () => {
      const links = app.select().from(mediaLinks).where(eq(mediaLinks.userId, userId)).all();
      const out: NowEntry[] = [];
      for (const l of links) {
        const s = server(l.serverId);
        if (!s || !l.importedAt) continue;
        try {
          const got = await fetchNow(s, l);
          const rows = [
            ...got.playing.map((x) => ({ ...x, playing: true })),
            ...got.resume.slice(0, NOW_MAX).map((x) => ({ ...x, playing: false })),
          ];
          const parts: MediaPart[] = rows.map((x) => {
            const part = mediaPartOf(x.item, got.series, s.id);
            const ref = part.lookup?.ref ?? `media:${s.id}:item:${x.item.id}`;
            // One stand-in viewing, so the episode is asked for like any other.
            return {
              ...part,
              events: [
                {
                  id: `now:${x.item.id}`,
                  ref,
                  watchedAt: null,
                  precision: "unknown" as const,
                  ...(part.episode ? { episode: part.episode } : {}),
                },
              ],
            };
          });
          const { matches, answers } = await matchParts(s.id, parts);
          parts.forEach((p, i) => {
            const row = rows[i];
            if (!row || !p.lookup || partOutcome(p, matches, answers) !== null) return;
            const key = matches.get(p.lookup.ref) as TitleKey;
            out.push({
              titleKey: key,
              episodeId: p.episode ? (answers.get(episodeAnswerKey(key, p.episode)) ?? null) : null,
              season: p.episode?.season ?? null,
              number: p.episode?.number ?? null,
              progress: row.progress,
              playing: row.playing,
              server: s.name,
            });
          });
        } catch (e) {
          log(`Continue watching from ${s.name} failed: ${(e as Error).message}`);
        }
      }
      // What plays now is not also listed as one to continue, and each item is listed once.
      const live = new Set(out.filter((x) => x.playing).map((x) => `${x.titleKey}:${x.episodeId}`));
      const seen = new Set<string>();
      return out.filter((x) => {
        const k = `${x.titleKey}:${x.episodeId}`;
        if (!x.playing && live.has(k)) return false;
        if (seen.has(`${x.playing}:${k}`)) return false;
        seen.add(`${x.playing}:${k}`);
        return true;
      });
    })();
    nowCache.set(userId, { at: o.now(), value });
    value.catch(() => nowCache.delete(userId));
    return value;
  }

  /**
   * The webhook (ADR 0007, ADR 0008): a secret address per server. What is posted to it is never
   * read or trusted; a call only makes the poll for that server run now, which asks the server
   * itself what was played. So any template of the Jellyfin, Emby or Plex webhook works.
   */
  const hookSecret = (s: typeof mediaServers.$inferSelect) =>
    s.hookSealed ? decrypt(o.secretKey, s.hookSealed) : null;
  /** In a call from outside: a secret that cannot be read (a restore without the key) is no secret. */
  const readableHookSecret = (s: typeof mediaServers.$inferSelect) => {
    try {
      return hookSecret(s);
    } catch {
      return null;
    }
  };

  function webhook(serverId: string) {
    const s = server(serverId);
    if (!s) throw new MediaFail("not_found", "No such server");
    return hookSecret(s);
  }

  /** Turns the webhook on with a new secret (the old address stops working), or off. */
  function setWebhook(serverId: string, on: boolean) {
    if (!server(serverId)) throw new MediaFail("not_found", "No such server");
    const secret = on ? randomBytes(24).toString("base64url") : null;
    app
      .update(mediaServers)
      .set({ hookSealed: secret === null ? null : encrypt(o.secretKey, secret) })
      .where(eq(mediaServers.id, serverId))
      .run();
    return secret;
  }

  /** A call to the webhook address: true when the secret is right, and the poll is on its way. */
  function nudge(serverId: string, secret: string) {
    const s = server(serverId);
    const want = s ? readableHookSecret(s) : null;
    const digest = (v: string) => createHash("sha256").update(v).digest();
    if (!s || !want || !timingSafeEqual(digest(want), digest(secret))) return false;
    o.onNudge?.(s.id);
    return true;
  }

  /**
   * Write back (ADR 0007, ADR 0008): what a person marks in the app is marked played on the media
   * servers they turned it on for, and an undo that leaves no viewing marks it unplayed. Each film
   * or episode is one job that works from state, not from a list of changes: when it runs it
   * compares what the app says now with what the server says now and writes only the difference,
   * so a retry, a quick undo or a restart never writes twice or writes something stale.
   */
  const itemCache = new Map<string, string>();
  /** Episode lists of a season (Jellyfin, Emby) or a show (Plex), for marking a season in a row. */
  const listCache = new Map<string, { at: number; items: ServerEpisode[] }>();
  const LIST_TTL_MS = 60_000;
  /** Plex sets the last-viewed time itself; its clock may run a little ahead of ours. */
  const PLEX_SLACK_MS = 2 * 60_000;
  const names = createNames(o.dbs.catalogDb, () => [...o.catalog.languages(), "en-US"]);

  /** Whether the person is linked to any server whose history has come in. */
  function linkedServers(userId: string) {
    return app
      .select({ name: mediaServers.name })
      .from(mediaLinks)
      .innerJoin(mediaServers, eq(mediaServers.id, mediaLinks.serverId))
      .where(and(eq(mediaLinks.userId, userId), isNotNull(mediaLinks.importedAt)))
      .all()
      .map((r) => r.name);
  }

  /**
   * An import the person chose to send to their media servers (ADR 0007): each film or episode
   * once, on every server they are linked to. The usual rules hold: what is played there already
   * is left alone.
   */
  function markOnServers(
    userId: string,
    items: { titleKey: TitleKey; episodeId: number | null }[],
  ) {
    if (!o.queueWriteBack || linkedServers(userId).length === 0) return 0;
    const seen = new Set<string>();
    for (const it of items) {
      const k = `${it.titleKey}:${it.episodeId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      o.queueWriteBack(userId, it.titleKey, it.episodeId, { all: true });
    }
    return seen.size;
  }

  /** Who wants their marks written back, so nothing is queued for anyone else. */
  function wantsWriteBack(userId: string) {
    return (
      app
        .select({ serverId: mediaLinks.serverId })
        .from(mediaLinks)
        .where(and(eq(mediaLinks.userId, userId), eq(mediaLinks.writeBack, true)))
        .get() !== undefined
    );
  }

  /** The admin's starting value for people who link from now on; existing links stay as they are. */
  function setLinkDefaults(serverId: string, defaults: { writeBack: boolean }) {
    const hit = app
      .update(mediaServers)
      .set({ writeBackDefault: defaults.writeBack })
      .where(eq(mediaServers.id, serverId))
      .returning({ id: mediaServers.id })
      .get();
    if (!hit) throw new MediaFail("not_found", "No such server");
    return list();
  }

  /** Where people open this server; null for the address the app uses. */
  function setOpenUrl(serverId: string, value: string | null) {
    const s = server(serverId);
    if (!s || s.kind === "plex") throw new MediaFail("not_found", "No such server");
    const openUrl = value ? cleanOpenUrl(value) : null;
    if (value && !openUrl) throw new MediaFail("invalid", "That is not a web address");
    app.update(mediaServers).set({ openUrl }).where(eq(mediaServers.id, serverId)).run();
    return list();
  }

  /**
   * Where a title opens on each server this person can see it on. An episode opens itself when the
   * server finds it quickly, else its series.
   */
  async function places(userId: string, key: TitleKey, episodeId: number | null) {
    const rows = app
      .select({
        server: mediaServers,
        link: mediaLinks,
        itemId: mediaIndexItems.itemId,
        seasons: mediaIndexAccess.seasons,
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
      .innerJoin(
        mediaLinks,
        and(
          eq(mediaLinks.serverId, mediaIndexAccess.serverId),
          eq(mediaLinks.userId, mediaIndexAccess.userId),
        ),
      )
      .where(and(eq(mediaIndexAccess.userId, userId), eq(mediaIndexItems.titleKey, key)))
      .all();
    const ep = episodeId === null ? undefined : episodeOf(episodeId);
    // One place per server. With several copies of a series, the one that has the season.
    const perServer = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const had = perServer.get(r.server.id);
      if (!had || (ep && !had.seasons.includes(ep.season) && r.seasons.includes(ep.season))) {
        perServer.set(r.server.id, r);
      }
    }
    const found = await Promise.all(
      [...perServer.values()].map(async ({ server: s, link: l, itemId, seasons }) => {
        const base = openBase(s.openUrl, s.url);
        // An episode the catalog no longer has is not known to be there.
        const has = ep ? seasons.includes(ep.season) : episodeId === null;
        const usable = s.kind === "plex" ? s.machineId !== null : base !== null;
        const exact = ep && has && usable ? await episodeItem(s, l, itemId, key, ep.id) : null;
        return {
          serverId: s.id,
          name: s.name,
          kind: s.kind,
          url: openLink({ kind: s.kind, base, machineId: s.machineId, itemId: exact ?? itemId }),
          hasSeason: has,
        };
      }),
    );
    return found.sort((a, b) => Number(b.hasSeason) - Number(a.hasSeason));
  }

  /** The server's ID of an episode; null when it is not found, or not within a moment. */
  async function episodeItem(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
    seriesId: string,
    key: TitleKey,
    episodeId: number,
  ): Promise<string | null> {
    // The index knows the series, so it is not searched for by name, and an older ID is replaced.
    itemCache.set(`${s.id}:${l.remoteUserId}:${key}`, seriesId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => {
      timer = setTimeout(() => r(null), OPEN_WAIT_MS);
    });
    const find = async () => {
      if (s.kind !== "plex") return await locateOnJellyfin(s, l, key, episodeId);
      const token = l.sealed ? decrypt(o.secretKey, l.sealed) : keyOf(s);
      return await locateOnPlex(s, l, token, key, episodeId);
    };
    const look = find().then(
      (r) => r?.id ?? null,
      () => null,
    );
    try {
      return await Promise.race([look, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  function setWriteBack(serverId: string, userId: string, on: boolean) {
    const l = linkOf(serverId, userId);
    if (!l) throw new MediaFail("not_found", "Not linked to this server");
    if (on && !ownAccess(l.remoteUserId)) {
      throw new MediaFail(
        "own_sign_in_needed",
        "Write back needs your own Plex sign-in; this account was linked by the admin",
      );
    }
    const hit = app
      .update(mediaLinks)
      .set({ writeBack: on })
      .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
      .returning({ serverId: mediaLinks.serverId })
      .get();
    if (!hit) throw new MediaFail("not_found", "Not linked to this server");
    return mine(userId);
  }

  /** The film or series as the catalog knows it: names to search by, IDs to confirm with. */
  function factsOf(key: TitleKey) {
    const row = o.catalog.stored(key);
    if (!row) return null;
    const name = names.titleNames([key]).get(key)?.title;
    return {
      kind: row.kind,
      terms: [...new Set([name, row.originalTitle].filter((x): x is string => Boolean(x)))],
      ids: {
        tmdb: String(row.tmdbId),
        ...(row.imdbId ? { imdb: row.imdbId } : {}),
        ...(row.tvdbId ? { tvdb: String(row.tvdbId) } : {}),
      } as Record<string, string>,
    };
  }

  /** Whether a server's provider IDs name the same title: any one ID that agrees is enough. */
  const sameTitle = (theirs: Record<string, string>, ours: Record<string, string>) =>
    Object.entries(theirs).some(([k, v]) => ours[k.toLowerCase()] === v.trim());

  /**
   * An episode on the server is the one we mean when its season and number agree, unless the
   * server names a different TMDB episode (a server that orders episodes another way).
   */
  const sameEpisode = (
    e: ServerEpisode,
    want: { id: number; season: number; number: number },
  ): boolean => {
    if (e.season !== want.season || e.number !== want.number) return false;
    const tmdb = Object.entries(e.ids).find(([k]) => k.toLowerCase() === "tmdb")?.[1];
    return !tmdb || tmdb.trim() === String(want.id);
  };

  const episodeOf = (id: number) => {
    const r = o.dbs.catalogDb
      .select({ season: episodes.season, number: episodes.number })
      .from(episodes)
      .where(eq(episodes.id, id))
      .get();
    return r ? { id, ...r } : undefined;
  };

  const fresh = (key: string) => {
    const hit = listCache.get(key);
    return hit && o.now() - hit.at < LIST_TTL_MS ? hit.items : undefined;
  };
  const notFound = (e: unknown) => e instanceof MediaFail && e.status === 404;

  /** A film's or episode's ID and its state on a Jellyfin or Emby server; null when not there. */
  async function locateOnJellyfin(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
    key: TitleKey,
    episodeId: number | null,
    retried = false,
  ): Promise<ServerState | null> {
    const c = conn(s);
    const cacheKey = `${s.id}:${l.remoteUserId}:${key}`;
    let top = itemCache.get(cacheKey);
    if (!top) {
      const facts = factsOf(key);
      if (!facts) return null;
      for (const term of facts.terms) {
        const page = await call(
          c,
          itemsPath(s.kind, l.remoteUserId, {
            recursive: "true",
            includeItemTypes: facts.kind === "movie" ? "Movie" : "Series",
            searchTerm: term,
            fields: "ProviderIds",
            enableImages: "false",
            limit: "20",
          }),
          itemPage,
          { list: true },
        );
        top = page.Items.find((r) => sameTitle(ids(r.ProviderIds), facts.ids))?.Id;
        if (top) break;
      }
      if (!top) return null;
      itemCache.set(cacheKey, top);
    }
    let itemId = top;
    if (episodeId !== null) {
      const ep = episodeOf(episodeId);
      if (!ep) return null;
      const listKey = `${s.id}:${l.remoteUserId}:${top}:${ep.season}`;
      let list = fresh(listKey);
      if (!list) {
        // Emby has no index filter: ask for the season, pick the episode.
        const page = await call(
          c,
          itemsPath(s.kind, l.remoteUserId, {
            parentId: top,
            recursive: "true",
            includeItemTypes: "Episode",
            parentIndexNumber: String(ep.season),
            fields: "ProviderIds",
            enableImages: "false",
            enableUserData: "false",
          }),
          itemPage,
          { list: true },
        );
        list = page.Items.map((r) => ({
          id: r.Id,
          season: r.ParentIndexNumber ?? null,
          number: r.IndexNumber ?? null,
          ids: ids(r.ProviderIds),
        }));
        listCache.set(listKey, { at: o.now(), items: list });
      }
      let hit = list.find((e) => sameEpisode(e, ep));
      if (!hit && s.kind === "jellyfin" && list.length === 0) {
        // Jellyfin 10.11 can answer nothing for a series' children though the episodes exist:
        // look for the episode on its own, and trust only what says it belongs to this series.
        const fbKey = `${listKey}:${ep.number}`;
        let fb = fresh(fbKey);
        if (!fb) {
          const page = await call(
            c,
            itemsPath(s.kind, l.remoteUserId, {
              recursive: "true",
              includeItemTypes: "Episode",
              parentIndexNumber: String(ep.season),
              indexNumber: String(ep.number),
              limit: "50",
              fields: "ProviderIds",
              enableImages: "false",
              enableUserData: "false",
            }),
            itemPage,
            { list: true },
          );
          fb = page.Items.filter((r) => r.SeriesId === top).map((r) => ({
            id: r.Id,
            season: r.ParentIndexNumber ?? null,
            number: r.IndexNumber ?? null,
            ids: ids(r.ProviderIds),
          }));
          listCache.set(fbKey, { at: o.now(), items: fb });
        }
        hit = fb.find((e) => sameEpisode(e, ep));
      }
      if (!hit) return null;
      itemId = hit.id;
    }
    // The state now, never from a cache: it decides whether anything is written.
    const page = await call(
      c,
      itemsPath(s.kind, l.remoteUserId, { ids: itemId, enableUserData: "true" }),
      itemPage,
    );
    const r = page.Items[0];
    if (!r) {
      // Rescanned or removed: the remembered ID is gone. Look once more from the start.
      itemCache.delete(cacheKey);
      listCache.clear();
      return retried ? null : locateOnJellyfin(s, l, key, episodeId, true);
    }
    const last = r.UserData?.LastPlayedDate ? Date.parse(r.UserData.LastPlayedDate) : Number.NaN;
    return {
      id: r.Id,
      played: r.UserData?.Played === true,
      playCount: r.UserData?.PlayCount ?? 0,
      lastPlayedAt: Number.isFinite(last) && last > 0 ? last : null,
    };
  }

  /** The same on Plex, as the person's own account sees the library. */
  async function locateOnPlex(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
    token: string,
    key: TitleKey,
    episodeId: number | null,
    retried = false,
  ): Promise<ServerState | null> {
    const p = { url: s.url, token, clientId: clientId(s.id) };
    const cacheKey = `${s.id}:${l.remoteUserId}:${key}`;
    let top = itemCache.get(cacheKey);
    if (!top) {
      const facts = factsOf(key);
      if (!facts) return null;
      top =
        (await plexFind(plexRequest, {
          ...p,
          kind: facts.kind,
          terms: facts.terms,
          same: (theirs) => sameTitle(theirs, facts.ids),
        })) ?? undefined;
      if (!top) return null;
      itemCache.set(cacheKey, top);
    }
    let itemKey = top;
    if (episodeId !== null) {
      const ep = episodeOf(episodeId);
      if (!ep) return null;
      const listKey = `${s.id}:${l.remoteUserId}:${top}`;
      let list = fresh(listKey);
      if (!list) {
        try {
          list = await plexEpisodes(plexRequest, p, top);
        } catch (e) {
          if (!notFound(e) || retried) throw e;
          itemCache.delete(cacheKey);
          return locateOnPlex(s, l, token, key, episodeId, true);
        }
        listCache.set(listKey, { at: o.now(), items: list });
      }
      const hit = list.find((e) => sameEpisode(e, ep));
      if (!hit) return null;
      itemKey = hit.id;
    }
    try {
      return await plexState(plexRequest, p, itemKey);
    } catch (e) {
      if (!notFound(e) || retried) throw e;
      itemCache.delete(cacheKey);
      listCache.clear();
      return locateOnPlex(s, l, token, key, episodeId, true);
    }
  }

  function rememberState(
    serverId: string,
    userId: string,
    itemId: string,
    v: { playCount: number; lastPlayedAt: number | null },
  ) {
    app
      .insert(mediaItemState)
      .values({ serverId, userId, itemId, ...v })
      .onConflictDoUpdate({
        target: [mediaItemState.serverId, mediaItemState.userId, mediaItemState.itemId],
        set: v,
      })
      .run();
  }

  const knownState = (serverId: string, userId: string, itemId: string) =>
    app
      .select()
      .from(mediaItemState)
      .where(
        and(
          eq(mediaItemState.serverId, serverId),
          eq(mediaItemState.userId, userId),
          eq(mediaItemState.itemId, itemId),
        ),
      )
      .get();

  /** What the app says now: watched or not, and the latest dated viewing. */
  function appState(userId: string, key: TitleKey, episodeId: number | null) {
    const rows = app
      .select({ watchedAt: watchEvents.watchedAt })
      .from(watchEvents)
      .where(
        and(
          eq(watchEvents.userId, userId),
          eq(watchEvents.titleKey, key),
          episodeId === null ? isNull(watchEvents.episodeId) : eq(watchEvents.episodeId, episodeId),
          isNull(watchEvents.deletedAt),
        ),
      )
      .all();
    const dated = rows.flatMap((r) => (r.watchedAt === null ? [] : [r.watchedAt]));
    return { played: rows.length > 0, at: dated.length ? Math.max(...dated) : null };
  }

  /** Brings one film or episode on one server to what the app says. */
  async function syncOn(
    s: typeof mediaServers.$inferSelect,
    l: typeof mediaLinks.$inferSelect,
    key: TitleKey,
    episodeId: number | null,
    want: { played: boolean; at: number | null },
  ) {
    const plexToken =
      s.kind === "plex" ? (l.sealed ? decrypt(o.secretKey, l.sealed) : keyOf(s)) : null;
    const found =
      plexToken !== null
        ? await locateOnPlex(s, l, plexToken, key, episodeId)
        : await locateOnJellyfin(s, l, key, episodeId);
    if (!found) {
      log(`Write back: ${key}${episodeId ? ` episode ${episodeId}` : ""} is not on ${s.name}`);
      return;
    }
    const known = knownState(s.id, l.userId, found.id);
    if (want.played) {
      // Played there already (perhaps watched there and not polled yet): nothing to write, and the
      // poll must not add it as a second viewing of what the person just marked.
      if (found.played) {
        rememberState(s.id, l.userId, found.id, found);
        return;
      }
      if (plexToken !== null) {
        // Plex dates the mark itself: remember it a little ahead first, so a lost answer cannot
        // make the poll see a newer viewing than it knows.
        rememberState(s.id, l.userId, found.id, {
          playCount: found.playCount + 1,
          lastPlayedAt: o.now() + PLEX_SLACK_MS,
        });
        const p = { url: s.url, token: plexToken, clientId: clientId(s.id) };
        await plexScrobble(plexRequest, p, found.id, true);
        const after = await plexState(plexRequest, p, found.id).catch(() => null);
        if (after?.played) rememberState(s.id, l.userId, found.id, after);
        return;
      }
      if (s.kind === "jellyfin") noteWritten(app, s.id, l.userId, found.id, true, o.now());
      // Jellyfin and Emby take our date, so the state they will report is known in advance.
      const at = want.at ?? o.now();
      rememberState(s.id, l.userId, found.id, {
        playCount: found.playCount + 1,
        lastPlayedAt: at,
      });
      const data = await call(
        conn(s),
        playedPath(s.kind, l.remoteUserId, found.id, at),
        userItemData,
        {
          method: "POST",
        },
      );
      const last = data.LastPlayedDate ? Date.parse(data.LastPlayedDate) : Number.NaN;
      rememberState(s.id, l.userId, found.id, {
        playCount: data.PlayCount ?? found.playCount + 1,
        lastPlayedAt: Number.isFinite(last) ? last : at,
      });
      return;
    }
    if (!found.played) return;
    // A viewing there that the poll has not seen yet is real: leave it, the poll will bring it in.
    if (
      found.lastPlayedAt !== null &&
      (known?.lastPlayedAt == null || found.lastPlayedAt > known.lastPlayedAt)
    ) {
      return;
    }
    if (plexToken !== null) {
      const p = { url: s.url, token: plexToken, clientId: clientId(s.id) };
      await plexScrobble(plexRequest, p, found.id, false);
    } else {
      if (s.kind === "jellyfin") noteWritten(app, s.id, l.userId, found.id, false, o.now());
      await call(conn(s), playedPath(s.kind, l.remoteUserId, found.id, null), userItemData, {
        method: "DELETE",
      });
    }
    rememberState(s.id, l.userId, found.id, { playCount: 0, lastPlayedAt: null });
  }

  /**
   * The queued job for one film or episode of one person: on every server they turned write back
   * on for, make it played or unplayed as the app says now. A server that cannot be reached, or is
   * busy importing for this person, throws, so the job is tried again; working from state makes
   * that safe.
   */
  async function writeBack(
    userId: string,
    key: TitleKey,
    episodeId: number | null,
    opts: { all?: boolean } = {},
  ) {
    const want = appState(userId, key, episodeId);
    const links = app
      .select()
      .from(mediaLinks)
      .where(
        opts.all
          ? eq(mediaLinks.userId, userId)
          : and(eq(mediaLinks.userId, userId), eq(mediaLinks.writeBack, true)),
      )
      .all();
    // A server busy with this person (an import running) makes the job come back later, without
    // using up an attempt; the other servers are done first.
    let later: string | null = null;
    for (const l of links) {
      const s = server(l.serverId);
      // An account linked by its ID has no token of its own: nothing is written for it.
      if (!s || !ownAccess(l.remoteUserId)) continue;
      // Not imported yet: skipped, as before. Waiting here could reschedule for good when the
      // import never finishes (a revoked token, a server gone for weeks).
      if (!l.importedAt) continue;
      const ran = await exclusive(s.id, userId, () => syncOn(s, l, key, episodeId, want));
      if (!ran) later = `${s.name} is busy with this person; trying again later`;
    }
    if (later) throw new RescheduleJob(later, WRITE_BACK_RETRY_MS);
  }

  return {
    // For the Jellyfin plugin's events (ADR 0024).
    readItem,
    exclusive,
    recordParts: (serverId: string, userId: string, parts: MediaPart[]) =>
      record(serverId, userId, "jellyfin", parts),
    wake: (serverId: string) => o.onNudge?.(serverId),
    now,
    wantsWriteBack,
    linkedServers,
    markOnServers,
    setWriteBack,
    setLinkDefaults,
    setOpenUrl,
    places,
    writeBack,
    webhook,
    setWebhook,
    nudge,
    plexPin,
    plexPinCheck,
    signIn,
    authenticateByName,
    mine,
    list,
    connect,
    remove,
    users,
    link,
    unlink,
    importHistory,
    setTautulli,
    setJellystat,
    testJellystat,
    reimportJellystat,
    testTautulli,
    reimportTautulli,
    reimportLink,
    poll,
    look: index.look,
    lookNow: index.lookNow,
    library: index,
    unmatched,
    ignore,
    retry,
    pick,
  };
}

export type MediaServers = ReturnType<typeof createMediaServers>;

/** A film or episode in Continue watching or Now playing. */
export interface NowEntry {
  titleKey: TitleKey;
  episodeId: number | null;
  season: number | null;
  number: number | null;
  /** 0 to 1; null when the server does not say. */
  progress: number | null;
  playing: boolean;
  /** The media server's own name. */
  server: string;
}
