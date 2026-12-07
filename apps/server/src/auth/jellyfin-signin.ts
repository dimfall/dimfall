import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, eq } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import * as z from "zod";
import { account } from "../db/schema/auth.ts";
import {
  claimInvite,
  inviteUsedBy,
  JELLYFIN_ID,
  type NewAccounts,
  openInvite,
  releaseInvite,
  uniqueUsername,
} from "./sign-in-settings.ts";

/** What went wrong asking Jellyfin: the code of the integration's own failure. */
export interface JellyfinFailure {
  code: string;
  message: string;
  retryAfter?: number | undefined;
}

export interface JellyfinSignInDeps {
  db: NodeSQLiteDatabase;
  now: () => number;
  /** The server and the new-account rule while sign-in with Jellyfin is on; null when it is not. */
  active: () => { serverId: string; newAccounts: NewAccounts } | null;
  /** Jellyfin's own check of the password (limits and logout included); throws a failure. */
  authenticate: (
    username: string,
    password: string,
  ) => Promise<{ serverId: string; remoteId: string; name: string }>;
  /** An address that can never receive mail, unique by a random part. */
  placeholderEmail: (username: string) => string;
  /** Runs work one at a time per key (one process), so a check and what follows it are one step. */
  exclusive: <T>(key: string, work: () => Promise<T>) => Promise<T>;
  /** A person who signs in also gets their history from that server, unless they have it already. */
  linkForTracking: (serverId: string, userId: string, remoteId: string) => Promise<void>;
}

const failure = (e: unknown): e is JellyfinFailure =>
  typeof e === "object" && e !== null && "code" in e && "message" in e;

/**
 * Sign in with Jellyfin (brief sso-server): `POST /sign-in/jellyfin`. It lives in Better Auth so the
 * `/sign-in/*` limits and the wrong-password count per username apply. The password goes to Jellyfin
 * and nowhere else; nothing of it is kept.
 */
export function jellyfinSignIn(d: JellyfinSignInDeps) {
  return {
    id: "jellyfin-sign-in",
    endpoints: {
      signInJellyfin: createAuthEndpoint(
        "/sign-in/jellyfin",
        {
          method: "POST",
          body: z.object({
            username: z.string().trim().min(1).max(100),
            password: z.string().min(1).max(512),
            inviteToken: z.string().max(200).optional(),
            // The person chose to make a new account for a Jellyfin user nobody linked yet.
            create: z.boolean().optional(),
          }),
        },
        async (ctx) => {
          const on = d.active();
          if (!on) {
            throw new APIError("NOT_FOUND", {
              code: "not_enabled",
              message: "Sign in with Jellyfin is not switched on",
            });
          }
          const { username, password, inviteToken, create } = ctx.body;
          let who: { serverId: string; remoteId: string; name: string };
          try {
            who = await d.authenticate(username, password);
          } catch (e) {
            if (!failure(e)) throw e;
            if (e.code === "wrong_credentials") {
              throw new APIError("UNAUTHORIZED", {
                code: "wrong_credentials",
                message: "Wrong username or password",
              });
            }
            if (e.code === "too_many_attempts") {
              throw new APIError("TOO_MANY_REQUESTS", {
                code: "too_many_attempts",
                message: "Too many wrong passwords: try again later",
              });
            }
            throw new APIError("BAD_GATEWAY", {
              code: "jellyfin_unavailable",
              message: "The Jellyfin server could not be asked",
            });
          }

          const accountId = `${who.serverId}:${who.remoteId}`;
          // One at a time per Jellyfin user, looking again inside: two first sign-ins at once must
          // make one person, not two.
          const userId = await d.exclusive(`${JELLYFIN_ID}:${accountId}`, async () => {
            const linked = d.db
              .select()
              .from(account)
              .where(and(eq(account.providerId, JELLYFIN_ID), eq(account.accountId, accountId)))
              .get();
            if (linked) return linked.userId;
            // Nobody linked this Jellyfin user: an account is made only when the admin allows it,
            // or an invite is shown. An invite for one address cannot be met by Jellyfin.
            let invite = inviteToken ? openInvite(d.db, inviteToken, d.now()) : undefined;
            if (invite?.email) invite = undefined;
            if (!invite && on.newAccounts !== "open") {
              throw new APIError("UNAUTHORIZED", {
                code: "no_linked_account",
                message: "This Jellyfin user has no account here",
              });
            }
            // Without an invite, someone who already has an account here would otherwise get a
            // second one by accident: they say first that a new account is what they want.
            if (!invite && !create) {
              throw new APIError("CONFLICT", {
                code: "new_account_confirm",
                message: "No account here uses this Jellyfin user: make a new one, or link it",
              });
            }
            const claimed = invite ? claimInvite(d.db, invite.id, d.now()) : false;
            if (!claimed && on.newAccounts !== "open") {
              throw new APIError("UNAUTHORIZED", {
                code: "no_linked_account",
                message: "This Jellyfin user has no account here",
              });
            }
            let id: string;
            try {
              const name = uniqueUsername(d.db, who.name || username);
              // A random part, so the placeholder can never clash with another address.
              const created = await ctx.context.internalAdapter.createUser(
                {
                  name: who.name || username,
                  email: d.placeholderEmail(name),
                  emailVerified: false,
                  role: claimed && invite ? invite.role : "member",
                  username: name,
                  displayUsername: name,
                } as never,
                { method: "jellyfin" },
              );
              id = created.id;
              await ctx.context.internalAdapter.createAccount({
                userId: id,
                providerId: JELLYFIN_ID,
                accountId,
              });
            } catch (e) {
              if (claimed && invite) releaseInvite(d.db, invite.id);
              throw e;
            }
            if (claimed && invite) inviteUsedBy(d.db, invite.id, id);
            return id;
          });

          const user = await ctx.context.internalAdapter.findUserById(userId);
          if (!user) {
            throw new APIError("UNAUTHORIZED", {
              code: "no_linked_account",
              message: "This Jellyfin user has no account here",
            });
          }
          await d.linkForTracking(who.serverId, userId, who.remoteId);
          const session = await ctx.context.internalAdapter.createSession(userId);
          if (!session) {
            throw new APIError("INTERNAL_SERVER_ERROR", { message: "The session was not made" });
          }
          await setSessionCookie(ctx, { session, user });
          return ctx.json({
            redirect: false,
            token: session.token,
            user: { id: user.id, name: user.name, email: user.email },
          });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
