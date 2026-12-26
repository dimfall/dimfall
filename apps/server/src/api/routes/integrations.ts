import { onServerLabels, type TitleKey, titleKeySchema } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { createNames } from "../../catalog/names.ts";
import { ArrFail, ISSUE_TYPES, type IssueType, type RequestItem } from "../../integrations/arr.ts";
import { type Deps, problemResponse, type Router, requireAdmin, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Seerr, Sonarr and Radarr: requests, issues, server labels and the admin's approval queue. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };
const kindParam = z.object({ kind: z.enum(["seerr", "sonarr", "radarr"]) });
const keyParam = z.object({ key: titleKeySchema });

const conn = z.object({
  connected: z.boolean(),
  url: z.string().nullable(),
  /** Seerr: people without their own Seerr account request as the key's owner. */
  shared: z.boolean(),
});
const settings = z.object({ seerr: conn, sonarr: conn, radarr: conn });
const serverStatus = z.object({
  /** Whether a request can be made (Seerr connected). */
  canRequest: z.boolean(),
  seerr: z
    .object({
      status: z.enum(["unknown", "pending", "processing", "partial", "available"]).nullable(),
      requested: z.boolean(),
      /** A series' seasons as Seerr knows them; null for a film. */
      seasons: z
        .array(
          z.object({
            number: z.number().int(),
            name: z.string().nullable(),
            episodeCount: z.number().int(),
            state: z.enum(["available", "partial", "requested", "none"]),
          }),
        )
        .nullable(),
    })
    .nullable(),
  library: z
    .object({
      kind: z.enum(["sonarr", "radarr"]),
      inLibrary: z.boolean(),
      complete: z.boolean(),
      downloading: z.boolean(),
    })
    .nullable(),
});

const LABEL_KEYS = 100;

const requestItem = z.object({
  /** Seerr's request ID; null for a request known only here (no Seerr account of your own). */
  id: z.number().int().nullable(),
  titleKey: z.string(),
  title: z.string().nullable(),
  year: z.number().int().nullable(),
  posterPath: z.string().nullable(),
  /** The seasons asked for (series); null for a film or when unknown. */
  seasons: z.array(z.number().int()).nullable(),
  /** "requested": made here, and Seerr does not say more. */
  status: z.enum(["pending", "approved", "available", "declined", "failed", "requested"]),
  requestedAt: z.string(),
  /** Seerr's display name of who asked: the admin's pending list only. */
  requestedBy: z.string().nullable(),
});
const issueTypes = Object.keys(ISSUE_TYPES) as [IssueType, ...IssueType[]];
/** How many unknown titles one list fetches from TMDB; the rest show once they are known. */
const ENSURE_MAX = 10;

const routes = {
  labels: createRoute({
    method: "get",
    path: "/server/labels",
    tags: ["integrations"],
    summary: "Labels for posters: on the server, partly there, or requested",
    request: {
      query: z.object({
        /** Title keys, comma-separated (at most 100). */
        keys: z.string().max(LABEL_KEYS * 16),
      }),
    },
    responses: {
      200: {
        description: "Labels; titles the servers do not know are left out",
        ...json(
          z.object({
            /** False when nothing is connected: a client may stop asking. */
            connected: z.boolean(),
            labels: z.record(z.string(), z.enum(["available", "partial", "requested"])),
          }),
        ),
      },
      ...auth,
    },
  }),
  settings: createRoute({
    method: "get",
    path: "/integrations",
    tags: ["integrations"],
    summary: "Admin: Seerr, Sonarr and Radarr connections (never the keys)",
    responses: {
      200: { description: "Connections", ...json(settings) },
      ...auth,
      403: problemResponse("Admins only"),
    },
  }),
  configure: createRoute({
    method: "put",
    path: "/integrations/{kind}",
    tags: ["integrations"],
    summary: "Admin: connect Seerr, Sonarr or Radarr; kept only when it answers",
    request: {
      params: kindParam,
      body: {
        required: true,
        ...json(
          z.object({
            url: z.string().max(500),
            apiKey: z.string().min(8).max(200),
            shared: z.boolean().optional(),
          }),
        ),
      },
    },
    responses: {
      200: { description: "Connections", ...json(settings) },
      ...auth,
      403: problemResponse("Admins only"),
      422: problemResponse("The address is not valid, or it did not answer"),
    },
  }),
  disconnect: createRoute({
    method: "delete",
    path: "/integrations/{kind}",
    tags: ["integrations"],
    summary: "Admin: disconnect",
    request: { params: kindParam },
    responses: {
      200: { description: "Connections", ...json(settings) },
      ...auth,
      403: problemResponse("Admins only"),
    },
  }),
  status: createRoute({
    method: "get",
    path: "/titles/{key}/server",
    tags: ["integrations"],
    summary: "Where a title stands on the connected servers: requested, downloading, available",
    request: { params: keyParam },
    responses: { 200: { description: "Status", ...json(serverStatus) }, ...auth },
  }),
  request: createRoute({
    method: "post",
    path: "/titles/{key}/request",
    tags: ["integrations"],
    summary: "Request a film, or some or all seasons of a series, through Seerr",
    request: {
      params: keyParam,
      body: {
        required: false,
        ...json(
          z.object({
            /** Season numbers of a series; left out: every season. */
            seasons: z.array(z.number().int().min(0).max(999)).min(1).max(100).optional(),
          }),
        ),
      },
    },
    responses: {
      200: {
        description: "Requested",
        ...json(z.object({ asOwnAccount: z.boolean(), status: serverStatus })),
      },
      ...auth,
      403: problemResponse(
        "No Seerr account of your own, and the admin does not allow requests without one",
      ),
      404: problemResponse("Seerr is not connected"),
      502: problemResponse("Seerr refused it or could not be reached"),
    },
  }),
  myRequests: createRoute({
    method: "get",
    path: "/server/requests",
    tags: ["integrations"],
    summary:
      "My requests and where they stand: from my own Seerr account, or the ones made here without one",
    responses: {
      200: {
        description: "Requests, newest first; nothing when Seerr is not connected",
        ...json(
          z.object({
            connected: z.boolean(),
            source: z.enum(["seerr", "local"]).nullable(),
            /** Seerr did not answer: requests made there may be missing. */
            seerrDown: z.boolean(),
            items: z.array(requestItem),
          }),
        ),
      },
      ...auth,
    },
  }),
  pending: createRoute({
    method: "get",
    path: "/server/requests/pending",
    tags: ["integrations"],
    summary: "Admin: requests waiting for approval on Seerr, with who asked",
    responses: {
      200: { description: "Pending requests", ...json(z.object({ items: z.array(requestItem) })) },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Seerr is not connected"),
      502: problemResponse("Seerr could not be reached"),
    },
  }),
  decide: createRoute({
    method: "post",
    path: "/server/requests/{id}/{action}",
    tags: ["integrations"],
    summary: "Admin: approve or decline a pending Seerr request",
    request: {
      params: z.object({
        id: z.coerce.number().int().min(1),
        action: z.enum(["approve", "decline"]),
      }),
    },
    responses: {
      200: {
        description: "Done",
        ...json(z.object({ status: z.enum(["approved", "declined"]) })),
      },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Seerr is not connected"),
      409: problemResponse("The request is no longer pending"),
      502: problemResponse("Seerr refused it or could not be reached"),
    },
  }),
  issue: createRoute({
    method: "post",
    path: "/titles/{key}/issue",
    tags: ["integrations"],
    summary: "Report a problem with a title on the server, as a Seerr issue",
    request: {
      params: keyParam,
      body: {
        required: true,
        ...json(
          z.object({
            type: z.enum(issueTypes),
            message: z.string().trim().min(1).max(1000),
            /** Series only: the season, and optionally the episode, with the problem. */
            season: z.number().int().min(0).max(999).optional(),
            episode: z.number().int().min(1).max(9999).optional(),
          }),
        ),
      },
    },
    responses: {
      200: { description: "Reported", ...json(z.object({ asOwnAccount: z.boolean() })) },
      ...auth,
      403: problemResponse(
        "No Seerr account of your own (and the admin does not allow it), or Seerr does not let your account report problems",
      ),
      404: problemResponse("Seerr is not connected"),
      409: problemResponse("The title is not on the server"),
      502: problemResponse("Seerr refused it or could not be reached"),
    },
  }),
};

export function integrationRoutes(r: Router, { arr, dbs, catalog, media }: Deps) {
  const need = () => {
    if (!arr) throw new ApiError(404, "not_found", "Not found");
    return arr;
  };
  const fail = (e: unknown): never => {
    if (e instanceof ArrFail) {
      if (e.code === "not_connected") throw new ApiError(404, e.code, e.message);
      if (e.code === "invalid") throw new ApiError(422, e.code, e.message);
      if (e.code === "no_account" || e.code === "not_allowed")
        throw new ApiError(403, e.code, e.message);
      if (e.code === "conflict" || e.code === "not_on_server")
        throw new ApiError(409, e.code, e.message);
      throw new ApiError(e.code === "unreachable" ? 422 : 502, e.code, e.message);
    }
    throw e;
  };
  const view = (s: Awaited<ReturnType<NonNullable<Deps["arr"]>["status"]>>) => ({
    canRequest: need().settings().seerr.connected,
    ...s,
  });

  /** Names and posters from the catalog; a few unknown titles are fetched first. */
  const withTitles = async (items: RequestItem[]) => {
    const keys = [...new Set(items.map((i) => i.titleKey))];
    const languages = () => [...(catalog?.languages() ?? []), "en-US"];
    const known = createNames(dbs.catalogDb, languages).titleNames(keys);
    const missing = keys.filter((k) => !known.has(k)).slice(0, ENSURE_MAX);
    if (catalog && missing.length) {
      for (const k of missing) await catalog.ensure(k as TitleKey).catch(() => undefined);
    }
    const names = missing.length ? createNames(dbs.catalogDb, languages).titleNames(keys) : known;
    return items.map((i) => {
      const n = names.get(i.titleKey);
      return {
        ...i,
        title: n?.title ?? null,
        year: n?.year ?? null,
        posterPath: n?.posterPath ?? null,
        requestedAt: new Date(i.requestedAt).toISOString(),
      };
    });
  };

  r.openapi(routes.labels, async (c) => {
    const me = requireUser(c);
    const keys = [
      ...new Set(
        c.req
          .valid("query")
          .keys.split(",")
          .filter((k) => titleKeySchema.safeParse(k).success),
      ),
    ].slice(0, LABEL_KEYS);
    // A linked media server counts too: what this person can see there.
    const linked = media?.library.status(me.user.id).some((s) => s.supported) ?? false;
    if (!arr?.connected() && !linked) return c.json({ connected: false, labels: {} }, 200);
    const others = arr?.connected() ? await arr.labels(keys) : {};
    const mine = media?.library.has(me.user.id, keys) ?? new Set<string>();
    return c.json({ connected: true, labels: onServerLabels(others, mine) }, 200);
  });

  r.openapi(routes.settings, (c) => {
    requireAdmin(c);
    return c.json(need().settings(), 200);
  });

  r.openapi(routes.configure, async (c) => {
    requireAdmin(c);
    try {
      return c.json(await need().configure(c.req.valid("param").kind, c.req.valid("json")), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.disconnect, async (c) => {
    requireAdmin(c);
    return c.json(await need().configure(c.req.valid("param").kind, null), 200);
  });

  r.openapi(routes.status, async (c) => {
    requireUser(c);
    return c.json(view(await need().status(c.req.valid("param").key)), 200);
  });

  r.openapi(routes.request, async (c) => {
    const { user } = requireUser(c);
    try {
      const body = c.req.valid("json") as { seasons?: number[] | undefined } | undefined;
      const res = await need().request(user.id, c.req.valid("param").key, body?.seasons);
      if (res.status)
        return c.json({ asOwnAccount: res.asOwnAccount, status: view(res.status) }, 200);
      throw new ApiError(502, "rejected", "Seerr refused it");
    } catch (e) {
      if (e instanceof ArrFail && e.code === "unreachable") {
        throw new ApiError(502, e.code, e.message);
      }
      return fail(e);
    }
  });

  r.openapi(routes.myRequests, async (c) => {
    const { user } = requireUser(c);
    if (!arr?.settings().seerr.connected) {
      return c.json({ connected: false, source: null, seerrDown: false, items: [] }, 200);
    }
    try {
      const mine = await arr.myRequests(user.id);
      return c.json(
        {
          connected: true,
          source: mine.source,
          seerrDown: mine.seerrDown,
          items: await withTitles(mine.items),
        },
        200,
      );
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.pending, async (c) => {
    requireAdmin(c);
    try {
      return c.json({ items: await withTitles(await need().pending()) }, 200);
    } catch (e) {
      if (e instanceof ArrFail && e.code === "unreachable") {
        throw new ApiError(502, e.code, e.message);
      }
      return fail(e);
    }
  });

  r.openapi(routes.decide, async (c) => {
    requireAdmin(c);
    const { id, action } = c.req.valid("param");
    try {
      return c.json(await need().decide(id, action), 200);
    } catch (e) {
      if (e instanceof ArrFail && e.code === "unreachable") {
        throw new ApiError(502, e.code, e.message);
      }
      return fail(e);
    }
  });

  r.openapi(routes.issue, async (c) => {
    const { user } = requireUser(c);
    try {
      return c.json(
        await need().report(user.id, c.req.valid("param").key, c.req.valid("json")),
        200,
      );
    } catch (e) {
      if (e instanceof ArrFail && e.code === "unreachable") {
        throw new ApiError(502, e.code, e.message);
      }
      return fail(e);
    }
  });
}
