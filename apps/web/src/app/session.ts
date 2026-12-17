import { signOut } from "@dimfall/api-client";
import type { QueryClient } from "@tanstack/react-query";
import { storage } from "../platform/index.ts";
import { clearImageCache } from "../platform/kv.ts";
import { unsubscribePush } from "../platform/push.ts";
import { api } from "./api.ts";
import { forgetCache, queryClient } from "./query.ts";

/**
 * Ends this person's use of the device. With `end` (the server's sign-out, a switch of account),
 * nothing changes unless it succeeds; then push stops in this browser and the server drops the dead
 * endpoint on its next send. Without `end`, push stops here and on the server first. Only after
 * that is everything this device kept of them forgotten. Returns false, and keeps it all, when
 * `end` fails.
 */
export async function endSessionLocally(
  end?: () => Promise<boolean>,
  client: QueryClient = queryClient,
): Promise<boolean> {
  if (end) {
    if (!(await end().catch(() => false))) return false;
    await unsubscribePush();
  } else {
    const endpoint = await unsubscribePush();
    if (endpoint) {
      await api.DELETE("/push/subscriptions", { body: { endpoint } }).catch(() => undefined);
    }
  }
  await Promise.all([forgetCache(client), clearImageCache()]).catch(() => undefined);
  rememberUser(null);
  return true;
}

const LAST_USER = "dimfall.lastUser";

/** Keeps who was last signed in on this device, so a different person signing in is noticed. */
export function rememberUser(id: string | null): void {
  storage.set(LAST_USER, id ?? "");
}

export function lastUser(): string | null {
  return storage.get(LAST_USER) || null;
}

/** Signs out on the server, then forgets everything local; false when the server did not. */
export const signOutAndForget = (client?: QueryClient) =>
  endSessionLocally(async () => (await signOut()).ok, client);
