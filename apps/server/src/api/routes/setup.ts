import { createRoute, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { CLIENT_IP_HEADER, ROLES } from "../../auth/auth.ts";
import { user } from "../../db/schema/app.ts";
import { createAccount } from "../accounts.ts";
import { type Deps, problemResponse, type Router } from "../env.ts";
import { ApiError } from "../errors.ts";

/** First-run setup: the one-time setup code and creating the first admin. */

/** What a new account may contain; invites use it too. */
export const accountSchema = z.object({
  name: z.string().trim().min(1).max(100),
  username: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[A-Za-z0-9_.]+$/, "Letters, digits, dots and underscores only"),
  email: z.email().max(254).optional(),
  password: z.string().min(10).max(256),
});

const statusRoute = createRoute({
  method: "get",
  path: "/setup",
  tags: ["setup"],
  summary: "Whether this instance still needs its setup wizard",
  responses: {
    200: {
      description: "Setup state",
      content: { "application/json": { schema: z.object({ required: z.boolean() }) } },
    },
  },
});

const codeRoute = createRoute({
  method: "post",
  path: "/setup/code",
  tags: ["setup"],
  summary: "Check the one-time setup code before the rest of the wizard",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: z.object({ code: z.string().min(1).max(64) }) } },
    },
  },
  responses: {
    204: { description: "The code is right" },
    403: problemResponse("Wrong setup code"),
    409: problemResponse("Setup already done"),
    429: problemResponse("Too many wrong codes"),
  },
});

const completeRoute = createRoute({
  method: "post",
  path: "/setup",
  tags: ["setup"],
  summary: "Create the first admin with the one-time setup code",
  request: {
    body: {
      required: true,
      content: {
        "application/json": { schema: accountSchema.extend({ code: z.string().min(1).max(64) }) },
      },
    },
  },
  responses: {
    201: {
      description: "Admin created; sign in next",
      content: { "application/json": { schema: z.object({ userId: z.string() }) } },
    },
    403: problemResponse("Wrong setup code"),
    409: problemResponse("Setup already done"),
    422: problemResponse("Validation failed"),
  },
});

/** The self-hosted setup wizard's server side (ADR 0009). */
export function setupRoutes(r: Router, { authService, dbs, now }: Deps) {
  let busy = false;
  // Wrong codes: counted per client address (10 in a row, then five minutes of waiting), and over
  // the whole instance (50), so one person cannot lock the wizard for the owner, and many
  // addresses cannot guess without end. The code has 60 bits: this only slows guessing.
  const MAX_WRONG = 10;
  const MAX_WRONG_ANYWHERE = 50;
  const LOCK_MS = 5 * 60_000;
  const byClient = new Map<string, { wrong: number; lockedUntil: number }>();
  const anywhere = { wrong: 0, lockedUntil: 0 };

  const clientOf = (c: Context) => c.req.header(CLIENT_IP_HEADER) ?? "unknown";
  const locked = (until: number) => {
    const wait = Math.ceil((until - now()) / 1000);
    return new ApiError(429, "setup_locked", "Too many wrong codes", undefined, {
      "retry-after": String(wait),
    });
  };

  function assertOpen(client: string) {
    if (!authService.setupRequired())
      throw new ApiError(409, "setup_done", "Setup is already done");
    if (now() < anywhere.lockedUntil) throw locked(anywhere.lockedUntil);
    const mine = byClient.get(client);
    if (mine && now() < mine.lockedUntil) throw locked(mine.lockedUntil);
  }

  function checkCode(code: string, client: string) {
    if (authService.checkSetupCode(code)) {
      byClient.delete(client);
      anywhere.wrong = 0;
      return;
    }
    if (byClient.size >= 1000) byClient.clear();
    const mine = byClient.get(client) ?? { wrong: 0, lockedUntil: 0 };
    mine.wrong += 1;
    if (mine.wrong >= MAX_WRONG) {
      mine.lockedUntil = now() + LOCK_MS;
      mine.wrong = 0;
    }
    byClient.set(client, mine);
    if (++anywhere.wrong >= MAX_WRONG_ANYWHERE) {
      anywhere.lockedUntil = now() + LOCK_MS;
      anywhere.wrong = 0;
    }
    throw new ApiError(403, "setup_code_invalid", "The setup code is not right");
  }

  r.openapi(codeRoute, (c) => {
    const client = clientOf(c);
    assertOpen(client);
    checkCode(c.req.valid("json").code, client);
    return c.body(null, 204);
  });

  r.openapi(statusRoute, (c) => c.json({ required: authService.setupRequired() }, 200));

  r.openapi(completeRoute, async (c) => {
    const body = c.req.valid("json");
    if (busy) throw new ApiError(409, "setup_done", "Setup is already done");
    const client = clientOf(c);
    assertOpen(client);
    checkCode(body.code, client);
    busy = true;
    try {
      const userId = await createAccount(authService, { ...body, role: ROLES.admin });
      // The admin (or operator) is made here, by whoever holds the setup code: there is no
      // address to confirm, so the account can sign in at once, also on a public instance.
      dbs.appDb.update(user).set({ emailVerified: true }).where(eq(user.id, userId)).run();
      authService.completeSetup();
      return c.json({ userId }, 201);
    } finally {
      busy = false;
    }
  });
}
