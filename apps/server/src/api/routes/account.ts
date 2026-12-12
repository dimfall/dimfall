import { PRODUCT_NAME } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** The signed-in person's own account: data export and deletion (engineering §3). */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };

const exportRoute = createRoute({
  method: "get",
  path: "/account/export",
  tags: ["account"],
  summary: "Everything I own, as one JSON file",
  responses: {
    200: {
      description: "The export, as a download",
      ...json(z.record(z.string(), z.unknown())),
    },
    ...auth,
  },
});

const passkeyOptionsRoute = createRoute({
  method: "post",
  path: "/account/passkey-options",
  tags: ["account"],
  summary: "Start adding a passkey: the password first, then the WebAuthn options (ADR 0009)",
  request: {
    body: {
      required: true,
      ...json(
        z.object({
          password: z.string().min(1).max(256),
          name: z.string().trim().min(1).max(60),
        }),
      ),
    },
  },
  responses: {
    200: {
      description: "WebAuthn registration options",
      ...json(z.record(z.string(), z.unknown())),
    },
    ...auth,
    403: problemResponse("Not your password, or a session too old to add a passkey"),
    404: problemResponse("Passkeys need the server's public address"),
    429: problemResponse("Too many wrong passwords"),
  },
});

const deleteRoute = createRoute({
  method: "post",
  path: "/account/delete",
  tags: ["account"],
  summary: "Delete my account",
  description:
    "Public instance: signs me out everywhere and erases the account after 14 days unless I sign in again. " +
    "Self-hosted: erases it now. Needs my password.",
  request: {
    body: { required: true, ...json(z.object({ password: z.string().min(1).max(200) })) },
  },
  responses: {
    200: {
      description: "What happened",
      ...json(
        z.discriminatedUnion("outcome", [
          z.object({ outcome: z.literal("scheduled"), dueAt: z.iso.datetime() }),
          z.object({ outcome: z.literal("erased") }),
        ]),
      ),
    },
    ...auth,
    403: problemResponse("Wrong password"),
    409: problemResponse("The last admin cannot be deleted"),
    429: problemResponse("Too many wrong passwords"),
  },
});

export function accountRoutes(r: Router, { accounts, authService, checkPassword }: Deps) {
  r.openapi(passkeyOptionsRoute, async (c) => {
    const { user } = requireUser(c);
    const { password, name } = c.req.valid("json");
    await checkPassword(user.id, password, c.req.raw.headers);
    const auth = authService.auth.api as unknown as {
      generatePasskeyRegistrationOptions?: (o: {
        headers: Headers;
        query: { name: string };
        asResponse: true;
      }) => Promise<Response>;
    };
    if (!auth.generatePasskeyRegistrationOptions) {
      throw new ApiError(404, "passkeys_unavailable", "Passkeys need the server's public address");
    }
    const res = await auth.generatePasskeyRegistrationOptions({
      headers: c.req.raw.headers,
      query: { name },
      asResponse: true,
    });
    if (!res.ok) throw new ApiError(res.status === 403 ? 403 : 400, "passkey_refused", "Not now");
    // The challenge lives in a short-lived cookie the verification reads back.
    for (const cookie of res.headers.getSetCookie())
      c.header("set-cookie", cookie, { append: true });
    return c.json((await res.json()) as Record<string, unknown>, 200);
  });

  r.openapi(exportRoute, (c) => {
    const { user } = requireUser(c);
    const doc = accounts?.exportFor(user.id);
    if (!doc) throw new ApiError(404, "not_found", "Not found");
    return c.json(doc, 200, {
      "content-disposition": `attachment; filename="${PRODUCT_NAME.toLowerCase()}-export.json"`,
      "cache-control": "no-store",
    });
  });

  r.openapi(deleteRoute, async (c) => {
    const { user } = requireUser(c);
    const { password } = c.req.valid("json");
    await checkPassword(user.id, password, c.req.raw.headers);
    const res = accounts?.requestDeletion(user.id);
    if (!res) throw new ApiError(404, "not_found", "Not found");
    if ("refused" in res) {
      throw new ApiError(409, "last_admin", "The last admin cannot be deleted");
    }
    return c.json(
      res.outcome === "scheduled"
        ? { outcome: "scheduled" as const, dueAt: new Date(res.dueAt).toISOString() }
        : { outcome: "erased" as const },
      200,
    );
  });
}
