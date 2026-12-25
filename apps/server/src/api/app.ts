import { PRODUCT_NAME } from "@dimfall/core";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import type { Accounts } from "../account/account.ts";
import { AvatarRejected, type Avatars, MAX_AVATAR_BYTES } from "../account/avatars.ts";
import type { Admin } from "../admin/admin.ts";
import type { System } from "../admin/system.ts";
import type { UpdateCheck } from "../admin/updates.ts";
import { BLOCKED_AUTH_PATHS, CLIENT_IP_HEADER } from "../auth/auth.ts";
import type { AuthService } from "../auth/service.ts";
import { SwitchFail, type Switching } from "../auth/switching.ts";
import type { Backups } from "../backup/service.ts";
import type { Browse } from "../catalog/browse.ts";
import type { Catalog } from "../catalog/catalog.ts";
import { type ImageCache, ImageNotFound, isValidImage } from "../catalog/images.ts";
import type { MetadataKey } from "../catalog/metadata-key.ts";
import type { People } from "../catalog/people.ts";
import type { Ratings } from "../catalog/ratings.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import { clientIp, isTrusted } from "../http/client-ip.ts";
import { createProxyWatch } from "../http/proxy-watch.ts";
import { serveWeb } from "../http/web.ts";
import type { Arr } from "../integrations/arr.ts";
import type { JellyfinPlugin } from "../integrations/jellyfin-plugin.ts";
import type { MediaServers } from "../integrations/mediaservers.ts";
import type { Channels } from "../notifications/channels.ts";
import type { Notifications } from "../notifications/notifications.ts";
import type { ServerNews } from "../notifications/server-news.ts";
import { publicUrl, trustedProxies } from "../settings.ts";
import type { Comments } from "../social/comments.ts";
import type { Links } from "../social/links.ts";
import type { Social } from "../social/social.ts";
import type { Calendar } from "../tracking/calendar.ts";
import type { Diary } from "../tracking/diary.ts";
import type { Follows } from "../tracking/follows.ts";
import type { ForYou } from "../tracking/foryou.ts";
import type { Lists } from "../tracking/lists.ts";
import type { MyServer } from "../tracking/my-server.ts";
import type { StatsService } from "../tracking/stats.ts";
import type { Tracking } from "../tracking/tracking.ts";
import { type Deps, type Router, router } from "./env.ts";
import { ApiError, onError, onNotFound } from "./errors.ts";
import { createPasswordCheck } from "./password-check.ts";
import { accountRoutes } from "./routes/account.ts";
import { adminRoutes } from "./routes/admin.ts";
import { calendarRoutes } from "./routes/calendar.ts";
import { catalogRoutes } from "./routes/catalog.ts";
import { commentRoutes } from "./routes/comments.ts";
import { diaryRoutes } from "./routes/diary.ts";
import { followRoutes } from "./routes/follows.ts";
import { instanceRoutes } from "./routes/instance.ts";
import { integrationRoutes } from "./routes/integrations.ts";
import { inviteRoutes } from "./routes/invites.ts";
import { jellyfinPluginRoutes } from "./routes/jellyfin-plugin.ts";
import { legalRoutes } from "./routes/legal.ts";
import { linkRoutes } from "./routes/links.ts";
import { listRoutes } from "./routes/lists.ts";
import { mediaRoutes } from "./routes/media.ts";
import { myServerRoutes } from "./routes/my-server.ts";
import { notificationRoutes } from "./routes/notifications.ts";
import { setupRoutes } from "./routes/setup.ts";
import { signInRoutes } from "./routes/sign-in.ts";
import { signupRoutes } from "./routes/signup.ts";
import { socialRoutes } from "./routes/social.ts";
import { statsRoutes } from "./routes/stats.ts";
import { systemRoutes } from "./routes/system.ts";
import { trackingRoutes } from "./routes/tracking.ts";

/**
 * Builds the Hono app: security headers, the client IP, body limits, Better Auth under
 * `/api/auth`, every route module, the OpenAPI spec and the web app.
 */

export { API_VERSION } from "./routes/instance.ts";

/** The services and settings the API is built from. */
export interface ApiDeps {
  config: Config;
  dbs: Databases;
  authService: AuthService;
  now?: () => number;
  /** Catalog and TMDB browsing behind /api/v1/titles, /search and /discover. */
  catalog?: Catalog;
  browse?: Browse;
  tracking?: Tracking;
  calendar?: Calendar;
  diary?: Diary;
  notifications?: Notifications;
  serverNews?: ServerNews | undefined;
  accounts?: Accounts;
  admin?: Admin;
  ratings?: Ratings;
  people?: People;
  stats?: StatsService;
  lists?: Lists;
  social?: Social;
  comments?: Comments;
  metadataKey?: MetadataKey;
  links?: Links;
  channels?: Channels;
  /** Seerr, Sonarr and Radarr (phase 6). */
  arr?: Arr;
  /** People I follow (phase 4). */
  follows?: Follows;
  /** Jellyfin and Emby (phase 5). */
  media?: MediaServers;
  /** The Jellyfin plugin (ADR 0024). */
  jellyfinPlugin?: JellyfinPlugin;
  /** Quick switching with an optional PIN. */
  switching?: Switching;
  /** Profile photos behind /api/avatars and /api/v1/me/avatar. */
  avatars?: Avatars;
  forYou?: ForYou;
  myServer?: MyServer;
  /** The opt-in update check (self-hosted only, ADR 0011). */
  updates?: UpdateCheck;
  /** Server health (System page, operator page). */
  system?: System | undefined;
  /** Backups on the System page (self-hosted only). */
  backupAdmin?: Backups | undefined;
  /** Poster and backdrop cache behind /api/images (ADR 0017). */
  images?: ImageCache;
  /** Directory of the built web app to serve; without it only the API answers. */
  webDir?: string;
  /** The peer address; defaults to the Node socket. Tests pass their own. */
  remoteAddress?: (c: Context) => string | undefined;
  /** Adds routes to the /api/v1 group before it is mounted (feature routers, tests). */
  extend?: (v1: Router) => void;
}

const nodeRemote = (c: Context) => {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
};

const OPENAPI = { openapi: "3.1.0", info: { title: `${PRODUCT_NAME} API`, version: "v1" } };

/** The most any API request may carry; routes with less (the profile photo) set their own. */
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

const SECURITY_HEADERS: [string, string][] = [
  [
    "content-security-policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "object-src 'none'",
      "form-action 'self'",
    ].join("; "),
  ],
  ["x-frame-options", "DENY"],
  ["referrer-policy", "same-origin"],
  ["x-content-type-options", "nosniff"],
  // Other sites cannot embed or probe our images and avatars with the visitor's cookie.
  ["cross-origin-resource-policy", "same-origin"],
  ["cross-origin-opener-policy", "same-origin"],
];

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF (engineering §7.4): a cookie-authenticated request that changes something must come from
 * our own origin. Bearer requests carry no ambient credentials and are exempt.
 */
function checkOrigin(c: Context, deps: Deps) {
  if (!UNSAFE.has(c.req.method)) return;
  if (c.req.header("authorization")?.startsWith("Bearer ")) return;
  if (!c.req.header("cookie")) return;
  const origin = c.req.header("origin");
  const allowed = new Set([new URL(c.req.url).origin]);
  const configured = publicUrl(deps.dbs.appDb, deps.config).value;
  if (configured) allowed.add(new URL(configured).origin);
  if (!origin || !allowed.has(origin)) {
    throw new ApiError(403, "origin_not_allowed", "Request from another site refused");
  }
}

/** A profile photo is set only by uploading one; an address from elsewhere could track friends. */
async function guardUserImage(c: Context) {
  const path = new URL(c.req.url).pathname;
  if (c.req.method !== "POST" || path !== "/api/auth/update-user") return;
  let body: Record<string, unknown> = {};
  try {
    body = await c.req.raw.clone().json();
  } catch {
    return;
  }
  if (typeof body === "object" && body !== null && "image" in body) {
    throw new ApiError(422, "image_not_allowed", "Set a profile photo by uploading it");
  }
}

/** Adds `Secure` to the cookies this answer sets, where Better Auth did not (no public address). */
function markCookiesSecure(c: Context) {
  const cookies = c.res.headers.getSetCookie();
  if (cookies.length === 0 || cookies.every((v) => /;\s*secure(;|$)/i.test(v))) return;
  try {
    c.res.headers.delete("set-cookie");
    for (const v of cookies) {
      c.res.headers.append("set-cookie", /;\s*secure(;|$)/i.test(v) ? v : `${v}; Secure`);
    }
  } catch {
    // Headers that cannot be changed (a passed-through response) carry no cookies of ours.
  }
}

function v1Routes(deps: Deps, extend?: (v1: Router) => void) {
  const v1 = router();
  v1.use("*", async (c, next) => {
    checkOrigin(c, deps);
    await next();
  });
  // Session from cookie or bearer token (ADR 0009); routes decide whether they need one.
  v1.use("*", async (c, next) => {
    c.set("session", await deps.authService.auth.api.getSession({ headers: c.req.raw.headers }));
    await next();
  });
  instanceRoutes(v1, deps);
  setupRoutes(v1, deps);
  signupRoutes(v1, deps);
  signInRoutes(v1, deps);
  inviteRoutes(v1, deps);
  catalogRoutes(v1, deps);
  trackingRoutes(v1, deps);
  calendarRoutes(v1, deps);
  diaryRoutes(v1, deps);
  notificationRoutes(v1, deps);
  accountRoutes(v1, deps);
  adminRoutes(v1, deps);
  legalRoutes(v1, deps);
  statsRoutes(v1, deps);
  listRoutes(v1, deps);
  myServerRoutes(v1, deps);
  socialRoutes(v1, deps);
  commentRoutes(v1, deps);
  linkRoutes(v1, deps);
  integrationRoutes(v1, deps);
  followRoutes(v1, deps);
  mediaRoutes(v1, deps);
  jellyfinPluginRoutes(v1, deps);
  systemRoutes(v1, deps);
  extend?.(v1);
  return v1;
}

/** Builds the API: middleware, auth, the routes and, when `webDir` is set, the web app. */
export function createApp(opts: ApiDeps) {
  const now = opts.now ?? Date.now;
  const deps: Deps = {
    ...opts,
    now,
    checkPassword: createPasswordCheck({ authService: opts.authService, now }),
    proxyWatch: createProxyWatch(now),
  };
  const remote = opts.remoteAddress ?? nodeRemote;
  const app = router();
  app.onError(onError);
  app.notFound(onNotFound);

  // Security headers on every answer (engineering §7.4). Inline styles are allowed because the app
  // sets style attributes; scripts, connections, frames and forms stay on our own origin.
  app.use("*", async (c, next) => {
    await next();
    for (const [name, value] of SECURITY_HEADERS) c.header(name, value);
  });

  // Answers the build did not precompress (API JSON, the iCal feed, a public link's page) are
  // gzipped on the way out; precompressed files and images pass untouched.
  app.use("*", compress());

  // No request body beyond what any route needs (an events batch of 1000 is a few hundred kB), read
  // before any parser or validator, Better Auth's own routes included.
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new ApiError(413, "too_large", "The request is too large");
      },
    }),
  );

  // One trusted client address for rate limits and sessions. A client-sent copy is never kept.
  app.use("/api/*", async (c, next) => {
    const headers = c.req.raw.headers;
    headers.delete(CLIENT_IP_HEADER);
    let trusted: string[] = [];
    try {
      trusted = trustedProxies(deps.dbs.appDb, deps.config).value ?? [];
    } catch {
      // Database unavailable: trust no proxy; the route itself reports the failure.
    }
    const peer = remote(c);
    const ip = clientIp(peer, headers.get("x-forwarded-for"), trusted);
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    const viaProxy = peer !== undefined && isTrusted(peer, trusted);
    if (peer && !viaProxy && (headers.has("x-forwarded-for") || headers.has("x-forwarded-proto"))) {
      deps.proxyWatch.note(peer);
    }
    // Secure cookies follow the connection the person has: HTTPS here, or HTTPS up to a proxy we
    // trust, which says so. This also holds without a public address being set.
    const https =
      new URL(c.req.url).protocol === "https:" ||
      (viaProxy &&
        headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() === "https");
    await next();
    if (https) markCookiesSecure(c);
  });

  // Health checks live outside /api/v1 and never change (ADR 0014).
  app.get("/api/health", (c) => c.json({ status: "ok" }));
  app.get("/api/health/ready", (c) => {
    try {
      deps.dbs.app.prepare("SELECT 1").get();
      deps.dbs.catalog.prepare("SELECT 1").get();
      return c.json({ status: "ok" });
    } catch {
      return c.json({ status: "unavailable" }, 503);
    }
  });

  // Profile photos: friends and the person see them, and a public profile page through its
  // link. The upload is raw bytes, checked by what they are, not by what they claim to be.
  app.get("/api/avatars/:userId", async (c) => {
    const viaLink = c.req.query("link");
    const owner = viaLink ? opts.links?.ownerOf(viaLink) : undefined;
    if (
      owner !== c.req.param("userId") &&
      !(await deps.authService.auth.api.getSession({ headers: c.req.raw.headers }))
    ) {
      throw new ApiError(401, "unauthorized", "Sign in required");
    }
    const a = opts.avatars?.read(c.req.param("userId"));
    if (!a) throw new ApiError(404, "not_found", "Not found");
    return c.body(new Uint8Array(a.bytes), 200, {
      "content-type": a.type,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    });
  });
  // The routes below sit beside the /api/v1 router, so they get its origin check (§7.4) here.
  app.use("/api/v1/me/*", async (c, next) => {
    checkOrigin(c, deps);
    await next();
  });

  // Quick switching on a shared device: the accounts here, and switching with a PIN where set.
  app.get("/api/v1/me/device-accounts", async (c) => {
    if (!opts.switching) throw new ApiError(404, "not_found", "Not found");
    const session = await deps.authService.auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) throw new ApiError(401, "unauthorized", "Sign in required");
    return c.json({ items: await opts.switching.accounts(c.req.raw.headers) }, 200);
  });
  app.post("/api/v1/me/switch", async (c) => {
    if (!opts.switching) throw new ApiError(404, "not_found", "Not found");
    const body = (await c.req.json().catch(() => ({}))) as {
      userId?: unknown;
      pin?: unknown;
    };
    if (typeof body.userId !== "string" || body.userId.length > 100) {
      throw new ApiError(422, "invalid", "Name an account on this device");
    }
    const pin = typeof body.pin === "string" ? body.pin : undefined;
    try {
      return await opts.switching.switchTo(c.req.raw.headers, body.userId, pin);
    } catch (e) {
      if (e instanceof SwitchFail) {
        const status = e.code === "no_such_account" ? 404 : e.code === "pin_locked" ? 429 : 403;
        const detail: Record<string, string> = {
          no_such_account: "This account is not signed in on this device",
          pin_locked: "Too many wrong PINs: try again in 15 minutes",
          pin_wrong: "That PIN is not right",
        };
        throw new ApiError(status, e.code, detail[e.code] ?? "Switching needs this account's PIN");
      }
      throw e;
    }
  });
  app.post("/api/v1/me/device-accounts/:userId/sign-out", async (c) => {
    if (!opts.switching) throw new ApiError(404, "not_found", "Not found");
    try {
      await opts.switching.signOut(c.req.raw.headers, c.req.param("userId"));
    } catch (e) {
      if (e instanceof SwitchFail) throw new ApiError(404, e.code, "No such account here");
      throw e;
    }
    return c.body(null, 204);
  });
  app.put("/api/v1/me/switch-pin", async (c) => {
    if (!opts.switching) throw new ApiError(404, "not_found", "Not found");
    const session = await deps.authService.auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) throw new ApiError(401, "unauthorized", "Sign in required");
    const body = (await c.req.json().catch(() => ({}))) as {
      pin?: unknown;
      currentPin?: unknown;
      password?: unknown;
    };
    // Changing or clearing a PIN needs proof that it is me: the PIN now, or the account password.
    // Whoever picked up a signed-in device must not be able to take the PIN away.
    if (opts.switching.hasPin(session.user.id)) {
      try {
        const proven =
          typeof body.currentPin === "string" &&
          opts.switching.verifyPin(session.user.id, body.currentPin);
        if (!proven) {
          if (typeof body.password !== "string" || body.password === "") {
            throw new ApiError(
              403,
              "current_pin_required",
              "Give the current PIN or your password",
            );
          }
          await deps.checkPassword(session.user.id, body.password, c.req.raw.headers);
        }
      } catch (e) {
        if (e instanceof SwitchFail) {
          const locked = e.code === "pin_locked";
          throw new ApiError(
            locked ? 429 : 403,
            e.code,
            locked ? "Too many wrong PINs: try again in 15 minutes" : "That PIN is not right",
          );
        }
        throw e;
      }
    }
    try {
      opts.switching.setPin(session.user.id, typeof body.pin === "string" ? body.pin : null);
    } catch (e) {
      if (e instanceof SwitchFail) throw new ApiError(422, e.code, "A PIN of 4 to 8 digits");
      throw e;
    }
    return c.json({ hasSwitchPin: opts.switching.hasPin(session.user.id) }, 200);
  });

  app.on(
    ["PUT", "DELETE"],
    "/api/v1/me/avatar",
    // Read no further than a photo can be, whatever the request says about its length.
    bodyLimit({
      maxSize: MAX_AVATAR_BYTES,
      onError: () => {
        throw new ApiError(413, "too_large", "The photo is too large");
      },
    }),
    async (c) => {
      const session = await deps.authService.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) throw new ApiError(401, "unauthorized", "Sign in required");
      if (!opts.avatars) throw new ApiError(404, "not_found", "Not found");
      if (c.req.method === "DELETE") {
        opts.avatars.remove(session.user.id);
        return c.body(null, 204);
      }
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.length > MAX_AVATAR_BYTES) {
        throw new ApiError(413, "too_large", "The photo is too large");
      }
      try {
        return c.json({ image: opts.avatars.save(session.user.id, bytes) }, 200);
      } catch (e) {
        if (e instanceof AvatarRejected) throw new ApiError(422, "bad_image", e.message);
        throw e;
      }
    },
  );

  // TMDB images through our cache; the browser never calls TMDB (ADR 0017). Paths are
  // content-addressed by TMDB, so they can be cached for good.
  app.get("/api/images/:size/:file", async (c) => {
    const { size, file } = c.req.param();
    if (!opts.images || !isValidImage(size, file))
      throw new ApiError(404, "not_found", "Not found");
    // Only signed-in people may make the server fetch from TMDB. Cookies travel with <img>;
    // native clients send their bearer token. A public page passes its live link instead.
    const viaLink = c.req.query("link");
    if (
      !(viaLink && opts.links?.opens(viaLink)) &&
      !(await deps.authService.auth.api.getSession({ headers: c.req.raw.headers }))
    ) {
      throw new ApiError(401, "unauthorized", "Sign in required");
    }
    try {
      const img = await opts.images.get(size, file);
      return c.body(new Uint8Array(img.body), 200, {
        "content-type": img.type,
        "cache-control": "private, max-age=31536000, immutable",
      });
    } catch (e) {
      if (e instanceof ImageNotFound) throw new ApiError(404, "not_found", "Not found");
      throw new ApiError(502, "image_unavailable", "The image could not be loaded");
    }
  });

  // The private calendar feed (ADR 0019): the link is the credential, so no session. Anything
  // that is not a valid link is a plain 404.
  app.get("/ical/:file", (c) => {
    const file = c.req.param("file");
    const text = file.endsWith(".ics") ? opts.calendar?.feedFor(file.slice(0, -4)) : null;
    if (!text) return c.text("Not found", 404);
    return c.body(text, 200, {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "private, max-age=3600",
    });
  });

  // A media server's webhook (ADR 0007, ADR 0008): the address is the credential, and a call only
  // makes that server's poll run now; what is posted is never read. Anything else is a plain 404.
  app.post("/hooks/media/:id/:secret", (c) => {
    const ok = opts.media?.nudge(c.req.param("id"), c.req.param("secret")) ?? false;
    return ok ? c.body(null, 204) : c.text("Not found", 404);
  });

  // Better Auth's own routes (sign-in, sign-out, sessions, admin) under /api/auth.
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    const blockedPath = new URL(c.req.url).pathname;
    // The admin plugin is only ever called in process by our own routes, never over HTTP.
    if (BLOCKED_AUTH_PATHS.includes(blockedPath) || blockedPath.startsWith("/api/auth/admin/")) {
      throw new ApiError(404, "not_found", "Not found");
    }
    await guardUserImage(c);
    const path = new URL(c.req.url).pathname;
    // Public sign-up follows the sign-up state: the operator account first, e-mail, the operator's
    // switch and cap (ADR 0009). Self-hosted sign-up is closed in Better Auth itself. A place is
    // held while the sign-up runs, so parallel ones cannot go past the cap.
    if (c.req.method === "POST" && path.startsWith("/api/auth/sign-up")) {
      const held = deps.authService.reserveSignup();
      if ("reason" in held) {
        const reason = held.reason;
        if (reason === "setup")
          throw new ApiError(403, "setup_required", "This service is not set up yet");
        if (reason === "unavailable")
          throw new ApiError(503, "email_unavailable", "Sign-up needs e-mail, which is not set up");
        if (reason === "full")
          throw new ApiError(403, "signup_full", "The service is full for now");
        throw new ApiError(403, "signup_closed", "Sign-up is closed");
      }
      try {
        return await deps.authService.auth.handler(c.req.raw);
      } finally {
        held.release();
      }
    }
    return deps.authService.auth.handler(c.req.raw);
  });

  const v1 = v1Routes(deps, opts.extend);
  v1.doc31("/openapi.json", OPENAPI);
  app.route("/api/v1", v1);
  if (opts.webDir) {
    const links = opts.links;
    serveWeb(app, opts.webDir, {
      ...(links ? { preview: (id: string) => links.preview(id) } : {}),
      publicUrl: () => publicUrl(deps.dbs.appDb, deps.config).value,
      productName: PRODUCT_NAME,
    });
  }
  return { app, v1 };
}

/** The OpenAPI document, for `pnpm gen:api` and the release. */
export function buildSpec() {
  // Routes only read their dependencies when a request comes in.
  const stub = { dbs: {}, config: { MODE: "selfhosted" } } as unknown as Deps;
  return v1Routes(stub).getOpenAPI31Document({ ...OPENAPI, servers: [{ url: "/api/v1" }] });
}
