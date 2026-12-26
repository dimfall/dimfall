import { dehydrate, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const store = new Map<string, unknown>();
vi.mock("../src/platform/index.ts", async (orig) => ({
  ...(await orig<object>()),
  kv: {
    get: async (k: string) => structuredClone(store.get(k)),
    set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)),
    del: async (k: string) => void store.delete(k),
  },
}));

const { restoreCache, saveNow, forgetCache, mutationKeys } = await import("../src/app/query.ts");
const { dropServerLabels } = await import("../src/features/browse/serverLabels.ts");

const DAY = 86_400_000;
const offline = () =>
  new QueryClient({ defaultOptions: { mutations: { networkMode: "online", retry: false } } });

/** A client with one write held while offline, as the app has it before a reload. */
async function heldWrite() {
  const { onlineManager } = await import("@tanstack/react-query");
  onlineManager.setOnline(false);
  const c = offline();
  c.mount();
  void c
    .getMutationCache()
    .build(c, { mutationKey: mutationKeys.addEvents, mutationFn: async () => ({}) })
    .execute({ events: [{ id: "w1" }] })
    .catch(() => {});
  await Promise.resolve();
  return c;
}

const writesIn = (c: QueryClient) =>
  c
    .getMutationCache()
    .getAll()
    .map((m) => (m.state.variables as { events: { id: string }[] }).events[0]?.id);

beforeEach(() => store.clear());
afterEach(async () => {
  const { onlineManager } = await import("@tanstack/react-query");
  onlineManager.setOnline(true);
});

describe("held writes", () => {
  test("are saved at once, under their own key, without waiting for the debounce", async () => {
    const c = await heldWrite();
    await restoreCache(c);
    await saveNow(c);
    expect(store.has("query-writes")).toBe(true);
    const next = offline();
    await restoreCache(next);
    expect(writesIn(next)).toEqual(["w1"]);
  });

  test("survive a new version of the API, which only drops the read cache", async () => {
    const c = await heldWrite();
    c.setQueryData(["x"], 1);
    await restoreCache(c);
    await saveNow(c);
    const saved = store.get("query-cache") as { buster: string };
    store.set("query-cache", { ...saved, buster: "api-older" });
    const next = offline();
    await restoreCache(next);
    expect(next.getQueryData(["x"])).toBeUndefined();
    expect(writesIn(next)).toEqual(["w1"]);
  });

  test("survive more than a week offline", async () => {
    const c = await heldWrite();
    await restoreCache(c);
    await saveNow(c);
    const w = store.get("query-writes") as { at: number };
    store.set("query-writes", { ...w, at: Date.now() - 30 * DAY });
    const next = offline();
    await restoreCache(next);
    expect(writesIn(next)).toEqual(["w1"]);
  });

  test("saved by an older version in the shared entry are taken over, whatever its buster", async () => {
    const c = await heldWrite();
    const state = dehydrate(c, { shouldDehydrateMutation: () => true });
    store.set("query-cache", { at: Date.now() - 10 * DAY, buster: "api-older", state });
    const next = offline();
    await restoreCache(next);
    expect(writesIn(next)).toEqual(["w1"]);
  });

  test("are forgotten on sign-out, with the cache", async () => {
    const c = await heldWrite();
    await restoreCache(c);
    await saveNow(c);
    await forgetCache(c);
    expect(store.size).toBe(0);
  });
});

describe("poster labels", () => {
  const flag = ["server-labels", "connected"];

  test("'nothing is connected' is never carried to the next visit", async () => {
    const c = offline();
    await restoreCache(c);
    c.setQueryData(flag, false);
    c.setQueryData(["x"], 1);
    await saveNow(c);
    const next = offline();
    await restoreCache(next);
    expect(next.getQueryData(["x"])).toBe(1);
    expect(next.getQueryData(flag)).toBeUndefined();
  });

  test("and is forgotten when a link changes", () => {
    const c = offline();
    c.setQueryData(flag, false);
    dropServerLabels(c);
    expect(c.getQueryData(flag)).toBeUndefined();
  });
});
