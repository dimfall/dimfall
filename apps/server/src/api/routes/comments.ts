import { createRoute, z } from "@hono/zod-openapi";
import { legalDetails } from "../../settings.ts";
import { CommentsFail } from "../../social/comments.ts";
import { ModerationFail, REASONS } from "../../social/moderation.ts";
import { type Deps, problemResponse, type Router, requireAdmin, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Title and episode comments, reports, and the admin's moderation settings, blocks and bans. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };

const target = z.string().regex(/^(episode:\d{1,9}|(movie|tv):\d{1,9})$/);

const comment = z.object({
  id: z.string(),
  /** The comment this answers; replies go one level deep. */
  parentId: z.string().nullable(),
  /** Who wrote it; null for my own (I know) and for an erased one. */
  person: z
    .object({
      id: z.string(),
      name: z.string(),
      username: z.string().nullable(),
      image: z.string().nullable(),
    })
    .nullable(),
  mine: z.boolean(),
  /** Erased, but kept as an empty place because replies hang under it. */
  removed: z.boolean(),
  text: z.string().nullable(),
  containsSpoilers: z.boolean(),
  createdAt: z.string(),
  /** Only on my own comment: it was hidden, by whom, and why (null while only under review). */
  hidden: z.object({ by: z.enum(["auto", "moderator"]), reason: z.string().nullable() }).nullable(),
});

const reason = z.enum(REASONS);
const author = z.object({ id: z.string(), username: z.string().nullable() }).nullable();
const line = z.object({ text: z.string().nullable(), author: z.string().nullable() });
const queueItem = z.object({
  commentId: z.string(),
  titleKey: z.string(),
  title: z.string(),
  target: z.string(),
  text: z.string(),
  state: z.enum(["visible", "hidden"]),
  /** The writer marked it as a spoiler: matters for "spoiler" reports. */
  containsSpoilers: z.boolean(),
  author,
  createdAt: z.string(),
  firstReportAt: z.string(),
  reports: z.number(),
  reasons: z.array(z.object({ reason, count: z.number() })),
  notes: z.array(z.string()),
  context: z.object({ parent: line.nullable(), replies: z.array(line) }),
});

const MESSAGES: Record<string, [400 | 403 | 404 | 429, string]> = {
  not_found: [404, "Not found"],
  not_available: [404, "Not available here"],
  too_new: [403, "Your account is too new to write here yet"],
  not_watched: [403, "Mark it as watched to join in"],
  no_links: [400, "Links are not allowed in public comments"],
  banned: [403, "You cannot write for everyone for now"],
  too_many: [429, "Too many comments for now"],
  bad_target: [400, "Not something you can comment on"],
  bad_parent: [400, "That comment cannot be answered"],
};

const routes = {
  list: createRoute({
    method: "get",
    path: "/comments/{target}",
    tags: ["comments"],
    summary: "Comments on an episode or a film from me and my friends, oldest first",
    request: {
      params: z.object({ target }),
      query: z.object({ scope: z.enum(["friends", "public"]).default("friends") }),
    },
    responses: {
      200: { description: "Comments", ...json(z.object({ items: z.array(comment) })) },
      404: problemResponse("Public comments are not available here"),
      ...auth,
    },
  }),
  create: createRoute({
    method: "post",
    path: "/comments",
    tags: ["comments"],
    summary: "Write a comment, or answer one",
    request: {
      body: {
        required: true,
        ...json(
          z.object({
            titleKey: z.string().max(40),
            target,
            text: z.string().trim().min(1).max(2000),
            parentId: z.string().max(40).optional(),
            containsSpoilers: z.boolean().default(false),
            scope: z.enum(["friends", "public"]).default("friends"),
          }),
        ),
      },
    },
    responses: {
      201: { description: "Written", ...json(z.object({ id: z.string() })) },
      400: problemResponse("Not something you can comment on, or a link in a public comment"),
      403: problemResponse("Account too new, or the episode is not marked as watched"),
      404: problemResponse("Public comments are not available here"),
      429: problemResponse("Too many comments for now"),
      ...auth,
    },
  }),
  report: createRoute({
    method: "post",
    path: "/comments/{id}/report",
    tags: ["comments"],
    summary: "Report a public comment; nothing is told back",
    request: {
      params: z.object({ id: z.string().max(40) }),
      body: {
        required: true,
        ...json(z.object({ reason, note: z.string().trim().max(500).optional() })),
      },
    },
    responses: {
      204: { description: "Reported" },
      404: problemResponse("Not found"),
      429: problemResponse("Too many reports for now"),
      ...auth,
    },
  }),
  queue: createRoute({
    method: "get",
    path: "/comments/reports",
    tags: ["comments"],
    summary: "Open reports on public comments, the oldest first (operator, public instance)",
    responses: {
      200: {
        description: "Queue",
        ...json(z.object({ open: z.number(), items: z.array(queueItem) })),
      },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Not available here"),
    },
  }),
  act: createRoute({
    method: "post",
    path: "/comments/reports/{commentId}/action",
    tags: ["comments"],
    summary: "Decide on a reported comment (operator, public instance)",
    request: {
      params: z.object({ commentId: z.string().max(40) }),
      body: {
        required: true,
        ...json(
          z
            .object({
              action: z.enum(["dismiss", "hide", "restore", "remove", "warn", "ban"]),
              reason: reason.optional(),
              /** For a ban: how many days; null or left out means without end. */
              days: z.number().int().min(1).max(365).nullable().optional(),
            })
            .refine((b) => !["hide", "remove", "warn", "ban"].includes(b.action) || b.reason, {
              message: "A reason is needed",
              path: ["reason"],
            }),
        ),
      },
    },
    responses: {
      204: { description: "Done" },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Not found"),
    },
  }),
  bans: createRoute({
    method: "get",
    path: "/comments/bans",
    tags: ["comments"],
    summary: "Who may not write public comments right now (operator, public instance)",
    responses: {
      200: {
        description: "Bans",
        ...json(
          z.object({
            items: z.array(
              z.object({
                userId: z.string(),
                username: z.string().nullable(),
                until: z.string().nullable(),
                reason,
              }),
            ),
          }),
        ),
      },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Not available here"),
    },
  }),
  lift: createRoute({
    method: "post",
    path: "/comments/bans/{userId}/lift",
    tags: ["comments"],
    summary: "Let someone write public comments again (operator, public instance)",
    request: { params: z.object({ userId: z.string().max(64) }) },
    responses: {
      204: { description: "Lifted" },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Not found"),
    },
  }),
  blocks: createRoute({
    method: "get",
    path: "/comment-blocks",
    tags: ["comments"],
    summary: "The people whose public comments I do not see",
    responses: {
      200: {
        description: "Blocked",
        ...json(
          z.object({
            items: z.array(z.object({ userId: z.string(), username: z.string().nullable() })),
          }),
        ),
      },
      ...auth,
    },
  }),
  block: createRoute({
    method: "post",
    path: "/comment-blocks",
    tags: ["comments"],
    summary: "Stop seeing someone's public comments; they are not told",
    request: { body: { required: true, ...json(z.object({ userId: z.string().max(64) })) } },
    responses: {
      204: { description: "Blocked" },
      400: problemResponse("Not possible"),
      404: problemResponse("Not found"),
      ...auth,
    },
  }),
  unblock: createRoute({
    method: "delete",
    path: "/comment-blocks/{userId}",
    tags: ["comments"],
    summary: "See someone's public comments again",
    request: { params: z.object({ userId: z.string().max(64) }) },
    responses: { 204: { description: "Unblocked" }, ...auth },
  }),
  settings: createRoute({
    method: "get",
    path: "/comments/settings",
    tags: ["comments"],
    summary: "Whether public comments are switched on (operator, public instance)",
    responses: {
      200: { description: "Settings", ...json(z.object({ enabled: z.boolean() })) },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Not available here"),
    },
  }),
  setSettings: createRoute({
    method: "patch",
    path: "/comments/settings",
    tags: ["comments"],
    summary: "Switch public comments on or off (operator, public instance)",
    request: { body: { required: true, ...json(z.object({ enabled: z.boolean() })) } },
    responses: {
      200: { description: "Settings", ...json(z.object({ enabled: z.boolean() })) },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Not available here"),
      409: problemResponse("The legal details are not filled in yet"),
    },
  }),
  remove: createRoute({
    method: "delete",
    path: "/comments/{id}",
    tags: ["comments"],
    summary: "Erase my comment (an empty place stays if it has replies)",
    request: { params: z.object({ id: z.string().max(40) }) },
    responses: {
      204: { description: "Erased" },
      404: problemResponse("Not found"),
      ...auth,
    },
  }),
};

export function commentRoutes(r: Router, { comments, config, dbs }: Deps) {
  const need = () => {
    if (!comments) throw new ApiError(404, "not_found", "Not found");
    return comments;
  };
  const fail = (e: unknown): never => {
    if (e instanceof CommentsFail) {
      const [status, message] = MESSAGES[e.code] ?? [400, e.code];
      throw new ApiError(status, e.code, message);
    }
    throw e;
  };

  const failMod = (e: unknown): never => {
    if (e instanceof ModerationFail) {
      throw new ApiError(
        e.code === "too_many" ? 429 : 404,
        e.code,
        e.code === "too_many" ? "Too many reports for now" : "Not found",
      );
    }
    throw e;
  };
  const publicOnly = () => {
    if (config.MODE !== "public") throw new ApiError(404, "not_found", "Not found");
  };

  r.openapi(routes.queue, (c) => {
    requireAdmin(c);
    publicOnly();
    const q = need().moderation.queue();
    return c.json(
      {
        open: q.open,
        items: q.items.map((i) => ({
          ...i,
          createdAt: new Date(i.createdAt).toISOString(),
          firstReportAt: new Date(i.firstReportAt).toISOString(),
        })),
      },
      200,
    );
  });

  r.openapi(routes.act, (c) => {
    const { user } = requireAdmin(c);
    publicOnly();
    const body = c.req.valid("json");
    try {
      need().moderation.act(
        user.id,
        c.req.valid("param").commentId,
        body.action,
        body.reason,
        body.days,
      );
      return c.body(null, 204);
    } catch (e) {
      return failMod(e);
    }
  });

  r.openapi(routes.bans, (c) => {
    requireAdmin(c);
    publicOnly();
    return c.json(
      {
        items: need()
          .moderation.bans()
          .map((b) => ({
            userId: b.userId,
            username: b.username,
            until: b.until === null ? null : new Date(b.until).toISOString(),
            reason: b.reason as (typeof REASONS)[number],
          })),
      },
      200,
    );
  });

  r.openapi(routes.lift, (c) => {
    const { user } = requireAdmin(c);
    publicOnly();
    try {
      need().moderation.lift(user.id, c.req.valid("param").userId);
      return c.body(null, 204);
    } catch (e) {
      return failMod(e);
    }
  });

  r.openapi(routes.blocks, (c) => {
    const { user } = requireUser(c);
    return c.json({ items: need().blocks(user.id) }, 200);
  });

  r.openapi(routes.block, (c) => {
    const { user } = requireUser(c);
    try {
      need().block(user.id, c.req.valid("json").userId);
      return c.body(null, 204);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.unblock, (c) => {
    const { user } = requireUser(c);
    need().unblock(user.id, c.req.valid("param").userId);
    return c.body(null, 204);
  });

  r.openapi(routes.report, (c) => {
    const { user } = requireUser(c);
    const body = c.req.valid("json");
    try {
      need().moderation.report(user.id, c.req.valid("param").id, body.reason, body.note);
      return c.body(null, 204);
    } catch (e) {
      return failMod(e);
    }
  });

  // Before the routes with a path parameter, or "settings" would be read as a target.
  r.openapi(routes.settings, (c) => {
    requireAdmin(c);
    if (config.MODE !== "public") throw new ApiError(404, "not_found", "Not found");
    return c.json({ enabled: need().publicEnabled() }, 200);
  });

  r.openapi(routes.setSettings, (c) => {
    requireAdmin(c);
    if (config.MODE !== "public") throw new ApiError(404, "not_found", "Not found");
    // The terms and the contact point must exist before strangers can write (ADR 0022 §6).
    if (c.req.valid("json").enabled && !legalDetails(dbs.appDb).complete) {
      throw new ApiError(409, "legal_incomplete", "Fill in the legal details first");
    }
    need().setPublicEnabled(c.req.valid("json").enabled);
    return c.json({ enabled: need().publicEnabled() }, 200);
  });

  r.openapi(routes.list, (c) => {
    const { user } = requireUser(c);
    try {
      const items = need().list(user.id, c.req.valid("param").target, c.req.valid("query").scope);
      return c.json(
        { items: items.map((i) => ({ ...i, createdAt: new Date(i.createdAt).toISOString() })) },
        200,
      );
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.create, (c) => {
    const { user } = requireUser(c);
    try {
      return c.json({ id: need().create(user.id, c.req.valid("json")) }, 201);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.remove, (c) => {
    const { user } = requireUser(c);
    try {
      need().remove(user.id, c.req.valid("param").id);
      return c.body(null, 204);
    } catch (e) {
      return fail(e);
    }
  });
}
