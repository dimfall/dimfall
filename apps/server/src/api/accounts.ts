import { isAPIError } from "better-auth/api";
import { NO_EMAIL_DOMAIN } from "../auth/auth.ts";
import type { AuthService } from "../auth/service.ts";
import { ApiError } from "./errors.ts";

/** Creates an account through Better Auth, for the setup wizard and sign-up. */

/** What a new account needs. */
export interface NewAccount {
  name: string;
  username: string;
  /** Optional: without one the account gets an address that can never receive mail. */
  email?: string | undefined;
  password: string;
  role: string;
}

/**
 * Creates an account on the server side (wizard, invites). Better Auth's own sign-up stays closed
 * on self-hosted instances; its admin `createUser` without a request context skips the session
 * check, which is what we want here and nowhere else.
 */
export async function createAccount(authService: AuthService, a: NewAccount): Promise<string> {
  try {
    const username = a.username.toLowerCase();
    const res = await authService.auth.api.createUser({
      body: {
        name: a.name,
        email: a.email ?? `${username}@${NO_EMAIL_DOMAIN}`,
        password: a.password,
        role: a.role as "admin",
        data: { username, displayUsername: a.username },
      },
    });
    return res.user.id;
  } catch (e) {
    if (isAPIError(e)) {
      const code = String(e.body?.code ?? "account_rejected").toLowerCase();
      const status = e.statusCode === 400 && code.includes("exist") ? 409 : 422;
      throw new ApiError(status, code, "The account could not be created", e.body?.message);
    }
    throw e;
  }
}
