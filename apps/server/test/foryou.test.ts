import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

type Rails = { rails: { because: { key: string; title: string }; items: { key: string }[] }[] };

const rate = (me: Awaited<ReturnType<typeof boot>>["me"], key: string, rating: number) =>
  me.patch(`/opinions/${key}`, { titleKey: key, at: new Date().toISOString(), rating });

describe("because you watched", () => {
  test("nothing watched or rated, nothing to recommend from", async () => {
    const { me, core } = await boot();
    expect(((await me.get("/recommendations")).body as Rails).rails).toEqual([]);
    await core.stop();
  });

  test("a film I rated high gives a rail of what TMDB recommends for it", async () => {
    const { me, core } = await boot();
    await rate(me, "movie:7001", 4.5);
    const r = (await me.get("/recommendations")).body as Rails;
    expect(r.rails).toHaveLength(1);
    expect(r.rails[0]?.because).toEqual({ key: "movie:7001", title: "Northbound" });
    expect(r.rails[0]?.items.map((i) => i.key)).toEqual(["movie:7101", "movie:7102"]);
    await core.stop();
  });

  test("a low rating is not a reason; what I watched lately is the fallback", async () => {
    const { me, core, now } = await boot();
    await rate(me, "movie:7001", 1.5);
    await mark(me, [{ episodeId: null, key: "movie:7001" }], now());
    const r = (await me.get("/recommendations")).body as Rails;
    expect(r.rails[0]?.because.key).toBe("movie:7001");
    await core.stop();
  });

  test("what I already have is not recommended, and a rail with almost nothing left is dropped", async () => {
    const { me, core } = await boot();
    await rate(me, "movie:7001", 5);
    const user = (core.dbs.app.prepare("SELECT id FROM user LIMIT 1").get() as { id: string }).id;
    // Straight into the table: the recommended titles are not in the fake TMDB.
    core.dbs.app
      .prepare(
        "INSERT INTO user_titles (user_id, title_key, kind, added_at, updated_at, seq) VALUES (?, 'movie:7101', 'movie', 1, 1, 0)",
      )
      .run(user);
    expect(((await me.get("/recommendations")).body as Rails).rails).toEqual([]);
    await core.stop();
  });

  test("it needs a session, and each person gets their own", async () => {
    const { me, core, addFriend, app } = await boot();
    await rate(me, "movie:7001", 5);
    expect((await app.request("/api/v1/recommendations")).status).toBe(401);
    const other = await addFriend("sam");
    expect(((await other.get("/recommendations")).body as Rails).rails).toEqual([]);
    expect(((await me.get("/recommendations")).body as Rails).rails).toHaveLength(1);
    await core.stop();
  });
});
