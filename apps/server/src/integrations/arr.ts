// Seerr, Sonarr and Radarr: connecting them, requests through Seerr, issue reports, and the
// status and library labels shown on posters.

import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import { mediaLinks, mediaServers, serverRequests, user } from "../db/schema/app.ts";
import { titles } from "../db/schema/catalog.ts";
import { checkUrl, OutgoingBlocked, type OutgoingPolicy, outgoing } from "../http/outgoing.ts";
import { decrypt, encrypt } from "../secret-key.ts";
import { deleteSetting, getSetting, setSetting } from "../settings.ts";
import { plexAccountOf } from "./mediaservers.ts";

/** The servers we can connect to. */
export type ArrKind = "seerr" | "sonarr" | "radarr";
const KINDS: ArrKind[] = ["seerr", "sonarr", "radarr"];
const key = (k: ArrKind) => `integration.${k}`;
/** Statuses are asked of the servers at most once a minute per title. */
const STATUS_TTL_MS = 60_000;
const USERS_TTL_MS = 10 * 60_000;
/** The whole library (for poster labels) is read at most every five minutes. */
const INDEX_TTL_MS = 5 * 60_000;
/** A library list is large: a few kB per title on Radarr. */
const LIST_MAX_BYTES = 32 * 1024 * 1024;
/**
 * Any other answer. A hundred requests on Seerr are about 200 kB, and a title comes with its whole
 * cast, so the usual 64 KB is too little.
 */
const ANSWER_MAX_BYTES = 8 * 1024 * 1024;
const SEERR_PAGE = 100;
const SEERR_MAX_PAGES = 100;

/** A poster's label: on the server, partly there (some episodes), or asked for. */
export type ServerLabel = "available" | "partial" | "requested";
const RANK: Record<ServerLabel, number> = { requested: 1, partial: 2, available: 3 };

/**
 * A refused or failed call to one of these servers; `code` becomes the problem code of the API answer.
 */
export class ArrFail extends Error {
  readonly code:
    | "not_connected"
    | "unreachable"
    | "rejected"
    | "invalid"
    | "no_account"
    | "not_allowed"
    | "conflict"
    | "not_on_server";
  constructor(code: ArrFail["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** Seerr's media states (Overseerr and Jellyseerr): 1 unknown … 5 available. */
const SEERR_STATUS: Record<number, "unknown" | "pending" | "processing" | "partial" | "available"> =
  { 1: "unknown", 2: "pending", 3: "processing", 4: "partial", 5: "available" };

/** Seerr's request states (MediaRequestStatus): 1 pending … 5 completed. */
const REQUEST_PENDING = 1;
const REQUEST_APPROVED = 2;
const REQUEST_DECLINED = 3;
const REQUEST_FAILED = 4;
const REQUEST_COMPLETED = 5;

/** Seerr's issue types (server/constants/issue.ts). */
export const ISSUE_TYPES = { video: 1, audio: 2, subtitles: 3, other: 4 } as const;
/** The issue types Seerr knows. */
export type IssueType = keyof typeof ISSUE_TYPES;

/** A season as Seerr knows it: on the server, partly there, asked for, or none of those. */
export interface SeasonState {
  number: number;
  name: string | null;
  episodeCount: number;
  state: "available" | "partial" | "requested" | "none";
}

/** A request on Seerr (or, without an own Seerr account, one made here). */
export interface RequestItem {
  /** Seerr's request ID; null for a request known only here. */
  id: number | null;
  titleKey: string;
  seasons: number[] | null;
  status: "pending" | "approved" | "available" | "declined" | "failed" | "requested";
  requestedAt: number;
  /** Seerr's display name of who asked (the admin's pending list only). */
  requestedBy: string | null;
}

/** GET /api/v1/movie/{id} and /api/v1/tv/{id} (MovieDetails, TvDetails), the parts read here. */
const seerrDetails = z.object({
  seasons: z
    .array(
      z.object({
        seasonNumber: z.number(),
        episodeCount: z.number().nullish(),
        name: z.string().nullish(),
      }),
    )
    .nullish(),
  mediaInfo: z
    .object({
      id: z.number().nullish(),
      status: z.number().nullish(),
      seasons: z
        .array(z.object({ seasonNumber: z.number(), status: z.number().nullish() }))
        .nullish(),
      requests: z
        .array(
          z.object({
            status: z.number().nullish(),
            is4k: z.boolean().nullish(),
            seasons: z.array(z.object({ seasonNumber: z.number() })).nullish(),
          }),
        )
        .nullish(),
    })
    .nullish(),
});

/** A MediaRequest, the parts read here (GET /api/v1/request/{id}, and each one in the list). */
const seerrRequest = z.object({
  id: z.number(),
  status: z.number(),
  type: z.string().nullish(),
  createdAt: z.string().nullish(),
  media: z
    .object({
      tmdbId: z.number().nullish(),
      mediaType: z.string().nullish(),
      status: z.number().nullish(),
    })
    .nullish(),
  seasons: z.array(z.object({ seasonNumber: z.number() })).nullish(),
  requestedBy: z.object({ displayName: z.string().nullish() }).nullish(),
});

/** GET /api/v1/request: a page of MediaRequest. */
const seerrRequests = z.object({ results: z.array(seerrRequest).nullish() });

/** A request's state as shown here, from Seerr's request state and its media's. */
function requestStatus(q: z.infer<typeof seerrRequest>): RequestItem["status"] {
  if (q.status === REQUEST_PENDING) return "pending";
  if (q.status === REQUEST_DECLINED) return "declined";
  if (q.status === REQUEST_FAILED) return "failed";
  if (q.status === REQUEST_COMPLETED || q.media?.status === 5) return "available";
  return "approved";
}

const requestSeasons = (q: z.infer<typeof seerrRequest>) =>
  (q.seasons ?? []).map((x) => x.seasonNumber).sort((a, b) => a - b);

/**
 * GET /api/v1/user: Seerr's users, the parts read here. `jellyfinUserId` is set for users from
 * Jellyfin and Emby, `plexId` (the plex.tv account ID) for users from Plex; both are shown to an
 * API key, which acts as Seerr's owner.
 */
const seerrUserList = z.object({
  results: z
    .array(
      z.object({
        id: z.number(),
        email: z.string().nullish(),
        jellyfinUserId: z.string().nullish(),
        plexId: z.union([z.number(), z.string()]).nullish(),
      }),
    )
    .nullish(),
});

/** Jellyfin's user IDs with or without dashes, in any case, as one form (Seerr stores them so). */
const guid = (id: string) => id.replaceAll("-", "").toLowerCase();

/** How many requests a list shows (one page is enough for a person or a queue). */
const REQUESTS_TAKE = 100;
/** How many stored Seerr requests "My requests" looks up at the same time. */
const SEERR_LOOKUPS_AT_ONCE = 5;

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const r = schema.safeParse(value);
  if (!r.success) throw new ArrFail("rejected", "Seerr gave an answer that could not be read");
  return r.data;
};

/**
 * A series' seasons from Seerr's TvDetails: Seerr's own season states first, then the seasons in
 * open requests (pending or approved, not 4K). Specials and seasons without episodes are left out,
 * as Seerr does when it requests "all".
 */
function seasonStates(m: z.infer<typeof seerrDetails>): SeasonState[] {
  const own = new Map((m.mediaInfo?.seasons ?? []).map((x) => [x.seasonNumber, x.status ?? 1]));
  const asked = new Set(
    (m.mediaInfo?.requests ?? [])
      .filter((r) => !r.is4k && (r.status === REQUEST_PENDING || r.status === REQUEST_APPROVED))
      .flatMap((r) => (r.seasons ?? []).map((x) => x.seasonNumber)),
  );
  return (m.seasons ?? [])
    .filter((x) => x.seasonNumber > 0 && (x.episodeCount ?? 0) > 0)
    .map((x) => {
      const s = own.get(x.seasonNumber);
      return {
        number: x.seasonNumber,
        name: x.name ?? null,
        episodeCount: x.episodeCount ?? 0,
        state:
          s === 5
            ? "available"
            : s === 4
              ? "partial"
              : s === 2 || s === 3 || asked.has(x.seasonNumber)
                ? "requested"
                : "none",
      };
    });
}

/** What Seerr and the library servers say about one title. */
export interface ServerStatus {
  seerr: {
    status: "unknown" | "pending" | "processing" | "partial" | "available" | null;
    requested: boolean;
    /** A series' seasons (specials and empty seasons left out); null for a film. */
    seasons: SeasonState[] | null;
  } | null;
  library: {
    kind: "sonarr" | "radarr";
    inLibrary: boolean;
    complete: boolean;
    downloading: boolean;
  } | null;
}

/**
 * Seerr, Sonarr and Radarr (phase 6), connected by the admin: request a title through
 * Seerr and see where it stands, and read from Sonarr or Radarr whether it is on the server or
 * downloading. The keys are sealed; every call goes out under the outgoing policy (engineering
 * §7.2). Seerr decides who may request what: requests go in as the person's own Seerr account when
 * it has the same confirmed e-mail address or the media server account they linked here; as the
 * key's owner only when the admin allows that.
 * Posters get labels from the servers' whole lists, and a request that reaches the server is
 * announced to whoever asked for it.
 */
export function createArr(o: {
  dbs: Databases;
  config: Config;
  secretKey: Buffer;
  now: () => number;
  send?: typeof outgoing;
}) {
  const app = o.dbs.appDb;
  const send = o.send ?? outgoing;
  const policy: OutgoingPolicy = {
    publicInstance: o.config.MODE === "public",
    allowLoopback: o.config.ALLOW_LOOPBACK_URLS,
  };
  const cache = new Map<string, { at: number; value: ServerStatus }>();
  let seerrUsers: {
    at: number;
    list: { id: number; email: string; jellyfin: string | null; plex: string | null }[];
  } | null = null;
  let index: { at: number; labels: Map<string, ServerLabel> } | null = null;
  let building: Promise<Map<string, ServerLabel>> | null = null;

  function conn(
    kind: ArrKind,
  ): { url: string; apiKey: string; shared?: boolean | undefined } | null {
    const sealed = getSetting<string>(app, key(kind));
    if (!sealed) return null;
    try {
      return JSON.parse(decrypt(o.secretKey, sealed)) as { url: string; apiKey: string };
    } catch {
      return null;
    }
  }

  async function call<T>(
    kind: ArrKind,
    path: string,
    init: { method?: string; body?: unknown; list?: boolean; asUser?: number | undefined } = {},
  ) {
    const c = conn(kind);
    if (!c) throw new ArrFail("not_connected", `${kind} is not connected`);
    let r: { status: number; text: string };
    try {
      r = await send(
        `${c.url}${path}`,
        {
          method: init.method ?? "GET",
          headers: {
            "x-api-key": c.apiKey,
            // Seerr acts as this user of its own, with their rights (server/middleware/auth.ts).
            ...(init.asUser !== undefined ? { "x-api-user": String(init.asUser) } : {}),
            accept: "application/json",
            ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
          },
          ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
          timeoutMs: init.list ? 30_000 : 8000,
          maxBytes: init.list ? LIST_MAX_BYTES : ANSWER_MAX_BYTES,
        },
        policy,
      );
    } catch (e) {
      throw new ArrFail(
        "unreachable",
        e instanceof OutgoingBlocked
          ? "That address cannot be reached from this server"
          : `${kind} could not be reached`,
      );
    }
    if (r.status === 403 && init.asUser !== undefined)
      throw new ArrFail("not_allowed", `${kind} does not allow this for your account`);
    if (r.status === 401 || r.status === 403)
      throw new ArrFail("rejected", "The API key was refused");
    if (r.status === 409) throw new ArrFail("conflict", `${kind} says this was already handled`);
    if (r.status >= 400) throw new ArrFail("rejected", `${kind} answered ${r.status}`);
    try {
      return (r.text ? JSON.parse(r.text) : null) as T;
    } catch {
      throw new ArrFail("rejected", `${kind} gave something that is not JSON`);
    }
  }

  function settings() {
    return Object.fromEntries(
      KINDS.map((k) => [
        k,
        {
          connected: conn(k) !== null,
          url: conn(k)?.url ?? null,
          shared: conn(k)?.shared === true,
        },
      ]),
    ) as Record<ArrKind, { connected: boolean; url: string | null; shared: boolean }>;
  }

  /** Saves a connection after it answers; with null, disconnects. */
  async function configure(
    kind: ArrKind,
    c: { url: string; apiKey: string; shared?: boolean | undefined } | null,
  ) {
    if (c === null) {
      deleteSetting(app, key(kind));
      cache.clear();
      index = null;
      return settings();
    }
    try {
      checkUrl(c.url);
    } catch (e) {
      throw new ArrFail("invalid", (e as Error).message);
    }
    const url = c.url.replace(/\/+$/, "");
    const before = getSetting<string>(app, key(kind));
    setSetting(
      app,
      key(kind),
      encrypt(
        o.secretKey,
        JSON.stringify({
          url,
          apiKey: c.apiKey,
          ...(kind === "seerr" ? { shared: c.shared === true } : {}),
        }),
      ),
      o.now(),
    );
    try {
      await call(kind, kind === "seerr" ? "/api/v1/status" : "/api/v3/system/status");
    } catch (e) {
      // A connection that does not answer is not kept.
      if (before) setSetting(app, key(kind), before, o.now());
      else deleteSetting(app, key(kind));
      throw e;
    }
    cache.clear();
    index = null;
    return settings();
  }

  /**
   * The person's own Seerr account: first by a confirmed e-mail address (an address nobody
   * confirmed could be someone else's, a Seerr admin's, say), then by the media server account
   * they linked here, which Seerr knows for the users it took from Jellyfin, Emby or Plex. Seerr
   * accounts made from Jellyfin usually have no e-mail address, or another one.
   */
  async function seerrUserFor(userId: string): Promise<number | undefined> {
    const me = app
      .select({ email: user.email, verified: user.emailVerified })
      .from(user)
      .where(eq(user.id, userId))
      .get();
    if (!me) return undefined;
    const links = app
      .select({ kind: mediaServers.kind, remote: mediaLinks.remoteUserId })
      .from(mediaLinks)
      .innerJoin(mediaServers, eq(mediaServers.id, mediaLinks.serverId))
      .where(eq(mediaLinks.userId, userId))
      .all();
    if (!me.verified && links.length === 0) return undefined;
    if (!seerrUsers || o.now() - seerrUsers.at > USERS_TTL_MS) {
      const r = parse(seerrUserList, await call("seerr", "/api/v1/user?take=1000"));
      seerrUsers = {
        at: o.now(),
        list: (r.results ?? []).map((u) => ({
          id: u.id,
          email: (u.email ?? "").toLowerCase(),
          jellyfin: u.jellyfinUserId ? guid(u.jellyfinUserId) : null,
          plex: u.plexId != null && u.plexId !== "" ? String(u.plexId) : null,
        })),
      };
    }
    const list = seerrUsers.list;
    // Only the e-mail address or a linked account is trusted to say two accounts are the same
    // person; a matching name could be someone else.
    const email = me.email.toLowerCase();
    const byEmail = me.verified ? list.find((u) => u.email && u.email === email) : undefined;
    if (byEmail) return byEmail.id;
    for (const l of links) {
      const found =
        l.kind === "plex"
          ? list.find((u) => u.plex !== null && u.plex === (plexAccountOf(l.remote) ?? l.remote))
          : list.find((u) => u.jellyfin !== null && u.jellyfin === guid(l.remote));
      if (found) return found.id;
    }
    return undefined;
  }

  const ids = (titleKey: string) => {
    const [kind, raw] = titleKey.split(":");
    const tmdbId = Number(raw);
    const tvdbId =
      kind === "tv"
        ? (o.dbs.catalogDb
            .select({ tvdb: titles.tvdbId })
            .from(titles)
            .where(eq(titles.key, titleKey))
            .get()?.tvdb ?? null)
        : null;
    return { kind: kind as "movie" | "tv", tmdbId, tvdbId };
  };

  /** Where a title stands on the servers; a server that fails says nothing rather than failing. */
  async function status(titleKey: string): Promise<ServerStatus> {
    const hit = cache.get(titleKey);
    if (hit && o.now() - hit.at < STATUS_TTL_MS) return hit.value;
    const t = ids(titleKey);
    const value: ServerStatus = { seerr: null, library: null };
    if (conn("seerr")) {
      try {
        const m = parse(seerrDetails, await call("seerr", `/api/v1/${t.kind}/${t.tmdbId}`));
        const s = m.mediaInfo?.status;
        value.seerr = {
          status: s ? (SEERR_STATUS[s] ?? null) : null,
          requested: (m.mediaInfo?.requests?.length ?? 0) > 0,
          seasons: t.kind === "tv" ? seasonStates(m) : null,
        };
      } catch {
        // Seerr not answering leaves the rest of the page alone.
      }
    }
    const arr: ArrKind = t.kind === "tv" ? "sonarr" : "radarr";
    if (conn(arr) && (t.kind === "movie" || t.tvdbId)) {
      try {
        if (arr === "sonarr") {
          const list = await call<
            { id: number; statistics?: { episodeFileCount?: number; episodeCount?: number } }[]
          >("sonarr", `/api/v3/series?tvdbId=${t.tvdbId}`);
          const s = list?.[0];
          const queue = s
            ? await call<unknown[]>("sonarr", `/api/v3/queue/details?seriesId=${s.id}`)
            : [];
          value.library = {
            kind: "sonarr",
            inLibrary: Boolean(s),
            complete: Boolean(
              s?.statistics?.episodeCount &&
                s.statistics.episodeFileCount === s.statistics.episodeCount,
            ),
            downloading: (queue?.length ?? 0) > 0,
          };
        } else {
          const list = await call<{ id: number; hasFile?: boolean }[]>(
            "radarr",
            `/api/v3/movie?tmdbId=${t.tmdbId}`,
          );
          const mv = list?.[0];
          const queue = mv
            ? await call<unknown[]>("radarr", `/api/v3/queue/details?movieId=${mv.id}`)
            : [];
          value.library = {
            kind: "radarr",
            inLibrary: Boolean(mv),
            complete: Boolean(mv?.hasFile),
            downloading: (queue?.length ?? 0) > 0,
          };
        }
      } catch {
        // As above.
      }
    }
    cache.set(titleKey, { at: o.now(), value });
    return value;
  }

  /** Requests a title through Seerr: a film, or the chosen (or all) seasons of a series. */
  async function request(userId: string, titleKey: string, seasons?: number[]) {
    const t = ids(titleKey);
    if (!conn("seerr")) throw new ArrFail("not_connected", "seerr is not connected");
    const seerrUser = await seerrUserFor(userId).catch(() => undefined);
    // Without a Seerr account of their own, a request would go in as the key's owner (often the
    // Seerr admin: approved at once, no quota). Only when the admin allows it.
    if (seerrUser === undefined && conn("seerr")?.shared !== true) {
      throw new ArrFail(
        "no_account",
        "No Seerr account with your confirmed e-mail address or linked media server account",
      );
    }
    const made = await call("seerr", "/api/v1/request", {
      method: "POST",
      body: {
        mediaType: t.kind,
        mediaId: t.tmdbId,
        ...(t.kind === "tv" ? { seasons: seasons?.length ? seasons : "all" } : {}),
        ...(seerrUser !== undefined ? { userId: seerrUser } : {}),
      },
    });
    cache.delete(titleKey);
    const seerrRequestId = z.object({ id: z.number().int() }).safeParse(made).data?.id ?? null;
    // Remembered so the person hears when it is there (once; a second request changes nothing
    // but which Seerr request is asked about).
    const row = app.insert(serverRequests).values({
      userId,
      titleKey,
      requestedAt: o.now(),
      seerrRequestId,
    });
    if (seerrRequestId === null) row.onConflictDoNothing().run();
    else
      row
        .onConflictDoUpdate({
          target: [serverRequests.userId, serverRequests.titleKey],
          set: { seerrRequestId },
        })
        .run();
    return { asOwnAccount: seerrUser !== undefined, status: await status(titleKey) };
  }

  /** Requests from Seerr's list (GET /api/v1/request), newest first. */
  async function seerrRequestList(query: string): Promise<RequestItem[]> {
    const r = parse(
      seerrRequests,
      await call("seerr", `/api/v1/request?take=${REQUESTS_TAKE}&skip=0&sort=added&${query}`),
    );
    return (r.results ?? []).flatMap((q): RequestItem[] => {
      const kind = q.media?.mediaType ?? q.type;
      const tmdbId = q.media?.tmdbId;
      if ((kind !== "movie" && kind !== "tv") || !tmdbId) return [];
      return [
        {
          id: q.id,
          titleKey: `${kind}:${tmdbId}`,
          seasons: kind === "tv" ? requestSeasons(q) : null,
          status: requestStatus(q),
          requestedAt: (q.createdAt && Date.parse(q.createdAt)) || 0,
          requestedBy: q.requestedBy?.displayName ?? null,
        },
      ];
    });
  }

  /**
   * The person's own requests: from Seerr, filtered to their own Seerr account, when they have
   * one; otherwise (or when Seerr does not answer) the ones they made here, with what the poster
   * labels know of them. `seerrDown` says it did not answer, so the list may miss some.
   */
  async function myRequests(
    userId: string,
  ): Promise<{ source: "seerr" | "local"; seerrDown: boolean; items: RequestItem[] }> {
    if (!conn("seerr")) throw new ArrFail("not_connected", "seerr is not connected");
    let seerrDown = false;
    const seerrUser = await seerrUserFor(userId).catch(() => {
      seerrDown = true;
      return undefined;
    });
    if (seerrUser !== undefined) {
      try {
        const items = await seerrRequestList(`filter=all&requestedBy=${seerrUser}`);
        // Only the person's own: who asked is not repeated back to them.
        return {
          source: "seerr",
          seerrDown,
          items: items.map((i) => ({ ...i, requestedBy: null })),
        };
      } catch {
        // Seerr not answering: what is known here, without asking it again per request.
        seerrDown = true;
      }
    }
    const rows = app
      .select()
      .from(serverRequests)
      .where(eq(serverRequests.userId, userId))
      .orderBy(desc(serverRequests.requestedAt))
      .limit(REQUESTS_TAKE)
      .all();
    const labels = rows.length
      ? await library().catch(() => new Map<string, ServerLabel>())
      : new Map<string, ServerLabel>();
    // Requests whose Seerr ID was kept are asked of Seerr, five at a time; one it no longer knows (or a
    // Seerr that does not answer) keeps what is known here.
    const asked = seerrDown ? [] : rows.filter((r) => r.seerrRequestId !== null);
    const onSeerr = new Map<string, z.infer<typeof seerrRequest> | null>();
    for (let i = 0; i < asked.length; i += SEERR_LOOKUPS_AT_ONCE) {
      const batch = await Promise.all(
        asked.slice(i, i + SEERR_LOOKUPS_AT_ONCE).map(async (r) => {
          const q = await call("seerr", `/api/v1/request/${r.seerrRequestId}`)
            .then((v) => seerrRequest.safeParse(v).data ?? null)
            .catch(() => null);
          return [r.titleKey, q] as const;
        }),
      );
      for (const [k, q] of batch) onSeerr.set(k, q);
    }
    return {
      source: "local",
      seerrDown,
      items: rows.map((r): RequestItem => {
        const q = onSeerr.get(r.titleKey);
        if (q)
          return {
            id: q.id,
            titleKey: r.titleKey,
            seasons: r.titleKey.startsWith("tv:") ? requestSeasons(q) : null,
            status: requestStatus(q),
            requestedAt: r.requestedAt,
            requestedBy: null,
          };
        return {
          id: null,
          titleKey: r.titleKey,
          seasons: null,
          status:
            r.notifiedAt !== null || labels.get(r.titleKey) === "available"
              ? "available"
              : "requested",
          requestedAt: r.requestedAt,
          requestedBy: null,
        };
      }),
    };
  }

  /** Requests waiting for approval on Seerr, with who asked (the admin's queue). */
  async function pending(): Promise<RequestItem[]> {
    return (await seerrRequestList("filter=pending")).filter((q) => q.status === "pending");
  }

  /** Approves or declines a pending request (POST /api/v1/request/{id}/{approve|decline}). */
  async function decide(id: number, action: "approve" | "decline") {
    await call("seerr", `/api/v1/request/${id}/${action}`, { method: "POST" });
    cache.clear();
    index = null;
    return { status: action === "approve" ? ("approved" as const) : ("declined" as const) };
  }

  /**
   * Reports a problem with a title on the server as a Seerr issue (POST /api/v1/issue), as the
   * person's own Seerr account; as the key's owner only when the admin allows that, like requests.
   */
  async function report(
    userId: string,
    titleKey: string,
    p: {
      type: IssueType;
      message: string;
      season?: number | undefined;
      episode?: number | undefined;
    },
  ) {
    const t = ids(titleKey);
    if (!conn("seerr")) throw new ArrFail("not_connected", "seerr is not connected");
    const seerrUser = await seerrUserFor(userId).catch(() => undefined);
    if (seerrUser === undefined && conn("seerr")?.shared !== true) {
      throw new ArrFail(
        "no_account",
        "No Seerr account with your confirmed e-mail address or linked media server account",
      );
    }
    const m = parse(seerrDetails, await call("seerr", `/api/v1/${t.kind}/${t.tmdbId}`));
    const mediaId = m.mediaInfo?.id;
    const s = m.mediaInfo?.status;
    if (!mediaId || (s !== 4 && s !== 5)) {
      throw new ArrFail("not_on_server", "This title is not on the server");
    }
    await call("seerr", "/api/v1/issue", {
      method: "POST",
      asUser: seerrUser,
      body: {
        issueType: ISSUE_TYPES[p.type],
        message: p.message,
        mediaId,
        // Season and episode, as Seerr's own form sends them (left out: the whole title).
        ...(t.kind === "tv" && p.season !== undefined
          ? {
              problemSeason: p.season,
              ...(p.episode !== undefined ? { problemEpisode: p.episode } : {}),
            }
          : {}),
      },
    });
    return { asOwnAccount: seerrUser !== undefined };
  }

  const connected = () => KINDS.some((k) => conn(k) !== null);

  /**
   * What is on the servers, from their whole lists: Seerr's media (every state it knows), Radarr's
   * films and Sonarr's series. A server that fails adds nothing; the strongest label wins.
   */
  async function buildIndex(): Promise<Map<string, ServerLabel>> {
    const labels = new Map<string, ServerLabel>();
    const put = (titleKey: string, label: ServerLabel) => {
      const was = labels.get(titleKey);
      if (!was || RANK[label] > RANK[was]) labels.set(titleKey, label);
    };
    if (conn("seerr")) {
      try {
        for (let page = 0; page < SEERR_MAX_PAGES; page++) {
          const r = await call<{
            pageInfo?: { pages?: number };
            results?: { tmdbId?: number; mediaType?: string; status?: number }[];
          }>("seerr", `/api/v1/media?take=${SEERR_PAGE}&skip=${page * SEERR_PAGE}&filter=all`, {
            list: true,
          });
          for (const m of r?.results ?? []) {
            if (!m.tmdbId || (m.mediaType !== "movie" && m.mediaType !== "tv")) continue;
            const s = m.status ? SEERR_STATUS[m.status] : undefined;
            const label: ServerLabel | null =
              s === "available"
                ? "available"
                : s === "partial"
                  ? "partial"
                  : s === "pending" || s === "processing"
                    ? "requested"
                    : null;
            if (label) put(`${m.mediaType}:${m.tmdbId}`, label);
          }
          if (page + 1 >= (r?.pageInfo?.pages ?? 0)) break;
        }
      } catch {
        // Seerr not answering leaves the others.
      }
    }
    if (conn("radarr")) {
      try {
        const films = await call<{ tmdbId?: number; hasFile?: boolean; monitored?: boolean }[]>(
          "radarr",
          "/api/v3/movie",
          { list: true },
        );
        for (const f of films ?? []) {
          if (!f.tmdbId) continue;
          if (f.hasFile) put(`movie:${f.tmdbId}`, "available");
          else if (f.monitored) put(`movie:${f.tmdbId}`, "requested");
        }
      } catch {
        // As above.
      }
    }
    if (conn("sonarr")) {
      try {
        const series = await call<
          {
            tvdbId?: number;
            tmdbId?: number;
            monitored?: boolean;
            statistics?: { episodeFileCount?: number; episodeCount?: number };
          }[]
        >("sonarr", "/api/v3/series", { list: true });
        // Sonarr 4 knows the TMDB ID; for Sonarr 3 the catalog maps its TVDB ID.
        const tvdbOnly = (series ?? []).flatMap((s) => (!s.tmdbId && s.tvdbId ? [s.tvdbId] : []));
        const byTvdb = new Map<number, string>();
        for (let i = 0; i < tvdbOnly.length; i += 500) {
          for (const row of o.dbs.catalogDb
            .select({ key: titles.key, tvdb: titles.tvdbId })
            .from(titles)
            .where(inArray(titles.tvdbId, tvdbOnly.slice(i, i + 500)))
            .all()) {
            if (row.tvdb !== null) byTvdb.set(row.tvdb, row.key);
          }
        }
        for (const s of series ?? []) {
          const titleKey = s.tmdbId
            ? `tv:${s.tmdbId}`
            : s.tvdbId
              ? byTvdb.get(s.tvdbId)
              : undefined;
          if (!titleKey) continue;
          const files = s.statistics?.episodeFileCount ?? 0;
          const all = s.statistics?.episodeCount ?? 0;
          if (all > 0 && files >= all) put(titleKey, "available");
          else if (files > 0) put(titleKey, "partial");
          else if (s.monitored) put(titleKey, "requested");
        }
      } catch {
        // As above.
      }
    }
    return labels;
  }

  /** The index, read again when it is older than five minutes (one read at a time). */
  async function library(fresh = false): Promise<Map<string, ServerLabel>> {
    if (!connected()) return new Map();
    if (!fresh && index && o.now() - index.at < INDEX_TTL_MS) return index.labels;
    building ??= buildIndex()
      .then((labels) => {
        index = { at: o.now(), labels };
        return labels;
      })
      .finally(() => {
        building = null;
      });
    return building;
  }

  /** Labels for the posters on a screen; titles the servers do not know are left out. */
  async function labels(keys: string[]): Promise<Record<string, ServerLabel>> {
    const all = await library();
    return Object.fromEntries(
      keys.flatMap((k) => {
        const l = all.get(k);
        return l ? [[k, l]] : [];
      }),
    );
  }

  /**
   * The requests made here that are now on the server, each once: they are marked, and the
   * caller tells the people who asked. With `announce`, each is marked only after its own
   * announcement went through, so a failure leaves the rest to the next run.
   */
  async function newlyAvailable(
    announce?: (r: { userId: string; titleKey: string; requestedAt: number }) => Promise<void>,
  ): Promise<{ userId: string; titleKey: string; requestedAt: number }[]> {
    const waiting = app
      .select({
        userId: serverRequests.userId,
        titleKey: serverRequests.titleKey,
        requestedAt: serverRequests.requestedAt,
      })
      .from(serverRequests)
      .where(isNull(serverRequests.notifiedAt))
      .all();
    if (!waiting.length || !connected()) return [];
    const all = await library(true);
    const ready = waiting.filter((w) => all.get(w.titleKey) === "available");
    for (const r of ready) {
      if (announce) await announce(r);
      app
        .update(serverRequests)
        .set({ notifiedAt: o.now() })
        .where(and(eq(serverRequests.userId, r.userId), eq(serverRequests.titleKey, r.titleKey)))
        .run();
    }
    return ready;
  }

  return {
    settings,
    configure,
    status,
    request,
    myRequests,
    pending,
    decide,
    report,
    connected,
    labels,
    newlyAvailable,
  };
}

export type Arr = ReturnType<typeof createArr>;
