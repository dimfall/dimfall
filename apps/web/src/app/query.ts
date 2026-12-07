import {
  dehydrate,
  hydrate,
  MutationCache,
  onlineManager,
  QueryClient,
} from "@tanstack/react-query";
import { kv } from "../platform/index.ts";
import { ApiProblem } from "./api.ts";

const DAY = 86_400_000;
const CACHE_KEY = "query-cache";
declare const __API_HASH__: string;
/** Changes with the API's shape (vite.config.ts), so an old saved answer never meets new code. */
const BUSTER = `api-${__API_HASH__}`;

/** A client error will not get better by waiting; only network trouble and 5xx are retried. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiProblem && error.status >= 400 && error.status < 500) return false;
  // No TMDB key: asking again will not make one. Say so at once instead of loading on.
  if (error instanceof ApiProblem && error.code === "tmdb_key_unusable") return false;
  return failureCount < 3;
}

/**
 * A write (a mark, an undo) is kept while the server cannot take it: no connection, or a server
 * that answers 5xx while it restarts behind a proxy. Only an answer that says the write itself is
 * wrong (4xx) ends it; then the person is told (`WriteFailures`). About 10 minutes in all.
 */
export function writeRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiProblem && error.status >= 400 && error.status < 500) return false;
  return failureCount < 25;
}

/** 1, 2, 4 … seconds between tries, at most 30. */
export const writeRetryDelay = (attempt: number) => Math.min(1000 * 2 ** attempt, 30_000);

/**
 * One query client for the app. Reads keep their last answer for a week so screens open offline;
 * writes (marks, undo) wait while offline and are sent when the connection returns, in order
 * (engineering §4). Paused writes are saved to IndexedDB and survive a reload.
 */
export const queryClient = new QueryClient({
  mutationCache: new MutationCache(),
  defaultOptions: {
    queries: {
      retry: shouldRetry,
      staleTime: 30_000,
      gcTime: 7 * DAY,
      refetchOnWindowFocus: false,
      networkMode: "offlineFirst",
    },
    mutations: {
      retry: writeRetry,
      retryDelay: writeRetryDelay,
      networkMode: "online",
      gcTime: 7 * DAY,
    },
  },
});

/** Mutation keys, so paused writes can find their function again after a reload. */
export const mutationKeys = {
  addEvents: ["events", "add"] as const,
  deleteEvents: ["events", "delete"] as const,
  restoreEvents: ["events", "restore"] as const,
  setStatus: ["library", "status"] as const,
  setOpinion: ["opinions", "set"] as const,
};

/** Whether a mutation is one of the queued writes above. */
export const isQueuedWrite = (key: readonly unknown[] | undefined) =>
  !!key &&
  Object.values(mutationKeys).some(
    (k) => k.length === key.length && k.every((x, i) => x === key[i]),
  );

interface Saved {
  at: number;
  buster: string;
  state: ReturnType<typeof dehydrate>;
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** Writes the cache to IndexedDB, at most once a second. */
function schedulePersist(client: QueryClient) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const state = dehydrate(client, {
      shouldDehydrateMutation: (m) => m.state.isPaused || m.state.status === "pending",
      shouldDehydrateQuery: (q) => q.state.status === "success",
    });
    void kv.set(CACHE_KEY, { at: Date.now(), buster: BUSTER, state } satisfies Saved);
  }, 1000);
}

/**
 * Restores the saved cache and starts saving it. Paused writes are resumed once their functions
 * are registered (see `registerMutationDefaults`) and the browser is online.
 */
export async function restoreCache(client: QueryClient = queryClient): Promise<void> {
  const saved = await kv.get<Saved>(CACHE_KEY);
  if (saved && saved.buster === BUSTER && Date.now() - saved.at < 7 * DAY) {
    // A write that was retrying when the page closed is saved as pending, not paused; only paused
    // ones are resumed, so mark them all paused: each is sent again below.
    for (const mu of saved.state.mutations) {
      if (mu.state.status === "pending") mu.state.isPaused = true;
    }
    hydrate(client, saved.state);
    // What was saved shows at once, but it may be up to a second behind the last change and older
    // than the server: treat it all as stale so the screens in use ask again.
    void client.invalidateQueries();
  }
  client.getQueryCache().subscribe(() => schedulePersist(client));
  client.getMutationCache().subscribe(() => schedulePersist(client));
  await client.resumePausedMutations();
}

/** Forget the saved cache (sign-out): the next person on this device starts clean. */
export async function forgetCache(client: QueryClient = queryClient) {
  clearTimeout(timer);
  client.clear();
  await kv.del(CACHE_KEY);
}

export { onlineManager };
