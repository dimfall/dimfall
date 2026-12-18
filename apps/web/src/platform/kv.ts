/**
 * A small key-value store on IndexedDB for the offline cache and the mutation queue. Browser
 * APIs live in `platform/` only (ADR 0010); a native shell can swap this for its own storage.
 * Every call survives a missing or blocked IndexedDB: it then behaves as an empty store.
 */
const DB = "dimfall";
const STORE = "kv";

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let db: Promise<IDBDatabase | null> | undefined;

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  db ??= open();
  const d = await db;
  if (!d) return undefined;
  return new Promise<T | undefined>((resolve) => {
    try {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** `get`, `set` and `del` by key; values are stored as structured clones. */
export const kv = {
  get: <T>(key: string) => run("readonly", (s) => s.get(key)) as Promise<T | undefined>,
  set: async (key: string, value: unknown) =>
    void (await run("readwrite", (s) => s.put(value, key))),
  del: async (key: string) => void (await run("readwrite", (s) => s.delete(key))),
};

/** Forget everything stored for this browser (sign-out). */
export async function clearAll() {
  await run("readwrite", (s) => s.clear());
}

/** Drops the service worker's cached pictures (posters of one person's library) on this device. */
export async function clearImageCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  await caches.delete("images").catch(() => false);
}
