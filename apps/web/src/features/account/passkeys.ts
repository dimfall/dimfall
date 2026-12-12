// Browser side of passkey registration and sign-in, with outcomes the screens can word.
import {
  passkeySignInOptions,
  verifyPasskeyRegistration,
  verifyPasskeySignIn,
} from "@dimfall/api-client";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { createPasskey, getPasskey, PasskeyCancelled } from "../../platform/passkey.ts";

/** The ways a passkey action can end, for the screens to word. */
export type PasskeyOutcome =
  | "done"
  | "cancelled"
  | "failed"
  | "too-many"
  | "stale"
  | "wrong-password"
  | "exists"
  | "banned";

/**
 * Adds a passkey for the signed-in person on this device. The password comes first: a session
 * someone else got hold of must not be able to add a way in that outlives a password reset.
 */
export async function addPasskey(name: string, password: string): Promise<PasskeyOutcome> {
  let options: Record<string, unknown>;
  try {
    options = unwrap(
      await api.POST("/account/passkey-options", { body: { password, name } }),
    ) as Record<string, unknown>;
  } catch (e) {
    const code = problemCode(e);
    if (code === "wrong_password") return "wrong-password";
    if (code === "too_many_attempts") return "too-many";
    // Better Auth wants a session made recently; an old one has to sign in again first.
    if (code === "passkey_refused") return "stale";
    return "failed";
  }
  try {
    const answer = await createPasskey(options);
    const saved = await verifyPasskeyRegistration(answer, name);
    return saved.ok ? "done" : "failed";
  } catch (e) {
    if (e instanceof PasskeyCancelled) return "cancelled";
    // The device already holds a passkey for this account.
    if (e instanceof Error && e.name === "InvalidStateError") return "exists";
    return "failed";
  }
}

/** Signs in with a passkey on this device; the session cookie is set by the server. */
export async function signInWithPasskey(): Promise<PasskeyOutcome> {
  try {
    const options = await passkeySignInOptions();
    if (!options.ok) return options.status === 429 ? "too-many" : "failed";
    const answer = await getPasskey(options.data);
    const result = await verifyPasskeySignIn(answer);
    if (result.ok) return "done";
    if (result.status === 429) return "too-many";
    return result.error.code === "BANNED_USER" ? "banned" : "failed";
  } catch (e) {
    return e instanceof PasskeyCancelled ? "cancelled" : "failed";
  }
}
