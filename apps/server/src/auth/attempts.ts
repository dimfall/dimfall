/**
 * Failures per key (a username, an account) inside a fixed window. Reaching the limit locks the key
 * for the rest of the window; a success clears it. In memory: a restart forgives, which is fine for
 * a brake on guessing (engineering §7.1).
 */
export function createAttempts(o: { max: number; windowMs: number; now?: () => number }) {
  const now = o.now ?? Date.now;
  const seen = new Map<string, { count: number; since: number }>();

  const live = (key: string) => {
    const e = seen.get(key);
    if (e && now() - e.since >= o.windowMs) {
      seen.delete(key);
      return undefined;
    }
    return e;
  };

  return {
    locked: (key: string) => (live(key)?.count ?? 0) >= o.max,
    fail(key: string) {
      const e = live(key);
      if (e) e.count += 1;
      else {
        // Names are typed by strangers: the table must not grow without bound.
        if (seen.size >= 10_000) {
          for (const [k, v] of seen) if (now() - v.since >= o.windowMs) seen.delete(k);
          if (seen.size >= 10_000) seen.clear();
        }
        seen.set(key, { count: 1, since: now() });
      }
    },
    clear: (key: string) => void seen.delete(key),
  };
}

export type Attempts = ReturnType<typeof createAttempts>;
