/**
 * Notes when forwarded headers (X-Forwarded-For and friends) arrive from a peer that is not a
 * trusted proxy. They are then ignored, as they must be, but it usually means a reverse proxy is
 * running without TRUSTED_PROXIES being set: every person would look like the proxy, and rate
 * limits and secure cookies would not work as they should. The System page says so.
 */
export function createProxyWatch(now: () => number) {
  let last: { peer: string; at: number } | null = null;
  return {
    note(peer: string) {
      last = { peer, at: now() };
    },
    /** The most recent such peer in the last day, or null. */
    status(): { untrustedPeer: string | null; seenAt: number | null } {
      if (!last || now() - last.at > 86_400_000) return { untrustedPeer: null, seenAt: null };
      return { untrustedPeer: last.peer, seenAt: last.at };
    },
  };
}

export type ProxyWatch = ReturnType<typeof createProxyWatch>;
