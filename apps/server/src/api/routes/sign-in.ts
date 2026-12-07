import { createRoute, z } from "@hono/zod-openapi";
import { isAPIError } from "better-auth/api";
import type { Context } from "hono";
import { SignInError } from "../../auth/sign-in.ts";
import { PROVIDER_ID } from "../../auth/sign-in-settings.ts";
import {
  type Deps,
  type Env,
  problemResponse,
  type Router,
  requireAdmin,
  requireUser,
} from "../env.ts";
import { ApiError } from "../errors.ts";

/** A session younger than this may add a way in for an account without a password. */
const REAUTH_MS = 10 * 60_000;

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const newAccounts = z.enum(["open", "invite"]);

const jellyfinSchema = z.object({
  /** On, and its server is still connected. */
  enabled: z.boolean(),
  serverId: z.string().nullable(),
  newAccounts,
});

const oidcSchema = z.object({
  id: z.string(),
  name: z.string(),
  issuer: z.string(),
  clientId: z.string(),
  /** The secret itself is never sent back. */
  hasSecret: z.boolean(),
  newAccounts,
  enabled: z.boolean(),
  /** What to enter at the provider; null until the server's public address is known. */
  redirectUri: z.string().nullable(),
  linkedAccounts: z.number().int(),
  /** People for whom this is the only way in: removing it would lock them out. */
  onlyWayIn: z.number().int(),
});

const adminSchema = z.object({
  jellyfin: jellyfinSchema,
  servers: z.array(z.object({ id: z.string(), name: z.string() })),
  oidc: z.array(oidcSchema),
  callbackBase: z.string().nullable(),
});

const providerSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["jellyfin", "oidc"]),
});

const methodsSchema = z.object({
  password: z.boolean(),
  passkeys: z.number().int(),
  linked: z.array(
    z.object({
      providerId: z.string(),
      name: z.string(),
      kind: z.enum(["jellyfin", "oidc"]),
      /** The Jellyfin user's name. */
      label: z.string().optional(),
    }),
  ),
  available: z.array(providerSchema),
});

const admin = { 401: problemResponse("Not signed in"), 403: problemResponse("Admins only") };
const publicGone = { 404: problemResponse("Not on a public instance") };

const idParam = z.object({ id: z.string().min(1).max(64) });

const oidcFields = {
  name: z.string().trim().min(1).max(60),
  issuer: z.url().max(300),
  clientId: z.string().trim().min(1).max(300),
  clientSecret: z.string().min(1).max(2000),
  newAccounts,
  enabled: z.boolean(),
};

const getAdmin = createRoute({
  method: "get",
  path: "/admin/sign-in",
  tags: ["sign-in"],
  summary: "Sign-in providers (self-hosted admin)",
  responses: {
    200: { description: "Settings", ...json(adminSchema) },
    ...admin,
    ...publicGone,
  },
});

const putJellyfin = createRoute({
  method: "put",
  path: "/admin/sign-in/jellyfin",
  tags: ["sign-in"],
  summary: "Switch sign in with Jellyfin on or off (self-hosted admin)",
  request: {
    body: {
      required: true,
      ...json(
        z.object({
          enabled: z.boolean(),
          serverId: z.string().min(1).max(100).optional(),
          newAccounts: newAccounts.optional(),
        }),
      ),
    },
  },
  responses: {
    200: { description: "Saved", ...json(jellyfinSchema) },
    ...admin,
    ...publicGone,
    422: problemResponse("Not a connected Jellyfin server"),
  },
});

const postOidc = createRoute({
  method: "post",
  path: "/admin/sign-in/oidc",
  tags: ["sign-in"],
  summary: "Add an OIDC provider (self-hosted admin)",
  request: {
    body: {
      required: true,
      ...json(
        z.object({
          id: z
            .string()
            .regex(PROVIDER_ID, "2 to 32 lower case letters, digits and hyphens")
            .refine((id) => id !== "jellyfin", "Reserved"),
          ...oidcFields,
          newAccounts: newAccounts.default("invite"),
          enabled: z.boolean().default(true),
        }),
      ),
    },
  },
  responses: {
    201: { description: "Added", ...json(oidcSchema) },
    ...admin,
    ...publicGone,
    409: problemResponse("That id exists already"),
    422: problemResponse("Invalid, no public address, or the provider's discovery failed"),
  },
});

const patchOidc = createRoute({
  method: "patch",
  path: "/admin/sign-in/oidc/{id}",
  tags: ["sign-in"],
  summary: "Change an OIDC provider; without a client secret the stored one is kept",
  request: {
    params: idParam,
    body: { required: true, ...json(z.object(oidcFields).partial()) },
  },
  responses: {
    200: { description: "Saved", ...json(oidcSchema) },
    ...admin,
    ...publicGone,
    422: problemResponse("Invalid, no public address, or the provider's discovery failed"),
  },
});

const deleteOidc = createRoute({
  method: "delete",
  path: "/admin/sign-in/oidc/{id}",
  tags: ["sign-in"],
  summary: "Remove an OIDC provider and the links people made to it",
  request: { params: idParam },
  responses: { 204: { description: "Removed" }, ...admin, ...publicGone },
});

const getMethods = createRoute({
  method: "get",
  path: "/account/sign-in-methods",
  tags: ["account"],
  summary: "My ways to sign in, and the ones I could add",
  responses: {
    200: { description: "Methods", ...json(methodsSchema) },
    401: problemResponse("Not signed in"),
  },
});

const linkJellyfin = createRoute({
  method: "post",
  path: "/account/sign-in-methods/jellyfin",
  tags: ["account"],
  summary: "Link my Jellyfin user, proved with their password",
  request: {
    body: {
      required: true,
      ...json(
        z.object({
          username: z.string().trim().min(1).max(100),
          /** The Jellyfin user's password. */
          password: z.string().min(1).max(512),
          /** My own password here, when I have one; otherwise the session must be fresh. */
          accountPassword: z.string().min(1).max(256).optional(),
        }),
      ),
    },
  },
  responses: {
    200: { description: "Linked", ...json(methodsSchema) },
    401: problemResponse("Not signed in, or a wrong Jellyfin password"),
    403: problemResponse("My password is wrong or missing, or the session is too old"),
    404: problemResponse("Sign in with Jellyfin is not on"),
    409: problemResponse("That Jellyfin user belongs to someone else"),
    429: problemResponse("Too many wrong passwords"),
    502: problemResponse("Jellyfin could not be asked"),
  },
});

const linkOidc = createRoute({
  method: "post",
  path: "/account/sign-in-methods/oidc/{id}/link",
  tags: ["account"],
  summary: "Start linking an OIDC provider: the address to send the browser to",
  description:
    "With a password on the account it is required; without one the session must be younger than " +
    "ten minutes (403 `reauth_required`). The answer also sets the cookie the way back needs.",
  request: {
    params: idParam,
    body: {
      required: true,
      ...json(
        z.object({
          password: z.string().min(1).max(256).optional(),
          callbackURL: z.string().min(1).max(500),
          errorCallbackURL: z.string().min(1).max(500).optional(),
        }),
      ),
    },
  },
  responses: {
    200: { description: "Where to go", ...json(z.object({ url: z.string() })) },
    401: problemResponse("Not signed in"),
    403: problemResponse("Wrong or missing password, or `reauth_required`"),
    404: problemResponse("No such provider, or it is off"),
    422: problemResponse("The provider refused to start"),
    429: problemResponse("Too many wrong passwords"),
  },
});

const unlink = createRoute({
  method: "delete",
  path: "/account/sign-in-methods/{providerId}",
  tags: ["account"],
  summary: "Unlink a provider; the last way in cannot be removed",
  request: { params: z.object({ providerId: z.string().min(1).max(64) }) },
  responses: {
    204: { description: "Unlinked" },
    401: problemResponse("Not signed in"),
    404: problemResponse("Not linked"),
    409: problemResponse("It is the only way in"),
  },
});

/** Sign in with Jellyfin and OIDC: the admin's settings and each person's own list (sso-server). */
export function signInRoutes(r: Router, { config, authService, checkPassword }: Deps) {
  // Read when a request comes in: the spec is built without a service.
  const signIn = () => authService.signIn;
  const selfHosted = () => {
    if (config.MODE === "public") throw new ApiError(404, "not_found", "Not found");
  };
  const translate = (e: unknown): never => {
    if (e instanceof SignInError) throw new ApiError(e.status, e.code, e.message);
    throw e;
  };

  r.openapi(getAdmin, (c) => {
    selfHosted();
    requireAdmin(c);
    return c.json(signIn().admin(), 200);
  });

  r.openapi(putJellyfin, (c) => {
    selfHosted();
    requireAdmin(c);
    const body = c.req.valid("json");
    try {
      return c.json(
        signIn().putJellyfin({
          enabled: body.enabled,
          ...(body.serverId !== undefined ? { serverId: body.serverId } : {}),
          ...(body.newAccounts !== undefined ? { newAccounts: body.newAccounts } : {}),
        }),
        200,
      );
    } catch (e) {
      return translate(e);
    }
  });

  r.openapi(postOidc, async (c) => {
    selfHosted();
    requireAdmin(c);
    try {
      return c.json(await signIn().createOidc(c.req.valid("json")), 201);
    } catch (e) {
      return translate(e);
    }
  });

  r.openapi(patchOidc, async (c) => {
    selfHosted();
    requireAdmin(c);
    const body = c.req.valid("json");
    try {
      return c.json(
        await signIn().updateOidc(c.req.valid("param").id, {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.issuer !== undefined ? { issuer: body.issuer } : {}),
          ...(body.clientId !== undefined ? { clientId: body.clientId } : {}),
          ...(body.clientSecret !== undefined ? { clientSecret: body.clientSecret } : {}),
          ...(body.newAccounts !== undefined ? { newAccounts: body.newAccounts } : {}),
          ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        }),
        200,
      );
    } catch (e) {
      return translate(e);
    }
  });

  r.openapi(deleteOidc, (c) => {
    selfHosted();
    requireAdmin(c);
    try {
      signIn().deleteOidc(c.req.valid("param").id);
    } catch (e) {
      return translate(e);
    }
    return c.body(null, 204);
  });

  r.openapi(getMethods, (c) => c.json(signIn().methods(requireUser(c).user.id), 200));

  /**
   * Adding a way in must not be possible with a stolen session alone, or it would outlive a
   * password reset: the password when there is one (one limit with the other account actions),
   * else a session younger than ten minutes.
   */
  async function reauth(c: Context<Env>, password: string | undefined) {
    const { user, session } = requireUser(c);
    if (signIn().methods(user.id).password) {
      if (!password) throw new ApiError(403, "password_required", "Enter your password to do this");
      await checkPassword(user.id, password, c.req.raw.headers);
      return;
    }
    if (Date.now() - new Date(session.createdAt).getTime() > REAUTH_MS) {
      throw new ApiError(403, "reauth_required", "Sign in again to do this");
    }
  }

  r.openapi(linkOidc, async (c) => {
    requireUser(c);
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    if (
      !signIn()
        .providers()
        .some((p) => p.id === id && p.kind === "oidc")
    ) {
      throw new ApiError(404, "not_found", "No such provider");
    }
    await reauth(c, body.password);
    const api = authService.auth.api as unknown as {
      linkSocialAccount: (o: {
        body: Record<string, unknown>;
        headers: Headers;
        asResponse: true;
      }) => Promise<Response>;
    };
    let res: Response;
    try {
      res = await api.linkSocialAccount({
        body: {
          provider: id,
          callbackURL: body.callbackURL,
          ...(body.errorCallbackURL ? { errorCallbackURL: body.errorCallbackURL } : {}),
          disableRedirect: true,
        },
        headers: c.req.raw.headers,
        asResponse: true,
      });
    } catch (e) {
      if (!isAPIError(e)) throw e;
      throw new ApiError(422, "link_failed", "The provider could not be started");
    }
    if (!res.ok) throw new ApiError(422, "link_failed", "The provider could not be started");
    const { url } = (await res.json()) as { url?: string };
    if (!url) throw new ApiError(422, "link_failed", "The provider could not be started");
    // The way back needs the cookie Better Auth sets with the state.
    for (const cookie of res.headers.getSetCookie())
      c.header("set-cookie", cookie, { append: true });
    return c.json({ url }, 200);
  });

  r.openapi(linkJellyfin, async (c) => {
    const { user } = requireUser(c);
    const { username, password, accountPassword } = c.req.valid("json");
    await reauth(c, accountPassword);
    try {
      return c.json(await signIn().linkJellyfin(user.id, username, password), 200);
    } catch (e) {
      return translate(e);
    }
  });

  r.openapi(unlink, (c) => {
    const { user } = requireUser(c);
    try {
      signIn().unlink(user.id, c.req.valid("param").providerId);
    } catch (e) {
      return translate(e);
    }
    return c.body(null, 204);
  });
}
