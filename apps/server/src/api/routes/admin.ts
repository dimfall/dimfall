import { createRoute, z } from "@hono/zod-openapi";
import { isAPIError } from "better-auth/api";
import { NO_EMAIL_DOMAIN } from "../../auth/auth.ts";
import { type Deps, problemResponse, type Router, requireAdmin } from "../env.ts";
import { ApiError } from "../errors.ts";

/** User management for admins: the user list, roles, blocking, reset links and instance counts. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const guard = {
  401: problemResponse("Not signed in"),
  403: problemResponse("Admins only"),
};

const userSchema = z.object({
  id: z.string(),
  username: z.string().nullable(),
  name: z.string(),
  email: z.string().nullable(),
  role: z.enum(["admin", "member"]),
  createdAt: z.number(),
  lastActiveAt: z.number().nullable(),
  emailVerified: z.boolean(),
  blocked: z.boolean(),
  deletionPending: z.boolean(),
});

const statsRoute = createRoute({
  method: "get",
  path: "/admin/stats",
  tags: ["admin"],
  summary: "Counts from our own databases: accounts, activity, sign-ups per week, storage",
  responses: {
    200: {
      description: "Statistics",
      ...json(
        z.object({
          accounts: z.number(),
          unconfirmed: z.number(),
          active7: z.number(),
          active30: z.number(),
          signupsPerWeek: z.array(z.object({ weekStart: z.string(), signups: z.number() })),
          storageBytes: z.number(),
        }),
      ),
    },
    ...guard,
  },
});

const usersRoute = createRoute({
  method: "get",
  path: "/admin/users",
  tags: ["admin"],
  summary: "Accounts, newest first; search by username or e-mail. Never a history.",
  request: {
    query: z.object({
      q: z.string().max(100).default(""),
      offset: z.coerce.number().int().min(0).default(0),
    }),
  },
  responses: {
    200: {
      description: "A page of accounts",
      ...json(z.object({ users: z.array(userSchema), nextOffset: z.number().nullable() })),
    },
    ...guard,
  },
});

const id = z.object({ id: z.string().max(64) });
const notFound = { 404: problemResponse("No such account") };
const conflict = { 409: problemResponse("The last admin, or yourself") };

const resetRoute = createRoute({
  method: "post",
  path: "/admin/users/{id}/reset",
  tags: ["admin"],
  summary: "Help someone back in",
  description:
    "Public instance: mails the person a reset link; the operator never sees it. Self-hosted: returns a " +
    "one-time link (24 hours) for the admin to pass on.",
  request: { params: id },
  responses: {
    200: {
      description: "What happened",
      ...json(
        z.discriminatedUnion("how", [
          z.object({ how: z.literal("mailed") }),
          z.object({ how: z.literal("link"), token: z.string(), expiresAt: z.number() }),
        ]),
      ),
    },
    ...guard,
    ...notFound,
    422: problemResponse("The person has no e-mail address to send to"),
  },
});

const blockRoute = createRoute({
  method: "post",
  path: "/admin/users/{id}/block",
  tags: ["admin"],
  summary: "Block or unblock an account; blocking signs the person out",
  request: { params: id, body: { required: true, ...json(z.object({ blocked: z.boolean() })) } },
  responses: {
    200: { description: "Done", ...json(z.object({ blocked: z.boolean() })) },
    ...guard,
    ...notFound,
    ...conflict,
  },
});

const roleRoute = createRoute({
  method: "post",
  path: "/admin/users/{id}/role",
  tags: ["admin"],
  summary: "Self-hosted: make someone an admin, or a member again",
  description:
    "Not on a public instance: the operator is not one of the users there (ADR 0009). Never " +
    "yourself, and never the last admin that stays.",
  request: {
    params: id,
    body: { required: true, ...json(z.object({ role: z.enum(["admin", "member"]) })) },
  },
  responses: {
    200: { description: "Done", ...json(z.object({ role: z.enum(["admin", "member"]) })) },
    ...guard,
    ...notFound,
    ...conflict,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/admin/users/{id}",
  tags: ["admin"],
  summary: "Delete an account and all its data at once",
  request: { params: id },
  responses: { 204: { description: "Deleted" }, ...guard, ...notFound, ...conflict },
});

export function adminRoutes(r: Router, { config, authService, admin }: Deps) {
  const publicInstance = config.MODE === "public";
  const need = () => {
    if (!admin) throw new ApiError(404, "not_found", "Not found");
    return admin;
  };

  r.openapi(statsRoute, (c) => {
    requireAdmin(c);
    return c.json(need().stats(), 200);
  });

  r.openapi(usersRoute, (c) => {
    requireAdmin(c);
    const { q, offset } = c.req.valid("query");
    return c.json(need().listUsers(q, offset), 200);
  });

  r.openapi(resetRoute, async (c) => {
    requireAdmin(c);
    const target = need().find(c.req.valid("param").id);
    if (!target) throw new ApiError(404, "not_found", "No such account");
    if (publicInstance) {
      if (target.email.endsWith(`@${NO_EMAIL_DOMAIN}`)) {
        throw new ApiError(422, "no_email", "This account has no e-mail address");
      }
      // The call the "forgot password" page makes: the link goes to the person's inbox only.
      await authService.auth.api.requestPasswordReset({
        body: { email: target.email, redirectTo: "/reset-password" },
      });
      return c.json({ how: "mailed" as const }, 200);
    }
    const link = await need().resetLink(target.id);
    if (!link) throw new ApiError(404, "not_found", "No such account");
    return c.json({ how: "link" as const, ...link }, 200);
  });

  r.openapi(blockRoute, async (c) => {
    const { user } = requireAdmin(c);
    const { id: target } = c.req.valid("param");
    const { blocked } = c.req.valid("json");
    if (!need().find(target)) throw new ApiError(404, "not_found", "No such account");
    if (target === user.id) throw new ApiError(409, "self", "Not your own account");
    if (blocked && need().wouldLoseLastAdmin(target)) {
      throw new ApiError(409, "last_admin", "The last admin cannot be blocked");
    }
    try {
      const headers = c.req.raw.headers;
      if (blocked) await authService.auth.api.banUser({ body: { userId: target }, headers });
      else await authService.auth.api.unbanUser({ body: { userId: target }, headers });
    } catch (e) {
      if (isAPIError(e)) throw new ApiError(409, "not_allowed", "The account could not be changed");
      throw e;
    }
    return c.json({ blocked }, 200);
  });

  r.openapi(roleRoute, (c) => {
    const { user } = requireAdmin(c);
    if (publicInstance) throw new ApiError(403, "not_on_public", "Only on a self-hosted server");
    const { id: target } = c.req.valid("param");
    const { role } = c.req.valid("json");
    if (!need().find(target)) throw new ApiError(404, "not_found", "No such account");
    if (target === user.id) throw new ApiError(409, "self", "Not your own account");
    if (need().setRole(target, role) === "last_admin") {
      throw new ApiError(409, "last_admin", "The last admin cannot be made a member");
    }
    return c.json({ role }, 200);
  });

  r.openapi(deleteRoute, (c) => {
    const { user } = requireAdmin(c);
    const { id: target } = c.req.valid("param");
    if (!need().find(target)) throw new ApiError(404, "not_found", "No such account");
    if (target === user.id) {
      throw new ApiError(409, "self", "Use the account page to delete your own account");
    }
    if (need().wouldLoseLastAdmin(target)) {
      throw new ApiError(409, "last_admin", "The last admin cannot be deleted");
    }
    need().erase(target);
    return c.body(null, 204);
  });
}
