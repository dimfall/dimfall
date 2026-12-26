import { PRODUCT_NAME } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { CLIENT_IP_HEADER } from "../../auth/auth.ts";
import { PluginFail, pairBody, statusBody } from "../../integrations/jellyfin-plugin.ts";
import { type Deps, problemResponse, type Router, requireAdmin } from "../env.ts";
import { ApiError } from "../errors.ts";

/**
 * The Jellyfin plugin (ADR 0024): its calls under /plugins/jellyfin, opened only by its own key,
 * and the admin's side under /media-servers. Self-hosted only.
 */

/** The most one batch of events may weigh. */
const EVENTS_MAX_BYTES = 256 * 1024;

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const admin = {
  401: problemResponse("Not signed in"),
  403: problemResponse("Admins only"),
};
const keyed = {
  401: problemResponse("Not connected (`plugin_key_invalid`)"),
  429: problemResponse("Too many calls (`rate_limited`)"),
};

const plugins = z.object({
  plugins: z.array(
    z.object({
      serverId: z.string(),
      pluginVersion: z.string(),
      serverVersion: z.string().nullable(),
      pairedAt: z.string(),
      statusAt: z.string().nullable(),
      lastEventAt: z.string().nullable(),
      /** Events the plugin still holds. */
      waiting: z.number(),
      /** Events that arrived and are not handled yet. */
      unhandled: z.number(),
      playing: z.number(),
      /** The plugin's clock minus ours. */
      clockSkewSeconds: z.number().nullable(),
      problem: z.enum(["outdated", "silent", "clock"]).nullable(),
    }),
  ),
});

const routes = {
  pair: createRoute({
    method: "post",
    path: "/plugins/jellyfin/pair",
    tags: ["plugins"],
    summary: "Pair the Jellyfin plugin with a code; answers with its key, once",
    request: { body: { required: true, ...json(pairBody) } },
    responses: {
      200: {
        description: "The key",
        ...json(z.object({ key: z.string(), name: z.string(), keepApiKey: z.boolean() })),
      },
      400: problemResponse("`invalid_request`"),
      403: problemResponse("`pairing_code_invalid`: wrong, used or expired"),
      422: problemResponse(
        "`server_unreachable`, `server_mismatch`, `server_key_refused`, `server_url_blocked` or " +
          "`server_moved` (known at another address that did not confirm it); " +
          "the code stays valid",
      ),
      429: problemResponse("Too many wrong codes (`rate_limited`)"),
    },
  }),
  unpair: createRoute({
    method: "delete",
    path: "/plugins/jellyfin/pair",
    tags: ["plugins"],
    summary: "The plugin's Disconnect",
    responses: { 204: { description: "Disconnected" }, ...keyed },
  }),
  status: createRoute({
    method: "post",
    path: "/plugins/jellyfin/status",
    tags: ["plugins"],
    summary: "The plugin's status and what plays; answers with the linked users",
    request: { body: { required: true, ...json(statusBody) } },
    responses: {
      200: {
        description: "The linked Jellyfin users",
        ...json(
          z.object({
            users: z.array(z.string()),
            minPluginVersion: z.string(),
            serverTime: z.string(),
          }),
        ),
      },
      400: problemResponse("`invalid_request`"),
      ...keyed,
    },
  }),
  events: createRoute({
    method: "post",
    path: "/plugins/jellyfin/events",
    tags: ["plugins"],
    summary: "Sessions and marks by hand, at most 100 at a time",
    description:
      "Every event: `id` (UUIDv7), `type` (`session`, `marked`, `unmarked`), `userId`, `itemId`, " +
      "`at` and `item`. Each is judged on its own, so one bad event refuses only itself.",
    request: {
      body: { required: true, ...json(z.object({ events: z.array(z.unknown()).min(1).max(100) })) },
    },
    responses: {
      200: {
        description: "A verdict per event, in order",
        ...json(
          z.object({
            results: z.array(
              z.object({
                id: z.string(),
                status: z.enum(["accepted", "refused"]),
                code: z.string().optional(),
              }),
            ),
          }),
        ),
      },
      400: problemResponse("`invalid_request`"),
      413: problemResponse("More than 256 kB"),
      426: problemResponse("`plugin_too_old`"),
      ...keyed,
    },
  }),
  code: createRoute({
    method: "post",
    path: "/media-servers/jellyfin-plugin/code",
    tags: ["media"],
    summary: "Admin: a new pairing code for the Jellyfin plugin, shown once",
    description:
      "Valid for ten minutes, for one use. It replaces the one before. With `serverId`, the code " +
      "also lets that server come back at another address.",
    request: {
      body: { required: false, ...json(z.object({ serverId: z.string().uuid().optional() })) },
    },
    responses: {
      200: {
        description: "The code",
        ...json(z.object({ code: z.string(), expiresAt: z.string() })),
      },
      ...admin,
    },
  }),
  cancelCode: createRoute({
    method: "delete",
    path: "/media-servers/jellyfin-plugin/code",
    tags: ["media"],
    summary: "Admin: revoke the open pairing code",
    responses: { 204: { description: "No code is open" }, ...admin },
  }),
  overview: createRoute({
    method: "get",
    path: "/media-servers/jellyfin-plugin",
    tags: ["media"],
    summary: "Admin: the paired plugins and how they are doing",
    responses: { 200: { description: "Plugins", ...json(plugins) }, ...admin },
  }),
  disconnect: createRoute({
    method: "delete",
    path: "/media-servers/{id}/jellyfin-plugin",
    tags: ["media"],
    summary: "Admin: disconnect a server's plugin; the server and its history stay",
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: { 200: { description: "Plugins", ...json(plugins) }, ...admin },
  }),
};

const asProblem = (e: unknown) => {
  if (!(e instanceof PluginFail)) return e;
  return new ApiError(e.status, e.code, e.message, undefined, {
    ...(e.retryAfter === undefined ? {} : { "retry-after": String(e.retryAfter) }),
  });
};

/** Runs a call of the module, with its refusals as problem answers. */
function run<T>(work: () => T): T {
  try {
    const out = work();
    if (out instanceof Promise) {
      return out.catch((e) => {
        throw asProblem(e);
      }) as T;
    }
    return out;
  } catch (e) {
    throw asProblem(e);
  }
}

const invalid = (r: { success: boolean }) => {
  if (!r.success) throw new ApiError(400, "invalid_request", "The request is not valid");
};

export function jellyfinPluginRoutes(r: Router, { jellyfinPlugin }: Deps) {
  const need = () => {
    if (!jellyfinPlugin) throw new ApiError(404, "not_found", "Not found");
    return jellyfinPlugin;
  };

  // Before anything reads the body: does this exist here, and is the key right.
  r.use("/plugins/jellyfin/*", async (c, next) => {
    const plugin = need();
    const pairing = c.req.path.endsWith("/pair") && c.req.method === "POST";
    if (!pairing) run(() => plugin.admit(c.req.header("authorization")));
    await next();
  });
  r.use(
    "/plugins/jellyfin/events",
    bodyLimit({
      maxSize: EVENTS_MAX_BYTES,
      onError: () => {
        throw new ApiError(413, "too_large", "The request is too large");
      },
    }),
  );
  const serverOf = (header: string | undefined) => run(() => need().serverOfKey(header));

  r.openapi(
    routes.pair,
    async (c) => {
      const client = c.req.header(CLIENT_IP_HEADER) ?? "unknown";
      const out = await run(() => need().pair(c.req.valid("json"), client));
      return c.json({ ...out, name: PRODUCT_NAME }, 200);
    },
    invalid,
  );
  r.openapi(routes.unpair, (c) => {
    need().disconnect(serverOf(c.req.header("authorization")));
    return c.body(null, 204);
  });
  r.openapi(
    routes.status,
    (c) => {
      const serverId = serverOf(c.req.header("authorization"));
      return c.json(need().status(serverId, c.req.valid("json")), 200);
    },
    invalid,
  );
  r.openapi(
    routes.events,
    (c) => {
      const serverId = serverOf(c.req.header("authorization"));
      return c.json(
        run(() => need().events(serverId, c.req.valid("json").events)),
        200,
      );
    },
    invalid,
  );
  r.openapi(routes.code, (c) => {
    requireAdmin(c);
    return c.json(need().newCode(c.req.valid("json")?.serverId), 200);
  });
  r.openapi(routes.cancelCode, (c) => {
    requireAdmin(c);
    need().cancelCode();
    return c.body(null, 204);
  });
  r.openapi(routes.overview, (c) => {
    requireAdmin(c);
    return c.json({ plugins: need().overview() }, 200);
  });
  r.openapi(routes.disconnect, (c) => {
    requireAdmin(c);
    need().disconnect(c.req.valid("param").id);
    return c.json({ plugins: need().overview() }, 200);
  });
}
