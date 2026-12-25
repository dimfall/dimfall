import { decodeCursor, encodeCursor } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { ChannelInvalid } from "../../notifications/channels.ts";
import { NotificationError } from "../../notifications/notifications.ts";
import { allowedPushEndpoint, isValidP256Point } from "../../notifications/webpush.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** The notification inbox, its rules and channels, and web push subscriptions. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, ...json(schema) } });
const auth = { 401: problemResponse("Not signed in") };
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const b64len = (n: number) =>
  z
    .string()
    .refine(
      (s) => /^[A-Za-z0-9_-]+$/.test(s) && Buffer.from(s, "base64url").length === n,
      `${n} bytes, base64url`,
    );

const ruleSchema = z.object({
  timing: z.enum(["instant", "time_of_day", "digest", "off"]),
  /** `HH:MM` in my time zone, for a time of day or a digest. */
  localTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "A time like 20:00")
    .nullable(),
});

/** What I hear about my own media server. */
const serverNews = z.object({
  /** A title from my watchlist arrived there. */
  watchlist: z.boolean(),
  /** One overview of what is new there, on Fridays. */
  weekly: z.boolean(),
});
const channelKind = z.object({ kind: z.enum(["ntfy", "email", "webhook"]) });
const channelStatus = { lastSentAt: z.string().nullable(), lastError: z.string().nullable() };
const channelsSchema = z.object({
  email: z.object({ available: z.boolean(), enabled: z.boolean(), ...channelStatus }),
  ntfy: z.object({
    enabled: z.boolean(),
    server: z.string().nullable(),
    topic: z.string().nullable(),
    hasToken: z.boolean(),
    ...channelStatus,
  }),
  webhook: z.object({
    enabled: z.boolean(),
    url: z.string().nullable(),
    hasSecret: z.boolean(),
    ...channelStatus,
  }),
});

const channelRoutes = {
  list: createRoute({
    method: "get",
    path: "/notifications/channels",
    tags: ["notifications"],
    summary: "Where my notifications go besides the app and push: ntfy, e-mail, a webhook",
    responses: { 200: { description: "Channels", ...json(channelsSchema) }, ...auth },
  }),
  set: createRoute({
    method: "put",
    path: "/notifications/channels/{kind}",
    tags: ["notifications"],
    summary: "Turn a channel on or change it (tokens and secrets are kept sealed, never shown)",
    request: {
      params: channelKind,
      ...body(
        z.object({
          server: z.string().max(300).optional(),
          topic: z.string().max(64).optional(),
          token: z.string().max(300).optional(),
          url: z.string().max(2000).optional(),
          secret: z.string().max(300).optional(),
        }),
      ),
    },
    responses: {
      200: { description: "Channels", ...json(channelsSchema) },
      ...auth,
      422: problemResponse("The settings are not valid"),
    },
  }),
  remove: createRoute({
    method: "delete",
    path: "/notifications/channels/{kind}",
    tags: ["notifications"],
    summary: "Turn a channel off",
    request: { params: channelKind },
    responses: { 200: { description: "Channels", ...json(channelsSchema) }, ...auth },
  }),
  test: createRoute({
    method: "post",
    path: "/notifications/channels/{kind}/test",
    tags: ["notifications"],
    summary: "Send a test message through one channel (one a minute)",
    request: { params: channelKind },
    responses: {
      200: { description: "Sent or not", ...json(z.object({ sent: z.number() })) },
      ...auth,
      429: problemResponse("One test a minute"),
    },
  }),
};

const routes = {
  key: createRoute({
    method: "get",
    path: "/push/key",
    tags: ["notifications"],
    summary: "The instance's public VAPID key, for subscribing a browser",
    responses: {
      200: { description: "Key", ...json(z.object({ publicKey: z.string() })) },
      ...auth,
    },
  }),
  subscribe: createRoute({
    method: "post",
    path: "/push/subscriptions",
    tags: ["notifications"],
    summary: "Receive push on this browser",
    request: body(
      z.object({
        endpoint: z.string().max(2000),
        keys: z.object({ p256dh: b64len(65), auth: b64len(16) }),
        label: z.string().trim().max(60).optional(),
      }),
    ),
    responses: {
      200: { description: "Subscribed", ...json(z.object({ ok: z.literal(true) })) },
      ...auth,
      409: problemResponse("That device belongs to someone else"),
      422: problemResponse("Not a push service the server sends to, or not a browser key"),
    },
  }),
  devices: createRoute({
    method: "get",
    path: "/push/subscriptions",
    tags: ["notifications"],
    summary: "My devices that receive push",
    responses: {
      200: {
        description: "Devices",
        ...json(
          z.object({
            items: z.array(
              z.object({
                id: z.string(),
                label: z.string().nullable(),
                endpoint: z.string(),
                createdAt: z.string(),
                lastSuccessAt: z.string().nullable(),
              }),
            ),
          }),
        ),
      },
      ...auth,
    },
  }),
  unsubscribe: createRoute({
    method: "delete",
    path: "/push/subscriptions",
    tags: ["notifications"],
    summary: "Stop push on a device",
    request: body(z.object({ endpoint: z.string().max(2000) })),
    responses: {
      200: { description: "Removed", ...json(z.object({ ok: z.literal(true) })) },
      ...auth,
    },
  }),
  test: createRoute({
    method: "post",
    path: "/push/test",
    tags: ["notifications"],
    summary: "Send a test message to my devices",
    responses: {
      200: { description: "Sent", ...json(z.object({ sent: z.number() })) },
      ...auth,
      429: problemResponse("One test message a minute"),
    },
  }),
  getRules: createRoute({
    method: "get",
    path: "/notifications/rules",
    tags: ["notifications"],
    summary: "When I get push for new episodes",
    responses: { 200: { description: "Rule", ...json(ruleSchema) }, ...auth },
  }),
  setRules: createRoute({
    method: "put",
    path: "/notifications/rules",
    tags: ["notifications"],
    summary: "Instantly, at a time of day, as a daily digest, or not at all",
    request: body(ruleSchema),
    responses: { 200: { description: "Rule", ...json(ruleSchema) }, ...auth },
  }),
  list: createRoute({
    method: "get",
    path: "/notifications",
    tags: ["notifications"],
    summary: "My notifications, newest first, and how many are unread",
    request: {
      query: z.object({
        limit: z.coerce.number().int().min(1).max(100).default(50),
        cursor: z.string().max(200).optional(),
      }),
    },
    responses: {
      200: {
        description: "Notifications",
        ...json(
          z.object({
            unread: z.number(),
            items: z.array(
              z.object({
                id: z.string(),
                /** new_episode, new_season, returning; friend_request, friend_accepted, together_request, list_shared; on_server; on_server_many; server_week; person_new; year_review; update_available; comment_moderated */
                kind: z.string(),
                titleKey: z.string().nullable(),
                title: z.string().nullable(),
                posterPath: z.string().nullable(),
                episodeId: z.number().nullable(),
                season: z.number().nullable(),
                number: z.number().nullable(),
                /** Who did it, for friend events. */
                actor: z
                  .object({
                    id: z.string(),
                    name: z.string(),
                    username: z.string().nullable(),
                    image: z.string().nullable(),
                  })
                  .nullable(),
                /** A "watched together" request: the viewings to approve, and where it stands. */
                together: z
                  .object({
                    ids: z.array(z.string()),
                    count: z.number(),
                    status: z.enum(["pending", "approved", "declined"]),
                  })
                  .nullable(),
                /** A list shared with me. */
                list: z.object({ id: z.string(), name: z.string() }).nullable(),
                /** Someone I follow, for a new film or series with them. */
                person: z.object({ id: z.number(), name: z.string() }).nullable(),
                /** A year in review to open (`2026`). */
                period: z.string().nullable(),
                /** A newer release of the app, for the admins (`1.4.0`). */
                update: z.object({ version: z.string() }).nullable(),
                /** Several titles on my server in one notice: how many, and the first by name. */
                server: z
                  .object({
                    films: z.number(),
                    series: z.number(),
                    titles: z.array(z.string()),
                  })
                  .nullable(),
                /** `on_server`: it was on my watchlist, rather than requested. */
                fromWatchlist: z.boolean(),
                /** A moderator hid, removed or warned about my comment (hide, remove, warn). */
                moderation: z
                  .object({ action: z.string(), reason: z.string(), days: z.number().nullable() })
                  .nullable(),
                /** The episode it is about has been watched, wherever that was marked. */
                watched: z.boolean(),
                createdAt: z.string(),
                readAt: z.string().nullable(),
              }),
            ),
            nextCursor: z.string().nullable(),
          }),
        ),
      },
      ...auth,
      422: problemResponse("Bad cursor"),
    },
  }),
  server: createRoute({
    method: "get",
    path: "/notifications/server",
    tags: ["notifications"],
    summary: "What I hear about my own media server",
    responses: { 200: { description: "Settings", ...json(serverNews) }, ...auth },
  }),
  setServer: createRoute({
    method: "put",
    path: "/notifications/server",
    tags: ["notifications"],
    summary: "Change what I hear about my own media server",
    request: body(serverNews),
    responses: { 200: { description: "Settings", ...json(serverNews) }, ...auth },
  }),
  read: createRoute({
    method: "post",
    path: "/notifications/read",
    tags: ["notifications"],
    summary: "Mark notifications read: some, or all",
    request: body(
      z.object({
        ids: z.array(z.string().max(64)).max(500).optional(),
        all: z.boolean().optional(),
      }),
    ),
    responses: {
      200: { description: "Read", ...json(z.object({ ok: z.literal(true) })) },
      ...auth,
    },
  }),
};

const cursorSchema = z.object({ at: z.number().int(), id: z.string().max(64) });

export function notificationRoutes(r: Router, deps: Deps) {
  const news = () => {
    if (!deps.serverNews) throw new ApiError(404, "not_found", "Not found");
    return deps.serverNews;
  };
  r.openapi(routes.server, (c) => c.json(news().settings(requireUser(c).user.id), 200));
  r.openapi(routes.setServer, (c) =>
    c.json(news().setSettings(requireUser(c).user.id, c.req.valid("json")), 200),
  );

  const need = () => {
    if (!deps.notifications)
      throw new ApiError(503, "notifications_unavailable", "Notifications are not available");
    return deps.notifications;
  };

  r.openapi(routes.key, (c) => {
    requireUser(c);
    return c.json({ publicKey: need().vapidPublicKey() }, 200);
  });

  r.openapi(routes.subscribe, (c) => {
    const { user } = requireUser(c);
    const b = c.req.valid("json");
    if (!allowedPushEndpoint(b.endpoint)) {
      throw new ApiError(
        422,
        "push_endpoint_refused",
        "That is not a push service the server sends to",
      );
    }
    if (!isValidP256Point(b.keys.p256dh)) {
      throw new ApiError(422, "push_key_invalid", "That is not a browser push key");
    }
    try {
      need().subscribe(user.id, { endpoint: b.endpoint, ...b.keys, label: b.label });
    } catch (e) {
      if (e instanceof NotificationError) throw new ApiError(e.status, e.code, e.message);
      throw e;
    }
    return c.json({ ok: true as const }, 200);
  });

  r.openapi(routes.devices, (c) => {
    const { user } = requireUser(c);
    const items = need()
      .devices(user.id)
      .map((d) => ({
        id: d.id,
        label: d.label,
        endpoint: d.endpoint,
        createdAt: iso(d.createdAt) as string,
        lastSuccessAt: iso(d.lastSuccessAt),
      }));
    return c.json({ items }, 200);
  });

  r.openapi(routes.unsubscribe, (c) => {
    const { user } = requireUser(c);
    need().unsubscribe(user.id, c.req.valid("json").endpoint);
    return c.json({ ok: true as const }, 200);
  });

  r.openapi(routes.test, async (c) => {
    const { user } = requireUser(c);
    try {
      return c.json({ sent: await need().sendTest(user.id) }, 200);
    } catch (e) {
      if (e instanceof NotificationError) throw new ApiError(e.status, e.code, e.message);
      throw e;
    }
  });

  const channels = () => {
    if (!deps.channels) throw new ApiError(404, "not_found", "Not found");
    return deps.channels;
  };
  type Listed = ReturnType<NonNullable<Deps["channels"]>["list"]>;
  const channelView = (l: Listed) => ({
    email: { ...l.email, lastSentAt: iso(l.email.lastSentAt) },
    ntfy: { ...l.ntfy, lastSentAt: iso(l.ntfy.lastSentAt) },
    webhook: { ...l.webhook, lastSentAt: iso(l.webhook.lastSentAt) },
  });

  r.openapi(channelRoutes.list, (c) => {
    const { user } = requireUser(c);
    return c.json(channelView(channels().list(user.id)), 200);
  });

  r.openapi(channelRoutes.set, (c) => {
    const { user } = requireUser(c);
    try {
      return c.json(
        channelView(channels().set(user.id, c.req.valid("param").kind, c.req.valid("json"))),
        200,
      );
    } catch (e) {
      if (e instanceof ChannelInvalid) throw new ApiError(422, "invalid_channel", e.message);
      throw e;
    }
  });

  r.openapi(channelRoutes.remove, (c) => {
    const { user } = requireUser(c);
    return c.json(channelView(channels().remove(user.id, c.req.valid("param").kind)), 200);
  });

  r.openapi(channelRoutes.test, async (c) => {
    const { user } = requireUser(c);
    try {
      return c.json({ sent: await need().testChannel(user.id, c.req.valid("param").kind) }, 200);
    } catch (e) {
      if (e instanceof NotificationError) throw new ApiError(e.status, e.code, e.message);
      throw e;
    }
  });

  r.openapi(routes.getRules, (c) => {
    const { user } = requireUser(c);
    return c.json(need().rule(user.id), 200);
  });

  r.openapi(routes.setRules, (c) => {
    const { user } = requireUser(c);
    return c.json(need().setRule(user.id, c.req.valid("json")), 200);
  });

  r.openapi(routes.list, (c) => {
    const { user } = requireUser(c);
    const q = c.req.valid("query");
    const before = q.cursor ? decodeCursor(q.cursor, cursorSchema) : undefined;
    if (q.cursor && !before) throw new ApiError(422, "invalid_cursor", "The cursor is not valid");
    const l = need().list(user.id, { limit: q.limit, before });
    return c.json(
      {
        unread: l.unread,
        items: l.items.map((x) => ({
          ...x,
          createdAt: iso(x.createdAt) as string,
          readAt: iso(x.readAt),
        })),
        nextCursor: l.next ? encodeCursor(l.next) : null,
      },
      200,
    );
  });

  r.openapi(routes.read, (c) => {
    const { user } = requireUser(c);
    need().markRead(user.id, c.req.valid("json"));
    return c.json({ ok: true as const }, 200);
  });
}
