import {
  dehydrate,
  hydrate,
  MutationCache,
  onlineManager,
  QueryClient,
} from "@tanstack/react-query";
import { kv, onPageHide } from "../platform/index.ts";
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
      gcTime: 5 * 60_000,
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

/**
 * Held writes have their own entry and version. The read cache is thrown away when the API
 * changes or after a week; the writes never are, or an update would drop marks made offline.
 */
const WRITES_KEY = "query-writes";
const WRITES_VERSION = 1;

interface SavedWrites {
  at: number;
  version: number;
  state: ReturnType<typeof dehydrate>;
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** Big or rarely useful answers stay out of the saved copy: it is rewritten often and cloned whole. */
const NOT_SAVED = new Set(["library", "diary", "title"]);

/** "Nothing is connected" holds only until someone links: never carried over to the next visit. */
const isSessionOnly = (key: readonly unknown[]) =>
  (key[0] === "server-labels" && key[1] === "connected") ||
  (key[0] === "server-places" && key[1] === "linked");

function saveReads(client: QueryClient) {
  const state = dehydrate(client, {
    shouldDehydrateMutation: () => false,
    shouldDehydrateQuery: (q) =>
      q.state.status === "success" &&
      !NOT_SAVED.has(String(q.queryKey[0])) &&
      !isSessionOnly(q.queryKey),
  });
  return kv.set(CACHE_KEY, { at: Date.now(), buster: BUSTER, state } satisfies Saved);
}

function saveWrites(client: QueryClient) {
  const state = dehydrate(client, {
    shouldDehydrateMutation: (m) =>
      isQueuedWrite(m.options.mutationKey) && (m.state.isPaused || m.state.status === "pending"),
    shouldDehydrateQuery: () => false,
  });
  return kv.set(WRITES_KEY, {
    at: Date.now(),
    version: WRITES_VERSION,
    state,
  } satisfies SavedWrites);
}

/** Writes the read cache to IndexedDB, at most once a second, when the browser is idle. */
function schedulePersist(client: QueryClient) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const run = () => void saveReads(client);
    if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 2000 });
    else run();
  }, 1000);
}

/** Saves everything now: before the page goes away or reloads for an update. */
export async function saveNow(client: QueryClient = queryClient) {
  clearTimeout(timer);
  await Promise.all([saveReads(client), saveWrites(client)]);
}

/** Writes saved as pending were being sent when the page closed: resume them like paused ones. */
function asPaused(state: ReturnType<typeof dehydrate>) {
  for (const mu of state.mutations) {
    if (mu.state.status === "pending") mu.state.isPaused = true;
  }
  return state;
}

/**
 * Restores the saved cache and starts saving it. Paused writes are resumed once their functions
 * are registered (see `registerMutationDefaults`) and the browser is online.
 */
export async function restoreCache(client: QueryClient = queryClient): Promise<void> {
  const [saved, writes] = await Promise.all([
    kv.get<Saved>(CACHE_KEY),
    kv.get<SavedWrites>(WRITES_KEY),
  ]);
  if (saved && saved.buster === BUSTER && Date.now() - saved.at < 7 * DAY) {
    // A copy saved by an earlier version may still hold what is no longer saved.
    const queries = saved.state.queries.filter((x) => !isSessionOnly(x.queryKey));
    hydrate(client, { queries, mutations: [] });
    // What was saved shows at once, but it may be up to a second behind the last change and older
    // than the server: treat it all as stale so the screens in use ask again.
    void client.invalidateQueries();
  }
  if (writes?.version === WRITES_VERSION) {
    hydrate(client, asPaused({ ...writes.state, queries: [] }));
  } else if (saved?.state.mutations.length) {
    // Saved by a version that kept writes in the cache entry: take them over, whatever its age.
    hydrate(client, asPaused({ ...saved.state, queries: [] }));
  }
  // Only a new answer changes what is worth saving; fetch starts, observers and the like do not.
  client.getQueryCache().subscribe((e) => {
    if (e.type === "updated" && e.action.type === "success") schedulePersist(client);
  });
  // Writes are few and must not be lost: saved on every change, without waiting.
  client.getMutationCache().subscribe(() => void saveWrites(client));
  onPageHide(() => void saveNow(client));
  await saveWrites(client);
  // Not awaited: the order is fixed once the writes are back in the cache, and sending them can
  // wait on a server that is not reachable.
  void client.resumePausedMutations();
}

/** Forget the saved cache and writes (sign-out): the next person on this device starts clean. */
export async function forgetCache(client: QueryClient = queryClient) {
  clearTimeout(timer);
  client.clear();
  await Promise.all([kv.del(CACHE_KEY), kv.del(WRITES_KEY)]);
}

export { onlineManager };
