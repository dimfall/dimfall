import { isAPIError } from "better-auth/api";
import type { AuthService } from "../auth/service.ts";
import { ApiError } from "./errors.ts";

const TRIES = 5;
const WINDOW_MS = 15 * 60_000;

/**
 * The password, checked with one limit wherever an account action asks for it (deleting the
 * account, adding a passkey, changing the switch PIN): wrong ones are counted per person, so a
 * stolen session cannot guess its way into any of them.
 */
export function createPasswordCheck(o: { authService: AuthService; now: () => number }) {
  const misses = new Map<string, number[]>();
  return async function checkPassword(userId: string, password: string, headers: Headers) {
    // The attempt is written down before the check, so parallel guesses all count.
    const recent = (misses.get(userId) ?? []).filter((t) => o.now() - t < WINDOW_MS);
    if (recent.length >= TRIES) {
      throw new ApiError(429, "too_many_attempts", "Too many wrong passwords; try again later");
    }
    misses.set(userId, [...recent, o.now()]);
    try {
      await o.authService.auth.api.verifyPassword({ body: { password }, headers });
    } catch (e) {
      if (!isAPIError(e)) throw e;
      throw new ApiError(403, "wrong_password", "That is not your password");
    }
    misses.delete(userId);
  };
}

export type CheckPassword = ReturnType<typeof createPasswordCheck>;
