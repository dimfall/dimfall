import { onlineManager, QueryClient } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { mutationKeys } from "../src/app/query.ts";
import { keys } from "../src/features/tracking/keys.ts";
import { createServerChanges } from "../src/features/tracking/serverChanges.ts";

type Page = {
  events: { titleKey: string }[];
  titles: { titleKey: string }[];
  opinions: { titleKey: string }[];
  preferences: null;
  nextCursor: string;
  more: boolean;
};
const page = (cursor: string, titleKeys: string[] = [], more = false): Page => ({
  events: titleKeys.map((titleKey) => ({
    id: `e-${titleKey}`,
    titleKey,
    episodeId: 1,
    watchedAt: "2026-12-01T20:00:00.000Z",
    precision: "exact",
    deleted: false,
    updatedAt: "2026-12-01T20:00:00.000Z",
    // biome-ignore lint/suspicious/noExplicitAny: a minimal row is enough here
  })) as any,
  titles: [],
  opinions: [],
  preferences: null,
  nextCursor: cursor,
  more,
});

/** What the server answers next, by the cursor it was asked with. */
let answer: (cursor: string | null) => Page = (c) => page(c ?? "c0");
const asked: (string | null)[] = [];
const server = setupServer(
  http.get("*/api/v1/sync", ({ request }) => {
    const params = new URL(request.url).searchParams;
    // The head question answers where the server is, as the cursor "c0".
    if (params.get("head") === "true") {
      asked.push("head");
      return HttpResponse.json(page("c0"));
    }
    const cursor = params.get("cursor");
    asked.push(cursor);
    return HttpResponse.json(answer(cursor));
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  asked.length = 0;
  answer = (c) => page(c ?? "c0");
  onlineManager.setOnline(true);
  setVisibility("visible");
  vi.useRealTimers();
});
afterAll(() => server.close());
beforeEach(() => onlineManager.setOnline(true));

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

let n = 0;
/** A fresh client with Up Next, Library and a title state in the cache; a new account each time. */
function setup() {
  const client = new QueryClient();
  client.setQueryData(keys.upNext, { items: [] });
  client.setQueryData([...keys.library, "all", "status"], { items: [] });
  client.setQueryData(keys.titleState("tv:1"), { status: null });
  client.setQueryData(keys.titleState("tv:2"), { status: null });
  const changes = createServerChanges(client, `user-${++n}`, { every: 60_000 });
  const stale = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated ?? false;
  return { client, changes, stale };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("changes made on the server", () => {
  test("the first look only asks where the server is, not for the whole history", async () => {
    const { changes, stale } = setup();
    expect(await changes.check(true)).toBe(false);
    expect(asked).toEqual(["head"]);
    expect(stale(keys.upNext)).toBe(false);
  });

  test("a look still under way when the follower stops saves nothing and refreshes nothing", async () => {
    const { changes, stale } = setup();
    await changes.check(true);
    let release: () => void = () => {};
    server.use(
      http.get("*/api/v1/sync", async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json(page("c9", ["tv:1"]));
      }),
    );
    const stop = changes.start();
    stop();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stale(keys.upNext)).toBe(false);
  });

  test("new viewings from the server invalidate Up Next, Library and that title", async () => {
    const { changes, stale } = setup();
    await changes.check(true);
    answer = (c) => (c === "c0" ? page("c1", ["tv:1"]) : page("c1"));
    expect(await changes.check(true)).toBe(true);
    expect(asked.at(-1)).toBe("c0");
    expect(stale(keys.upNext)).toBe(true);
    expect(stale([...keys.library, "all", "status"])).toBe(true);
    expect(stale(keys.titleState("tv:1"))).toBe(true);
    expect(stale(keys.titleState("tv:2"))).toBe(false);
  });

  test("no news: nothing is refreshed", async () => {
    const { changes, stale } = setup();
    await changes.check(true);
    expect(await changes.check(true)).toBe(false);
    expect(stale(keys.upNext)).toBe(false);
  });

  test("nothing is asked while the page is hidden, and the interval stops", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { changes } = setup();
    const stop = changes.start();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    setVisibility("hidden");
    expect(await changes.check(true)).toBe(false);
    vi.advanceTimersByTime(5 * 60_000);
    await flush();
    expect(asked).toHaveLength(1);
    stop();
  });

  test("while visible it looks again on the interval, and at once on return to the page", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { changes, stale } = setup();
    const stop = changes.start();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    vi.advanceTimersByTime(60_000);
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    setVisibility("hidden");
    answer = (c) => (c === "c0" ? page("c1", ["tv:1"]) : page("c1"));
    vi.advanceTimersByTime(10_000);
    setVisibility("visible");
    await vi.waitFor(() => expect(asked).toHaveLength(3));
    await vi.waitFor(() => expect(stale(keys.upNext)).toBe(true));
    stop();
  });

  test("writes still waiting in the queue are not refetched over", async () => {
    const { client, changes, stale } = setup();
    await changes.check(true);
    onlineManager.setOnline(false);
    void client
      .getMutationCache()
      .build(client, {
        mutationKey: mutationKeys.addEvents,
        mutationFn: async () => ({}),
        networkMode: "online",
      })
      .execute(undefined);
    await flush();
    onlineManager.setOnline(true);
    answer = (c) => (c === "c0" ? page("c1", ["tv:1"]) : page("c1"));
    // The write is still held (paused): no look at all.
    const before = asked.length;
    expect(client.isMutating()).toBe(1);
    expect(await changes.check(true)).toBe(false);
    expect(asked.length).toBe(before);
    expect(stale(keys.upNext)).toBe(false);
  });

  test("offline: nothing is asked", async () => {
    const { changes } = setup();
    onlineManager.setOnline(false);
    expect(await changes.check(true)).toBe(false);
    expect(asked).toHaveLength(0);
  });

  test("when an import the server runs ends, it looks at once", async () => {
    const { client, changes, stale } = setup();
    client.setQueryData(["me", "media-servers"], {
      servers: [{ id: "s", link: { importedAt: null } }],
    });
    const stop = changes.start();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    answer = (c) => (c === "c0" ? page("c1", ["tv:2"]) : page("c1"));
    await client.fetchQuery({
      queryKey: ["me", "media-servers"],
      queryFn: async () => ({ servers: [{ id: "s", link: { importedAt: "2026-12-17" } }] }),
    });
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    await vi.waitFor(() => expect(stale(keys.titleState("tv:2"))).toBe(true));
    stop();
  });
});
