import { uuidv7 } from "@dimfall/core";
import { dehydrate, hydrate, onlineManager, QueryClient } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { mutationKeys } from "../src/app/query.ts";
import { keys } from "../src/features/tracking/keys.ts";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { withEvents, withOpinion, withoutEvents } from "../src/features/tracking/optimistic.ts";
import type { NewEvent, TitleState } from "../src/features/tracking/types.ts";

const sent: { path: string; body: unknown }[] = [];
const server = setupServer(
  http.post("*/api/v1/events", async ({ request }) => {
    const body = (await request.json()) as { events: { id: string }[] };
    sent.push({ path: "add", body });
    return HttpResponse.json({ created: body.events.map((e) => e.id), existing: [], rejected: [] });
  }),
  http.delete("*/api/v1/events", async ({ request }) => {
    const body = (await request.json()) as { ids: string[] };
    sent.push({ path: "delete", body });
    return HttpResponse.json({ deleted: body.ids });
  }),
  http.get("*/api/v1/library/titles/:key", ({ params }) =>
    HttpResponse.json({
      titleKey: params.key,
      status: "watching",
      manualStatus: null,
      includeSpecials: false,
      watchedCount: 1,
      airedCount: 5,
      totalCount: 5,
      nextEpisodeId: 2,
      lastViewingAt: null,
      items: {},
    }),
  ),
  http.get("*/api/v1/up-next", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/library/titles", () => HttpResponse.json({ items: [] })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  sent.length = 0;
  onlineManager.setOnline(true);
});
afterAll(() => server.close());

const newClient = () => {
  const c = new QueryClient({
    defaultOptions: {
      mutations: { networkMode: "online", retry: false, gcTime: Number.POSITIVE_INFINITY },
    },
  });
  registerMutationDefaults(c);
  // QueryClientProvider does this in the app: it resumes held writes when the app is online again.
  c.mount();
  return c;
};

const event = (episodeId: number): NewEvent => ({
  id: uuidv7(),
  titleKey: "tv:9001" as NewEvent["titleKey"],
  episodeId,
  watchedAt: "2026-10-16T20:00:00.000Z",
  precision: "exact",
});

/** The title was opened before, so its state is known. */
const opened = (client: QueryClient) =>
  client.setQueryData<TitleState>(keys.titleState("tv:9001"), {
    titleKey: "tv:9001",
    status: null,
    manualStatus: null,
    includeSpecials: false,
    watchedCount: 0,
    airedCount: 3,
    totalCount: 3,
    nextEpisodeId: 1,
    lastViewingAt: null,
    items: {},
    opinions: {},
  });

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => onlineManager.setOnline(true));

describe("the write queue", () => {
  test("a mark made offline is held, shown at once, and sent once when the connection returns", async () => {
    const client = newClient();
    opened(client);
    onlineManager.setOnline(false);
    const e = event(1);
    const done = client
      .getMutationCache()
      .build(client, { mutationKey: mutationKeys.addEvents })
      .execute({ events: [e] });
    await tick();
    expect(sent).toEqual([]);
    // The screen already counts it.
    expect(
      client.getQueryData<TitleState>(keys.titleState("tv:9001"))?.items["episode:1"]?.count,
    ).toBe(1);
    onlineManager.setOnline(true);
    await done;
    expect(sent).toEqual([{ path: "add", body: { events: [e] } }]);
  });

  test("a mark on a title never opened makes no state up for it", async () => {
    const client = newClient();
    await client
      .getMutationCache()
      .build(client, { mutationKey: mutationKeys.addEvents })
      .execute({ events: [event(6)] });
    // Its page would open on the wrong season otherwise, with this one episode as all there is.
    expect(client.getQueryData(keys.titleState("tv:9001"))).toBeUndefined();
  });

  test("queued writes keep their order: a mark, then its undo", async () => {
    const client = newClient();
    onlineManager.setOnline(false);
    const e = event(1);
    const add = client.getMutationCache().build(client, { mutationKey: mutationKeys.addEvents });
    const undo = client
      .getMutationCache()
      .build(client, { mutationKey: mutationKeys.deleteEvents });
    const a = add.execute({ events: [e] });
    const u = undo.execute({ ids: [e.id], titleKeys: ["tv:9001"] });
    await tick();
    onlineManager.setOnline(true);
    await Promise.all([a, u]);
    expect(sent.map((s) => s.path)).toEqual(["add", "delete"]);
  });

  test("a write that waited through a reload is restored and sent once", async () => {
    const before = newClient();
    onlineManager.setOnline(false);
    const e = event(2);
    const held = before
      .getMutationCache()
      .build(before, { mutationKey: mutationKeys.addEvents })
      .execute({ events: [e] })
      .catch(() => {});
    await tick();
    // What would have been written to IndexedDB and read back:
    const saved = JSON.parse(
      JSON.stringify(dehydrate(before, { shouldDehydrateMutation: (m) => m.state.isPaused })),
    );
    expect(saved.mutations).toHaveLength(1);
    void held;

    // The old page is gone. (A second tab holding the same write would send it too; the event
    // IDs make that harmless on the server.)
    before.unmount();
    // A fresh page: defaults registered first, then the saved state, then back online.
    const after = newClient();
    hydrate(after, saved);
    onlineManager.setOnline(true);
    await after.resumePausedMutations();
    await vi.waitFor(() => expect(sent.filter((s) => s.path === "add")).toHaveLength(1));
    expect(sent.filter((s) => s.path === "add")).toEqual([{ path: "add", body: { events: [e] } }]);
  });

  test("a refused write is not retried and the screen is refreshed from the server", async () => {
    server.use(
      http.post("*/api/v1/events", () =>
        HttpResponse.json(
          { type: "x", title: "Bad", status: 422, code: "validation_failed" },
          { status: 422 },
        ),
      ),
    );
    const client = newClient();
    opened(client);
    const m = client.getMutationCache().build(client, { mutationKey: mutationKeys.addEvents });
    await expect(m.execute({ events: [event(3)] })).rejects.toBeDefined();
    await tick(50);
    // The server's answer replaced the guess.
    expect(client.getQueryData<TitleState>(keys.titleState("tv:9001"))?.status).toBe("watching");
  });
});

describe("what the screen shows before the server answers", () => {
  const e = (
    id: string,
    episodeId: number | null,
    at: string | null = "2026-10-16T20:00:00.000Z",
  ): NewEvent => ({
    id,
    titleKey: (episodeId === null ? "movie:7001" : "tv:9001") as NewEvent["titleKey"],
    episodeId,
    watchedAt: at,
    precision: at ? "exact" : "unknown",
  });

  test("new viewings are counted, a rewatch only adds to the item, and a repeat ID changes nothing", () => {
    const one = withEvents(undefined, [e("a", 1), e("b", 2)]);
    expect(one).toMatchObject({ watchedCount: 2, status: "watching" });
    const again = withEvents(one, [e("c", 1)]);
    expect(again.watchedCount).toBe(2);
    expect(again.items["episode:1"]?.count).toBe(2);
    expect(withEvents(again, [e("c", 1)])).toEqual(again);
  });

  test("a film becomes watched", () => {
    expect(withEvents(undefined, [e("f", null)])).toMatchObject({
      watchedCount: 1,
      items: { "movie:7001": { count: 1 } },
    });
  });

  test("undo takes the same IDs away again", () => {
    const state = withEvents(undefined, [e("a", 1), e("b", 2)]);
    const undone = withoutEvents(state, ["a", "b"]);
    expect(undone?.items).toEqual({});
    expect(undone?.watchedCount).toBe(0);
    expect(withoutEvents(state, ["a"])?.watchedCount).toBe(1);
  });
});

describe("ratings, reactions and reviews", () => {
  test("a rating made offline shows at once and is sent with the time it was made", async () => {
    const opinions: unknown[] = [];
    server.use(
      http.patch("*/api/v1/opinions/:target", async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        opinions.push({ target: params.target, ...body });
        return HttpResponse.json({
          target: params.target,
          titleKey: body.titleKey,
          rating: body.rating ?? null,
          reaction: null,
          review: null,
          updatedAt: "2026-10-18T20:00:00.000Z",
        });
      }),
    );
    const client = newClient();
    opened(client);
    onlineManager.setOnline(false);
    const done = client
      .getMutationCache()
      .build(client, { mutationKey: mutationKeys.setOpinion })
      .execute({
        target: "season:9001:1",
        titleKey: "tv:9001",
        at: "2026-10-18T19:00:00.000Z",
        rating: 4.5,
      });
    await tick();
    expect(opinions).toEqual([]);
    expect(
      client.getQueryData<TitleState>(keys.titleState("tv:9001"))?.opinions["season:9001:1"]
        ?.rating,
    ).toBe(4.5);
    onlineManager.setOnline(true);
    await done;
    // Sent later, but with the time of the tap: the newest change wins on the server.
    expect(opinions).toEqual([
      {
        target: "season:9001:1",
        titleKey: "tv:9001",
        at: "2026-10-18T19:00:00.000Z",
        sentAt: expect.any(String),
        rating: 4.5,
      },
    ]);
  });

  test("a rating that waited through a reload keeps the time of the tap", async () => {
    const opinions: { at: string }[] = [];
    server.use(
      http.patch("*/api/v1/opinions/:target", async ({ request, params }) => {
        const body = (await request.json()) as { at: string; titleKey: string };
        opinions.push(body);
        return HttpResponse.json({
          target: params.target,
          titleKey: body.titleKey,
          rating: 2,
          reaction: null,
          review: null,
          updatedAt: body.at,
        });
      }),
    );
    const before = newClient();
    onlineManager.setOnline(false);
    void before
      .getMutationCache()
      .build(before, { mutationKey: mutationKeys.setOpinion })
      .execute({
        target: "movie:7001",
        titleKey: "movie:7001",
        at: "2026-10-18T07:00:00.000Z",
        rating: 2,
      })
      .catch(() => {});
    await tick();
    const saved = JSON.parse(
      JSON.stringify(dehydrate(before, { shouldDehydrateMutation: (m) => m.state.isPaused })),
    );
    before.unmount();
    const after = newClient();
    hydrate(after, saved);
    onlineManager.setOnline(true);
    await after.resumePausedMutations();
    await vi.waitFor(() => expect(opinions).toHaveLength(1));
    expect(opinions[0]?.at).toBe("2026-10-18T07:00:00.000Z");
  });

  test("clearing one field leaves the others on screen", () => {
    const base = withOpinion(undefined, {
      target: "movie:7001",
      titleKey: "movie:7001",
      at: "2026-10-18T19:00:00.000Z",
      rating: 3,
      reaction: "funny",
    });
    const next = withOpinion(base, {
      target: "movie:7001",
      titleKey: "movie:7001",
      at: "2026-10-18T19:01:00.000Z",
      rating: null,
    });
    expect(next.opinions["movie:7001"]).toMatchObject({ rating: null, reaction: "funny" });
    const gone = withOpinion(next, {
      target: "movie:7001",
      titleKey: "movie:7001",
      at: "2026-10-18T19:02:00.000Z",
      reaction: null,
    });
    expect(gone.opinions["movie:7001"]).toBeUndefined();
  });
});
