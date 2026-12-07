import { uuidv7 } from "@dimfall/core";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
/** Movies TMDB is asked for, all of them unknown to it. */
const calls: string[] = [];
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  resetFakeTmdb();
  calls.length = 0;
  server.use(
    http.get("https://api.themoviedb.org/3/movie/:id", ({ params }) => {
      calls.push(String(params.id));
      return HttpResponse.json({ status_code: 34 }, { status: 404 });
    }),
  );
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const ev = (n: number, at: number) => ({
  id: uuidv7(at + n),
  titleKey: `movie:${100_000 + n}`,
  episodeId: null,
  watchedAt: new Date(at).toISOString(),
  precision: "exact",
});

test("one request asks TMDB for at most 40 unknown titles; the rest is pending, and misses are remembered", async () => {
  const t = await boot();
  // TMDB's rate limiter reads the test clock, which stands still: keep it moving.
  const timer = setInterval(() => t.tick(50), 5);
  const at = t.now() - 60_000;
  const events = Array.from({ length: 45 }, (_, i) => ev(i, at));
  const first = await t.me.post("/events", { events });
  expect(first.status).toBe(200);
  const pending = first.body.rejected.filter((r: { code: string }) => r.code === "title_pending");
  expect(pending).toHaveLength(5);
  expect(
    first.body.rejected.filter((r: { code: string }) => r.code === "unknown_title"),
  ).toHaveLength(40);
  expect(calls).toHaveLength(40);

  // The five that waited are asked now; the 40 TMDB does not have are not asked again.
  const ids = new Set(pending.map((r: { id: string }) => r.id));
  calls.length = 0;
  const retry = await t.me.post("/events", { events: events.filter((e) => ids.has(e.id)) });
  expect(retry.body.rejected.every((r: { code: string }) => r.code === "unknown_title")).toBe(true);
  const again = await t.me.post("/events", { events });
  expect(again.body.rejected.some((r: { code: string }) => r.code === "title_pending")).toBe(false);
  expect(calls).toHaveLength(5);
  await t.me.post("/events", { events });
  expect(calls).toHaveLength(5);

  // Ten minutes on, TMDB is asked again.
  t.tick(10 * 60_000 + 1000);
  await t.me.post("/events", {
    events: events
      .slice(0, 1)
      .map((e) => ({ ...e, watchedAt: new Date(t.now() - 1000).toISOString() })),
  });
  expect(calls).toHaveLength(6);
  clearInterval(timer);
  await t.core.stop();
});
