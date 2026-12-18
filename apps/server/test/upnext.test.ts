import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const DAY = 86_400_000;
/** The fake series airs S1E1 on 2021-01-01, E2 on 2021-02-01, E3 on 2021-03-01. */
const FEB_10_2021 = Date.UTC(2021, 1, 10, 20);

describe("Start watching", () => {
  test("a wanted series I have not started, flagged when it just premiered", async () => {
    const { me, core } = await boot(Date.UTC(2021, 0, 10, 20));
    await me.patch("/library/titles/tv:9001", { status: "want" });
    const r = (await me.get("/up-next")).body;
    expect(r.items).toEqual([]);
    expect(r.startWatching).toMatchObject([
      { key: "tv:9001", premiered: true, next: { id: E(1, 1), season: 1, number: 1 } },
    ]);
    await core.stop();
  });

  test("the premiere is the first aired episode of a real season; an earlier special does not count", async () => {
    const { me, core } = await boot(Date.UTC(2021, 0, 10, 20));
    await me.patch("/library/titles/tv:9001", { status: "want" });
    core.dbs.catalogDb.$client
      .prepare(
        "insert into episodes (id, title_key, season, number, air_date, runtime, runtime_source) values (1, 'tv:9001', 0, 1, '2019-06-01', 45, 'default')",
      )
      .run();
    const r = (await me.get("/up-next")).body;
    expect(r.startWatching).toMatchObject([{ key: "tv:9001", premiered: true }]);
    await core.stop();
  });

  test("months later it is just on the list, and starting it moves it to Continue", async () => {
    const { me, now, core } = await boot();
    await me.patch("/library/titles/tv:9001", { status: "want" });
    expect((await me.get("/up-next")).body.startWatching[0]).toMatchObject({ premiered: false });
    await mark(me, [{ episodeId: E(1, 1) }], now());
    const r = (await me.get("/up-next")).body;
    expect(r.startWatching).toEqual([]);
    expect(r.items.map((x: { key: string }) => x.key)).toEqual(["tv:9001"]);
    await core.stop();
  });
});

describe("Continue rows", () => {
  test("carry the state of the show and what is left in the season", async () => {
    const { me, now, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1) }], now());
    const item = (await me.get("/up-next")).body.items[0];
    expect(item).toMatchObject({ state: "returning", seasonLeft: 2, next: { number: 2 } });
    await mark(me, [{ episodeId: E(1, 2) }], now() + 7 * 3_600_000);
    expect((await me.get("/up-next")).body.items[0]).toMatchObject({
      seasonLeft: 1,
      seasonComplete: true,
    });
    await core.stop();
  });
});

describe("aired, by the exact air time", () => {
  test("an episode dated today that airs tonight in the US is not next yet in Europe", async () => {
    // 28 Feb 2021, 21:00 in Brussels. E3 is dated 28 Feb but airs 1 Mar at 02:00 UTC (03:00 here).
    const { me, now, core } = await boot(Date.UTC(2021, 1, 28, 20));
    await mark(me, [{ episodeId: E(1, 1) }, { episodeId: E(1, 2) }], now());
    core.dbs.catalog
      .prepare("UPDATE episodes SET air_date = '2021-02-28', airstamp = ? WHERE id = ?")
      .run(Date.UTC(2021, 2, 1, 2), E(1, 3));
    await me.patch("/me/preferences", { timezone: "Europe/Brussels" });
    await core.queue.runOne();
    const item = (await me.get("/up-next")).body.items[0];
    expect(item?.next ?? null).toBeNull();
    // In Los Angeles it airs this evening (28 Feb, 18:00 there): it counts from that day.
    await me.patch("/me/preferences", { timezone: "America/Los_Angeles" });
    await core.queue.runOne();
    expect((await me.get("/up-next")).body.items[0]?.next).toMatchObject({ id: E(1, 3) });
    await core.stop();
  });
});

describe("New episodes", () => {
  test("aired since the last visit and not watched, grouped by series", async () => {
    const { me, now, core } = await boot(FEB_10_2021);
    await mark(me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], now());
    const r = (await me.get("/up-next")).body;
    expect(r.newEpisodes).toMatchObject([
      { key: "tv:9001", episodes: [{ id: E(1, 2), season: 1, number: 2, airDate: "2021-02-01" }] },
    ]);
    await core.stop();
  });

  test("dismissing one removes it; marking it does too", async () => {
    const { me, now, core } = await boot(FEB_10_2021);
    await mark(me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], now());
    expect((await me.post(`/new-episodes/${E(1, 2)}/dismiss`, {})).status).toBe(200);
    expect((await me.get("/up-next")).body.newEpisodes).toEqual([]);
    expect((await me.del(`/new-episodes/${E(1, 2)}/dismiss`, undefined)).status).toBe(204);
    expect((await me.get("/up-next")).body.newEpisodes).toHaveLength(1);
    await core.stop();
  });

  test("marking a new episode takes it off the list", async () => {
    const { me, now, core } = await boot(FEB_10_2021);
    await mark(me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], now());
    await mark(me, [{ episodeId: E(1, 2) }], now());
    expect((await me.get("/up-next")).body.newEpisodes).toEqual([]);
    await core.stop();
  });

  test("a visit moves the line: what was there before is not new again, the next episode is", async () => {
    const { me, now, tick, core } = await boot(FEB_10_2021);
    await mark(me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], now());
    expect((await me.get("/up-next")).body.newEpisodes).toHaveLength(1);
    expect((await me.post("/up-next/seen", {})).status).toBe(200);
    expect((await me.get("/up-next")).body.newEpisodes).toEqual([]);
    tick(22 * DAY); // 2021-03-04: episode 3 has aired
    await me.patch("/library/titles/tv:9001", {}); // keeps the title fresh in the catalog
    const r = (await me.get("/up-next")).body;
    expect(r.newEpisodes[0].episodes.map((e: { number: number }) => e.number)).toEqual([3]);
    await core.stop();
  });

  test("only series I am following, and only mine", async () => {
    const { me, now, addFriend, core } = await boot(FEB_10_2021);
    const sam = await addFriend("sam");
    await mark(me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], now());
    expect((await sam.get("/up-next")).body.newEpisodes).toEqual([]);
    await sam.post(`/new-episodes/${E(1, 2)}/dismiss`, {});
    expect((await me.get("/up-next")).body.newEpisodes).toHaveLength(1);
    await core.stop();
  });
});
