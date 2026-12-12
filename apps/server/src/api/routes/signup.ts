import { createRoute, z } from "@hono/zod-openapi";
import { type Deps, problemResponse, type Router, requireAdmin } from "../env.ts";

/** Sign-up status and the settings that decide who may sign up. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

const statusSchema = z.object({
  open: z.boolean(),
  /** Why sign-up is closed: invites only (self-hosted), not set up, no e-mail, closed, or full. */
  reason: z.enum(["invite", "setup", "unavailable", "closed", "full"]).nullable(),
  /** Whether this server sends e-mail (so "forgot your password" can work). */
  mail: z.boolean(),
});

const settingsSchema = z.object({
  open: z.boolean(),
  /** null: no cap. */
  maxAccounts: z.number().int().nullable(),
  /** Accounts that count against the cap (everyone but the operator). */
  accounts: z.number().int(),
});

const statusRoute = createRoute({
  method: "get",
  path: "/signup",
  tags: ["setup"],
  summary: "Whether people can sign up here now, and if not, why",
  responses: { 200: { description: "Sign-up state", ...json(statusSchema) } },
});

const settingsRoute = createRoute({
  method: "get",
  path: "/signup/settings",
  tags: ["setup"],
  summary: "The operator's sign-up switch and account cap",
  responses: {
    200: { description: "Settings", ...json(settingsSchema) },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
  },
});

const setRoute = createRoute({
  method: "patch",
  path: "/signup",
  tags: ["setup"],
  summary: "Open or close sign-up, or change the account cap (operator only)",
  request: {
    body: {
      required: true,
      ...json(
        z.object({
          open: z.boolean().optional(),
          maxAccounts: z.number().int().min(0).max(1_000_000).nullable().optional(),
        }),
      ),
    },
  },
  responses: {
    200: { description: "Settings", ...json(settingsSchema) },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
  },
});

/** The sign-up state (public instance) and the operator's switch and cap (ADR 0009). */
export function signupRoutes(r: Router, { authService }: Deps) {
  r.openapi(statusRoute, (c) => {
    const s = authService.signupStatus();
    return c.json({ open: s.open, reason: s.reason, mail: authService.hasMail() }, 200);
  });

  r.openapi(settingsRoute, (c) => {
    requireAdmin(c);
    return c.json(authService.signupSettings(), 200);
  });

  r.openapi(setRoute, (c) => {
    requireAdmin(c);
    return c.json(authService.setSignup(c.req.valid("json")), 200);
  });
}
