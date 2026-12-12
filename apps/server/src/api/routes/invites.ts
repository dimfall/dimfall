import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { ROLES } from "../../auth/auth.ts";
import { invites } from "../../db/schema/app.ts";
import { createAccount } from "../accounts.ts";
import { type Deps, problemResponse, type Router, requireAdmin } from "../env.ts";
import { ApiError } from "../errors.ts";
import { accountSchema } from "./setup.ts";

/** Invite links: creating, listing and revoking them, and looking one up by token. */

const DAY = 86_400_000;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const iso = (ms: number) => new Date(ms).toISOString();

const inviteSchema = z.object({
  id: z.string(),
  email: z.string().optional(),
  role: z.enum([ROLES.admin, ROLES.member]),
  createdAt: z.string(),
  expiresAt: z.string(),
  usedAt: z.string().optional(),
});

const tokenParam = z.object({ token: z.string().min(20).max(100) });

const createInvite = createRoute({
  method: "post",
  path: "/invites",
  tags: ["invites"],
  summary: "Invite someone (admin). The token is returned once.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            email: z.email().optional(),
            role: z.enum([ROLES.admin, ROLES.member]).default(ROLES.member),
            validDays: z.number().int().min(1).max(30).default(7),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "Invite created",
      content: {
        "application/json": { schema: z.object({ invite: inviteSchema, token: z.string() }) },
      },
    },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
  },
});

const listInvites = createRoute({
  method: "get",
  path: "/invites",
  tags: ["invites"],
  summary: "Open and used invites (admin)",
  responses: {
    200: {
      description: "Invites, newest first",
      content: { "application/json": { schema: z.object({ items: z.array(inviteSchema) }) } },
    },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
  },
});

const revokeInvite = createRoute({
  method: "delete",
  path: "/invites/{id}",
  tags: ["invites"],
  summary: "Revoke an invite (admin)",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    204: { description: "Revoked" },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
    404: problemResponse("No such invite"),
  },
});

const checkInvite = createRoute({
  method: "get",
  path: "/invites/by-token/{token}",
  tags: ["invites"],
  summary: "Check an invite link before showing the form",
  request: { params: tokenParam },
  responses: {
    200: {
      description: "The invite is valid",
      content: { "application/json": { schema: z.object({ email: z.string().optional() }) } },
    },
    404: problemResponse("Invalid, used or expired"),
  },
});

const acceptInvite = createRoute({
  method: "post",
  path: "/invites/by-token/{token}/accept",
  tags: ["invites"],
  summary: "Create an account with an invite",
  request: {
    params: tokenParam,
    body: { required: true, content: { "application/json": { schema: accountSchema } } },
  },
  responses: {
    201: {
      description: "Account created; sign in next",
      content: { "application/json": { schema: z.object({ userId: z.string() }) } },
    },
    404: problemResponse("Invalid, used or expired"),
    409: problemResponse("E-mail already in use"),
    422: problemResponse("Validation failed or wrong e-mail for this invite"),
  },
});

/** Invites by link (ADR 0009). E-mail delivery comes with SMTP; for now the admin shares the link. */
export function inviteRoutes(r: Router, { config, dbs, authService, now }: Deps) {
  // Invitation links are how a self-hosted admin adds people; the public instance has open sign-up
  // with e-mail confirmation, which invited accounts would skip.
  const selfHostedOnly = () => {
    if (config.MODE === "public") {
      throw new ApiError(403, "not_on_public", "Invitation links are for self-hosted servers");
    }
  };
  const db = dbs.appDb;
  const toDto = (row: typeof invites.$inferSelect) => ({
    id: row.id,
    email: row.email ?? undefined,
    role: row.role as "admin" | "member",
    createdAt: iso(row.createdAt),
    expiresAt: iso(row.expiresAt),
    usedAt: row.usedAt ? iso(row.usedAt) : undefined,
  });
  const openInvite = (token: string) =>
    db
      .select()
      .from(invites)
      .where(
        and(
          eq(invites.tokenHash, hash(token)),
          isNull(invites.usedAt),
          gt(invites.expiresAt, now()),
        ),
      )
      .get();
  const notFound = () => new ApiError(404, "invite_invalid", "This invite is not valid any more");

  r.openapi(createInvite, (c) => {
    selfHostedOnly();
    const { user } = requireAdmin(c);
    const body = c.req.valid("json");
    const token = randomBytes(24).toString("base64url");
    const row = db
      .insert(invites)
      .values({
        id: randomUUID(),
        tokenHash: hash(token),
        email: body.email?.toLowerCase(),
        role: body.role,
        createdBy: user.id,
        createdAt: now(),
        expiresAt: now() + body.validDays * DAY,
      })
      .returning()
      .get();
    return c.json({ invite: toDto(row), token }, 201);
  });

  r.openapi(listInvites, (c) => {
    requireAdmin(c);
    const rows = db.select().from(invites).orderBy(desc(invites.createdAt)).all();
    return c.json({ items: rows.map(toDto) }, 200);
  });

  r.openapi(revokeInvite, (c) => {
    requireAdmin(c);
    const gone = db
      .delete(invites)
      .where(eq(invites.id, c.req.valid("param").id))
      .returning()
      .get();
    if (!gone) throw new ApiError(404, "invite_not_found", "No such invite");
    return c.body(null, 204);
  });

  r.openapi(checkInvite, (c) => {
    const row = openInvite(c.req.valid("param").token);
    if (!row) throw notFound();
    return c.json({ email: row.email ?? undefined }, 200);
  });

  r.openapi(acceptInvite, async (c) => {
    selfHostedOnly();
    const { token } = c.req.valid("param");
    const body = c.req.valid("json");
    const row = openInvite(token);
    if (!row) throw notFound();
    if (row.email && row.email !== body.email?.toLowerCase()) {
      throw new ApiError(422, "invite_email_mismatch", "This invite is for another e-mail address");
    }
    // Claim the invite before the (async) account creation, so it cannot be used twice.
    const claimed = db
      .update(invites)
      .set({ usedAt: now() })
      .where(and(eq(invites.id, row.id), isNull(invites.usedAt)))
      .returning()
      .get();
    if (!claimed) throw notFound();
    try {
      const userId = await createAccount(authService, { ...body, role: row.role });
      db.update(invites).set({ usedBy: userId }).where(eq(invites.id, row.id)).run();
      return c.json({ userId }, 201);
    } catch (e) {
      db.update(invites).set({ usedAt: null }).where(eq(invites.id, row.id)).run();
      throw e;
    }
  });
}
