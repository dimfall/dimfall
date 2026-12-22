import { hkdfSync } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { PRODUCT_NAME } from "@dimfall/core";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getOAuthState, getSessionFromCtx } from "better-auth/api";
import { admin, bearer, genericOAuth, multiSession, username } from "better-auth/plugins";
import { and, eq, ne } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import type { Config } from "../config.ts";
import * as authSchema from "../db/schema/auth.ts";
import type { Mailer } from "../mail/mailer.ts";
import { resetMail, verifyMail } from "../mail/text.ts";
import { createAttempts } from "./attempts.ts";
import { type JellyfinSignInDeps, jellyfinSignIn } from "./jellyfin-signin.ts";
import {
  claimInvite,
  inviteUsedBy,
  type NewAccounts,
  openInvite,
  releaseInvite,
  uniqueUsername,
} from "./sign-in-settings.ts";

/** Set by our own middleware from the socket or a trusted proxy; incoming copies are dropped. */
export const CLIENT_IP_HEADER = "x-dimfall-client-ip";

/** The two roles a user can have. */
export const ROLES = { admin: "admin", member: "member" } as const;

/** Accounts without an e-mail address get a placeholder that can never receive mail. */
export const NO_EMAIL_DOMAIN = "users.invalid";

/** Better Auth stores roles as a comma-separated list; any entry `admin` makes an admin. */
export function isAdminRole(role: string | null | undefined): boolean {
  return (role ?? "").split(",").some((r) => r.trim() === ROLES.admin);
}

/**
 * Admin-plugin endpoints that would let an admin act as another user or read their session
 * tokens. ADR 0009: the admin manages accounts but never sees into them.
 */
export const BLOCKED_AUTH_PATHS = [
  // Switching accounts goes through /api/v1/me/switch, which asks for a PIN where one is set.
  // The list gives every account's session token to the page (a PIN bypass with a bearer
  // header), and revoke takes one: our own routes call them in-process instead.
  "/api/auth/multi-session/set-active",
  "/api/auth/multi-session/list-device-sessions",
  "/api/auth/multi-session/revoke",
  "/api/auth/admin/impersonate-user",
  "/api/auth/admin/stop-impersonating",
  "/api/auth/admin/list-user-sessions",
  // A public, unthrottled username lookup; with the generic sign-up answer it would tell whether an
  // e-mail address has an account (engineering §7.1).
  "/api/auth/is-username-available",
  // Marked "server" scope by Better Auth but still served over HTTP, with no per-person limit: a
  // stolen session could guess passwords through it. Our own routes call it in-process.
  "/api/auth/verify-password",
  // Adding a passkey asks for the password first (/api/v1/account/passkey-options): a stolen
  // session must not be able to plant a passkey that outlives a password reset.
  "/api/auth/passkey/generate-register-options",
  // Unlinking goes through /api/v1/account/sign-in-methods, which keeps at least one way in.
  "/api/auth/unlink-account",
  // Linking asks for the password (or a fresh session) first, so it goes through
  // /api/v1/account/sign-in-methods/oidc/{id}/link, which calls this in process.
  "/api/auth/link-social",
];

/** One mail of a kind per address per ten minutes: nobody can flood an inbox through us. */
const MAIL_INTERVAL_MS = 10 * 60_000;

/** An OIDC provider as Better Auth gets it: the secret already opened. */
export interface OidcProvider {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  newAccounts: NewAccounts;
}

/** Sign in with OIDC and Jellyfin; self-hosted only. */
export interface AuthSignIn {
  /** Only used when the public URL is known. */
  oidc: OidcProvider[];
  jellyfin: JellyfinSignInDeps | null;
  now: () => number;
}

export interface AuthOptions {
  signIn?: AuthSignIn | undefined;
  config: Config;
  db: NodeSQLiteDatabase;
  secretKey: Buffer;
  /** The public URL, when known (wizard or PUBLIC_URL). Without it, Better Auth uses the request. */
  publicUrl?: string;
  /** Verification and reset mails; without it there is no e-mail at all. */
  mailer?: Mailer | null;
  log?: (line: string) => void;
  /** A session was created, so someone signed in: a pending deletion is cancelled. */
  onSession?: (userId: string) => void;
  now?: () => number;
}

/** Better Auth's secret is derived from secret.key, so there is no second secret to manage. */
function authSecret(key: Buffer): string {
  return Buffer.from(hkdfSync("sha256", key, "", "better-auth", 32)).toString("hex");
}

/** Better Auth (ADR 0009): local accounts, cookie sessions, bearer tokens, admin roles. */
export function createAuth({
  config,
  db,
  secretKey,
  publicUrl,
  mailer,
  log,
  onSession,
  now,
  signIn,
}: AuthOptions) {
  const oidc = publicUrl && signIn ? signIn.oidc : [];
  const oidcById = new Map(oidc.map((p) => [p.id, p]));
  /**
   * Invites taken by a sign-up in flight, by the callback's `state`, until the new user has been
   * made; whatever is still here when the callback ends is given back.
   */
  const flows = new Map<string, { email: string; inviteId?: string; userId?: string }>();
  /**
   * The name a provider prefers for someone, by e-mail, between reading the profile and the
   * sign-up. Entries that are never used (the person had an account) expire after a minute.
   */
  const preferred = new Map<string, { name: string; at: number }>();
  const rememberPreferred = (email: string, name: string) => {
    const t = Date.now();
    for (const [k, v] of preferred) if (t - v.at > 60_000) preferred.delete(k);
    preferred.set(email.toLowerCase(), { name, at: t });
  };
  const stateOf = (ctx: { query?: unknown } | null | undefined) =>
    String((ctx?.query as { state?: unknown } | undefined)?.state ?? "");
  const refuse = (code: string, message: string): never => {
    throw new APIError("FORBIDDEN", { code, message });
  };
  // Ten wrong passwords in fifteen minutes lock password sign-in for that name from that address
  // (known name or not: the answer is the same), and password changes for that account. Keyed on
  // name and address, so a stranger cannot lock someone out; a hundred in an hour from anywhere
  // lock the name, which a botnet would otherwise get around.
  const clock = now ? { now } : {};
  const failures = createAttempts({ max: 10, windowMs: 15 * 60_000, ...clock });
  const failuresByName = createAttempts({ max: 100, windowMs: 60 * 60_000, ...clock });
  const signInKey = (ctx: { body?: unknown }) => {
    const b = (ctx.body ?? {}) as { username?: unknown; email?: unknown };
    const name = typeof b.username === "string" ? b.username : b.email;
    return typeof name === "string" ? `in:${name.trim().toLowerCase().slice(0, 254)}` : null;
  };
  const isSignIn = (path: string | undefined) => path?.startsWith("/sign-in/") === true;
  const matcher = (ctx: { path?: string | undefined }) =>
    isSignIn(ctx.path) || ctx.path === "/change-password";
  const passwordGuard = {
    id: "password-guard",
    hooks: {
      before: [
        {
          matcher,
          handler: createAuthMiddleware(async (ctx) => {
            const key = await guardKey(ctx);
            if (key && (failures.locked(withIp(ctx, key)) || failuresByName.locked(key))) {
              throw new APIError("TOO_MANY_REQUESTS", {
                message: "Too many wrong passwords: try again in 15 minutes",
              });
            }
          }),
        },
      ],
      after: [
        {
          matcher,
          handler: createAuthMiddleware(async (ctx) => {
            const key = await guardKey(ctx);
            if (!key) return;
            const out = ctx.context.returned;
            const failed =
              out instanceof APIError || (out instanceof Response && out.status >= 400);
            if (failed) {
              failures.fail(withIp(ctx, key));
              failuresByName.fail(key);
            } else {
              // Only this address's count: a success here must not wipe a stranger's tries elsewhere.
              failures.clear(withIp(ctx, key));
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
  // A provider's id_token sent straight to /sign-in/social skips the callback, and with it the
  // invite rules and the state binding; only the redirect flow is allowed. And an invite taken for
  // a sign-up that then failed is given back when the callback ends.
  const oauthGuard = {
    id: "oauth-guard",
    hooks: {
      before: [
        {
          matcher: (ctx: { path?: string | undefined }) => ctx.path === "/sign-in/social",
          handler: createAuthMiddleware(async (ctx) => {
            if ((ctx.body as { idToken?: unknown } | undefined)?.idToken !== undefined) {
              throw new APIError("BAD_REQUEST", {
                code: "id_token_not_accepted",
                message: "Sign in with the provider's page",
              });
            }
          }),
        },
      ],
      after: [
        {
          matcher: (ctx: { path?: string | undefined }) =>
            ctx.path?.startsWith("/callback/") === true,
          handler: createAuthMiddleware(async (ctx) => {
            const key = stateOf(ctx);
            const entry = flows.get(key);
            flows.delete(key);
            // A sign-up that died halfway (the user made, its account row not) leaves a person
            // with no way in: remove them and give the invite back.
            if (entry?.userId) {
              const uid = entry.userId;
              const linked = db
                .select({ id: authSchema.account.id })
                .from(authSchema.account)
                .where(eq(authSchema.account.userId, uid))
                .get();
              if (!linked) {
                db.delete(authSchema.user).where(eq(authSchema.user.id, uid)).run();
                if (entry.inviteId) releaseInvite(db, entry.inviteId);
              }
            } else if (entry?.inviteId) {
              releaseInvite(db, entry.inviteId);
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
  /**
   * Sign-in failures count per name and address (set by the HTTP layer). A password change is made
   * by the signed-in person only, so it counts per account wherever it comes from.
   */
  function withIp(
    ctx: { request?: Request | undefined; headers?: Headers | undefined },
    key: string,
  ) {
    if (!key.startsWith("in:")) return key;
    const ip = (ctx.request?.headers ?? ctx.headers)?.get(CLIENT_IP_HEADER) ?? "";
    return `${key}|${ip}`;
  }
  async function guardKey(ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]) {
    if (isSignIn(ctx.path)) return signInKey(ctx);
    if (ctx.path === "/change-password") {
      const session = await getSessionFromCtx(ctx, { disableRefresh: true });
      if (session) return `pw:${session.user.id}`;
      // A bearer token is turned into a cookie only for the endpoint itself, after these hooks:
      // find the account from the token here (it is only a key; the endpoint still authenticates).
      const auth = (ctx.request?.headers ?? ctx.headers)?.get("authorization") ?? "";
      const token = /^bearer\s+([^.\s]+)/i.exec(auth)?.[1];
      const found = token
        ? await ctx.context.internalAdapter.findSession(decodeURIComponent(token))
        : null;
      return found ? `pw:${found.user.id}` : null;
    }
    return null;
  }

  // Mail goes out in the background: answering only after the send would tell, by its timing,
  // whether an address has an account (engineering §7.1).
  const lastSent = new Map<string, number>();
  const send = (kind: string, m: { to: string; subject: string; text: string }) => {
    if (!mailer || m.to.endsWith(`@${NO_EMAIL_DOMAIN}`)) return;
    const key = `${kind}:${m.to.toLowerCase()}`;
    const t = Date.now();
    if (t - (lastSent.get(key) ?? 0) < MAIL_INTERVAL_MS) return;
    lastSent.set(key, t);
    void mailer.send(m).catch((e: Error) => log?.(`E-mail could not be sent: ${e.message}`));
  };
  const publicInstance = config.MODE === "public";
  // No telemetry: an environment variable must not switch it on either.
  delete process.env.BETTER_AUTH_TELEMETRY;
  return betterAuth({
    appName: PRODUCT_NAME,
    secret: authSecret(secretKey),
    baseURL: publicUrl,
    // Before the wizard has stored a public address, Better Auth warns on every start that it has
    // none and uses the request's. That is how it is meant to work here, so only that line is dropped.
    logger: {
      log: (level, message, ...args) => {
        if (level === "warn" && message.includes("Base URL is not set")) return;
        const out =
          level === "error" ? console.error : level === "warn" ? console.warn : console.log;
        out(
          `${new Date().toISOString()} ${level.toUpperCase()} [Better Auth]: ${message}`,
          ...args,
        );
      },
    },
    // The public address, and the address a request came in on, as checkOrigin does for the API:
    // someone who set a public address can still sign in on the local one (http://192.168.x.y).
    // Another site's Origin never equals our own host, so cross-site requests stay refused.
    trustedOrigins: (request) => {
      const origins = publicUrl ? [publicUrl] : [];
      if (request) origins.push(new URL(request.url).origin);
      return origins;
    },
    basePath: "/api/auth",
    database: drizzleAdapter(db, { provider: "sqlite", schema: authSchema }),
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true,
      // Self-hosted: accounts come from the wizard and invites only. Public instance: open sign-up.
      disableSignUp: config.MODE === "selfhosted",
      minPasswordLength: 10,
      // Public instance: without auto sign-in, sign-up answers the same whether or not the address is
      // already taken, so it cannot be used to find out who has an account (engineering §7.1).
      autoSignIn: config.MODE !== "public",
      // Public instance: the address must be confirmed before the account can be used.
      requireEmailVerification: publicInstance,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      // A new password means a new start: passkeys someone else may have added go too.
      onPasswordReset: async ({ user: u }) => {
        db.delete(authSchema.passkey).where(eq(authSchema.passkey.userId, u.id)).run();
        // Likewise the provider links (Jellyfin, OIDC): someone with a stolen session may have
        // added one, and it would outlive the reset. Signing in with the new password stays.
        db.delete(authSchema.account)
          .where(
            and(
              eq(authSchema.account.userId, u.id),
              ne(authSchema.account.providerId, "credential"),
            ),
          )
          .run();
      },
      ...(mailer
        ? { sendResetPassword: async ({ user, url }) => send("reset", resetMail(user.email, url)) }
        : {}),
    },
    ...(mailer
      ? {
          emailVerification: {
            sendOnSignUp: true,
            // A sign-in before confirming sends the link again, at most every ten minutes.
            sendOnSignIn: true,
            sendVerificationEmail: async ({ user, url }) =>
              send("verify", verifyMail(user.email, url)),
          },
        }
      : {}),
    // Signing in through a provider links to an existing account by e-mail only when the provider
    // vouches for the address and ours is confirmed too. Explicit linking from Account may bring
    // another address (allowDifferentEmails), since the person is signed in already.
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: [],
        requireLocalEmailVerified: true,
        allowDifferentEmails: true,
        updateUserInfoOnLink: false,
      },
    },
    ...(publicUrl && oidc.length ? { onAPIError: { errorURL: `${publicUrl}/sign-in` } } : {}),
    databaseHooks: {
      session: { create: { after: async (s) => onSession?.(s.userId) } },
      user: {
        create: {
          // Who may be made from a provider's profile: the provider's own rule, or an invite.
          before: async (u, ctx) => {
            const provider = ctx?.path?.startsWith("/callback/")
              ? oidcById.get(String(ctx.params?.id ?? ""))
              : undefined;
            if (!provider || !signIn) return;
            if (u.email.toLowerCase().endsWith(`@${NO_EMAIL_DOMAIN}`)) {
              refuse("reserved_email", "That e-mail address cannot be used");
            }
            const token = (await getOAuthState())?.inviteToken;
            let invite =
              typeof token === "string" ? openInvite(db, token, signIn.now()) : undefined;
            // An invite for one address needs that address, confirmed by the provider.
            if (invite?.email && !(u.emailVerified && invite.email === u.email.toLowerCase())) {
              invite = undefined;
            }
            const claimed = invite ? claimInvite(db, invite.id, signIn.now()) : false;
            if (!claimed && provider.newAccounts !== "open") {
              refuse("sign_up_not_allowed", "New accounts need an invite");
            }
            // The person this callback makes: their first account row is not an implicit link.
            flows.set(stateOf(ctx), {
              email: u.email.toLowerCase(),
              ...(claimed && invite ? { inviteId: invite.id } : {}),
            });
            const wanted = preferred.get(u.email.toLowerCase())?.name;
            preferred.delete(u.email.toLowerCase());
            const name = uniqueUsername(db, wanted || u.name || u.email.split("@")[0] || "");
            return {
              data: {
                ...u,
                role: claimed && invite ? invite.role : ROLES.member,
                username: name,
                displayUsername: name,
              },
            };
          },
          after: async (u, ctx) => {
            const entry = flows.get(stateOf(ctx));
            if (!entry || entry.email !== u.email.toLowerCase()) return;
            entry.userId = u.id;
            if (entry.inviteId) inviteUsedBy(db, entry.inviteId, u.id);
          },
        },
      },
      account: {
        create: {
          // A sign-in must not attach to a person through the placeholder address of an account
          // that has none (explicit linking from Account does not come through here).
          before: async (a, ctx) => {
            if (!ctx?.path?.startsWith("/callback/") || !oidcById.has(String(ctx.params?.id)))
              return;
            if ((await getOAuthState())?.link) return;
            const owner = await ctx.context.internalAdapter.findUserById(a.userId);
            if (owner && flows.get(stateOf(ctx))?.email === owner.email.toLowerCase()) return;
            if (owner?.email.toLowerCase().endsWith(`@${NO_EMAIL_DOMAIN}`)) {
              refuse("reserved_email", "That e-mail address cannot be used");
            }
            // An admin links providers from Account, signed in; never by a matching address.
            if (isAdminRole((owner as { role?: string | null } | null)?.role)) {
              refuse("account_not_linked", "Link this provider from your account page");
            }
          },
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "memory",
      // Per address (our trusted client IP): enough for a household, not for a bot.
      customRules: {
        "/sign-up/email": { window: 3600, max: 5 },
        // Every way of signing in, per address. Successful sign-ins count too, and behind a proxy
        // that is not trusted a whole household shares one address, so this is generous: the
        // counter of wrong passwords per username is the real brake on guessing.
        "/sign-in/*": { window: 900, max: 30 },
        "/request-password-reset": { window: 3600, max: 5 },
        "/send-verification-email": { window: 3600, max: 5 },
        // Also a way to test a password for someone holding a session.
        "/change-password": { window: 900, max: 5 },
        // Signing in with a passkey: the options are cheap, a verification is not.
        "/passkey/generate-authenticate-options": { window: 60, max: 20 },
        "/passkey/verify-authentication": { window: 900, max: 10 },
        "/passkey/verify-registration": { window: 3600, max: 10 },
        // The way back from an OIDC provider.
        "/callback/*": { window: 900, max: 30 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      useSecureCookies: publicUrl?.startsWith("https://") ?? false,
      // The Origin check always runs, tests included (Better Auth turns it off under NODE_ENV=test).
      disableOriginCheck: false,
    },
    plugins: [
      admin({ defaultRole: ROLES.member, adminRoles: [ROLES.admin] }),
      bearer(),
      passwordGuard,
      oauthGuard,
      // People sign in with a username; the e-mail address is optional (design: wizard step 2).
      username({ minUsernameLength: 3, maxUsernameLength: 32 }),
      // Quick user switching on a shared device: several accounts signed in at once,
      // one of them active.
      multiSession({ maximumSessions: 5 }),
      // Passkeys (ADR 0009): bound to the public address, never to what a request claims to come
      // from, so only once that address is known. A passkey that does not prove the person (PIN,
      // fingerprint, face) is refused: on a shared device a bare touch is not enough.
      ...(publicUrl
        ? [
            passkey({
              rpName: PRODUCT_NAME,
              rpID: new URL(publicUrl).hostname,
              origin: new URL(publicUrl).origin,
              authenticatorSelection: { residentKey: "required", userVerification: "required" },
              registration: {
                afterVerification: async ({ verification }) => {
                  if (!verification.registrationInfo?.userVerified) {
                    throw new APIError("BAD_REQUEST", { message: "User verification is required" });
                  }
                },
              },
              authentication: {
                afterVerification: async ({ verification }) => {
                  if (!verification.authenticationInfo.userVerified) {
                    throw new APIError("UNAUTHORIZED", {
                      message: "User verification is required",
                    });
                  }
                },
              },
            }),
          ]
        : []),
      ...(oidc.length
        ? [
            genericOAuth({
              config: oidc.map((p) => ({
                providerId: p.id,
                name: p.name,
                discoveryUrl: `${p.issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`,
                clientId: p.clientId,
                clientSecret: p.clientSecret,
                scopes: ["openid", "profile", "email"],
                pkce: true,
                requireIdTokenVerification: true,
                // A sign-up only when the request asks, and then the rules above decide.
                disableImplicitSignUp: true,
                redirectURI: `${publicUrl}/api/auth/callback/${p.id}`,
                // The username plugin checks a `username` it sees on the profile before our hook
                // can make it unique, so the provider's preferred name is kept aside here instead.
                mapProfileToUser: (profile: object) => {
                  const raw = profile as { preferred_username?: unknown; email?: unknown };
                  if (typeof raw.preferred_username === "string" && typeof raw.email === "string") {
                    rememberPreferred(raw.email, raw.preferred_username);
                  }
                  return {};
                },
              })),
            }),
          ]
        : []),
      ...(signIn?.jellyfin ? [jellyfinSignIn(signIn.jellyfin)] : []),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
