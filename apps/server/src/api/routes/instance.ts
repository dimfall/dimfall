import { PRODUCT_NAME } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { UPDATE_CHANNELS } from "../../admin/updates.ts";
import { MetadataKeyRejected } from "../../catalog/metadata-key.ts";
import { isValidProxyEntry } from "../../http/client-ip.ts";
import { memberLocalAddresses, publicUrl, setSetting, trustedProxies } from "../../settings.ts";
import { SERVER_VERSION } from "../../version.ts";
import { type Deps, problemResponse, type Router, requireAdmin } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Instance information and settings: version, mode, TMDB key, update check and the instance settings. */

export const API_VERSION = SERVER_VERSION;

const infoRoute = createRoute({
  method: "get",
  path: "/instance",
  tags: ["instance"],
  summary: "Public facts about this instance",
  responses: {
    200: {
      description: "Instance information",
      content: {
        "application/json": {
          schema: z.object({
            name: z.string(),
            version: z.string(),
            mode: z.enum(["selfhosted", "public"]),
            /** Where the "Support the project" entry leads; null shows no entry. */
            supportUrl: z.string().nullable(),
            /** Whether public episode threads are switched on (public instance only, ADR 0022). */
            publicComments: z.boolean(),
            /** Whether passkeys can be used here: they need the server's public address. */
            passkeys: z.boolean(),
            /** What people can sign in with besides a password or passkey; empty on a public instance. */
            signInProviders: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                kind: z.enum(["jellyfin", "oidc"]),
              }),
            ),
          }),
        },
      },
    },
  },
});

const effective = <T extends z.ZodType>(value: T) =>
  z.object({ value: value.optional(), fromEnv: z.boolean() });

const settingsSchema = z.object({
  publicUrl: effective(z.string()),
  trustedProxies: effective(z.array(z.string())),
  /** Members may point their notification channels at local addresses (default off). */
  memberLocalAddresses: z.boolean(),
});

const getSettings = createRoute({
  method: "get",
  path: "/instance/settings",
  tags: ["instance"],
  summary: "Instance settings (admin). `fromEnv` means an environment variable overrides it.",
  responses: {
    200: { description: "Settings", content: { "application/json": { schema: settingsSchema } } },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
  },
});

const keySource = z.object({
  /** Where the key in use comes from; the key itself is never sent back. `admin-unreadable`: one
   * was set here but secret.key cannot read it any more, so it has to be entered again. */
  source: z.enum(["admin", "admin-unreadable", "environment", "project", "none"]),
});

const getTmdbKey = createRoute({
  method: "get",
  path: "/instance/tmdb",
  tags: ["instance"],
  summary: "Where the TMDB key comes from (admin)",
  responses: {
    200: { description: "Key source", content: { "application/json": { schema: keySource } } },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
  },
});

const putTmdbKey = createRoute({
  method: "put",
  path: "/instance/tmdb",
  tags: ["instance"],
  summary: "Set or remove the TMDB key (admin); a new key is tried against TMDB first",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ key: z.string().trim().min(16).max(512).nullable() }),
        },
      },
    },
  },
  responses: {
    200: { description: "Key source", content: { "application/json": { schema: keySource } } },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
    422: problemResponse("TMDB refused the key"),
    503: problemResponse("TMDB could not be reached to try the key"),
  },
});

const proxyEntry = z.string().refine(isValidProxyEntry, "Not an IP address or IPv4 CIDR range");

const patchSettings = createRoute({
  method: "patch",
  path: "/instance/settings",
  tags: ["instance"],
  summary: "Change instance settings (admin)",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            publicUrl: z
              .url({ protocol: /^https?$/ })
              .transform((u) => u.replace(/\/+$/, ""))
              .optional(),
            trustedProxies: z.array(proxyEntry).max(20).optional(),
            memberLocalAddresses: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: { description: "Settings", content: { "application/json": { schema: settingsSchema } } },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
    409: problemResponse("Set by an environment variable"),
  },
});

const updateRelease = z.object({
  version: z.string(),
  url: z.string(),
  /** Plain text; GitHub's Markdown is never rendered as HTML. */
  notes: z.string(),
  /** The notes warn that this release migrates the database. */
  migrations: z.boolean(),
  publishedAt: z.string().nullable(),
  prerelease: z.boolean(),
});

const updateStatus = z.object({
  enabled: z.boolean(),
  channel: z.enum(UPDATE_CHANNELS),
  current: z.string(),
  state: z.enum(["off", "dev", "unconfigured", "pending", "current", "available", "failed"]),
  checkedAt: z.number().nullable(),
  latest: updateRelease.nullable(),
  error: z.enum(["failed", "rate_limited"]).nullable(),
  retryAt: z.number().nullable(),
});

const updatesGuard = {
  401: problemResponse("Not signed in"),
  403: problemResponse("Admins only"),
  404: problemResponse("No update check here (the public instance)"),
};
const updatesOk = {
  description: "Update check",
  content: { "application/json": { schema: updateStatus } },
};

const getUpdates = createRoute({
  method: "get",
  path: "/instance/updates",
  tags: ["instance"],
  summary: "The update check (admin, self-hosted): whether it is on, and what it last found",
  responses: { 200: updatesOk, ...updatesGuard },
});

const patchUpdates = createRoute({
  method: "patch",
  path: "/instance/updates",
  tags: ["instance"],
  summary: "Switch the update check on or off, or choose its channel (admin, self-hosted)",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            enabled: z.boolean().optional(),
            channel: z.enum(UPDATE_CHANNELS).optional(),
          }),
        },
      },
    },
  },
  responses: { 200: updatesOk, ...updatesGuard },
});

const checkUpdates = createRoute({
  method: "post",
  path: "/instance/updates/check",
  tags: ["instance"],
  summary: "Ask GitHub now (admin, self-hosted); from the cache when asked within a minute",
  responses: { 200: updatesOk, ...updatesGuard },
});

export function instanceRoutes(
  r: Router,
  { config, dbs, authService, now, comments, metadataKey, updates }: Deps,
) {
  const keys = () => {
    if (!metadataKey) throw new ApiError(404, "not_found", "Not found");
    return metadataKey;
  };
  // Self-hosted only: on a public instance the operator deploys.
  const updateCheck = () => {
    if (!updates) throw new ApiError(404, "not_found", "Not found");
    return updates;
  };

  r.openapi(getUpdates, (c) => {
    requireAdmin(c);
    return c.json(updateCheck().status(), 200);
  });

  r.openapi(patchUpdates, (c) => {
    requireAdmin(c);
    const u = updateCheck();
    const body = c.req.valid("json");
    const before = u.settings();
    const after = u.configure({
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.channel !== undefined ? { channel: body.channel } : {}),
    });
    // Switched on, or another channel: ask in the background; the answer is never waited for.
    if (after.enabled && (!before.enabled || before.channel !== after.channel)) {
      void u.check().catch(() => {});
    }
    return c.json(after, 200);
  });

  r.openapi(checkUpdates, async (c) => {
    requireAdmin(c);
    return c.json(await updateCheck().check({ manual: true }), 200);
  });

  r.openapi(getTmdbKey, (c) => {
    requireAdmin(c);
    return c.json({ source: keys().status() }, 200);
  });

  r.openapi(putTmdbKey, async (c) => {
    requireAdmin(c);
    const k = keys();
    try {
      return c.json({ source: await k.set(c.req.valid("json").key) }, 200);
    } catch (e) {
      if (e instanceof MetadataKeyRejected) {
        throw new ApiError(422, "tmdb_key_rejected", "TMDB refused the key");
      }
      throw new ApiError(503, "tmdb_unreachable", "TMDB could not be reached to try the key");
    }
  });

  const current = () => ({
    publicUrl: publicUrl(dbs.appDb, config),
    trustedProxies: trustedProxies(dbs.appDb, config),
    memberLocalAddresses: memberLocalAddresses(dbs.appDb),
  });

  r.openapi(infoRoute, (c) =>
    c.json(
      {
        name: PRODUCT_NAME,
        version: API_VERSION,
        mode: config.MODE,
        supportUrl: config.SUPPORT_URL ?? null,
        publicComments: comments?.publicEnabled() ?? false,
        passkeys: Boolean(publicUrl(dbs.appDb, config).value),
        signInProviders: config.MODE === "selfhosted" ? authService.signIn.providers() : [],
      },
      200,
    ),
  );

  r.openapi(getSettings, (c) => {
    requireAdmin(c);
    return c.json(current(), 200);
  });

  r.openapi(patchSettings, (c) => {
    requireAdmin(c);
    const body = c.req.valid("json");
    const before = current();
    for (const key of ["publicUrl", "trustedProxies"] as const) {
      if (body[key] !== undefined && before[key].fromEnv) {
        throw new ApiError(409, "set_by_environment", `${key} is set by an environment variable`);
      }
    }
    if (body.publicUrl !== undefined) setSetting(dbs.appDb, "publicUrl", body.publicUrl, now());
    if (body.trustedProxies !== undefined) {
      setSetting(dbs.appDb, "trustedProxies", body.trustedProxies, now());
    }
    if (body.memberLocalAddresses !== undefined) {
      setSetting(dbs.appDb, "memberLocalAddresses", body.memberLocalAddresses, now());
    }
    // Passkeys, cookies and trusted origins depend on the public URL.
    if (body.publicUrl !== undefined) authService.rebuild();
    return c.json(current(), 200);
  });
}
