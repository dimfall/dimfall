import { uuidv7 } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { type Api, boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const at = (m: number, d: number, h = 20) => Date.UTC(2026, m - 1, d, h);

/** Two episodes in September, a film in October, one episode with an unknown date. */
async function seeded() {
  const t = await boot();
  await mark(t.me, [{ episodeId: E(1, 1), at: at(9, 5) }], t.now());
  await mark(t.me, [{ episodeId: E(1, 2), at: at(9, 12, 23) }], t.now());
  await mark(t.me, [{ episodeId: null, key: "movie:7001", at: at(10, 1) }], t.now());
  await mark(t.me, [{ episodeId: E(1, 3), at: null }], t.now());
  return t;
}

describe("statistics", () => {
  test("all time: counts, titles with names, and the undated viewing left out of the numbers", async () => {
    const { me, core } = await seeded();
    const r = (await me.get("/stats")).body;
    expect(r.totals).toMatchObject({ episodes: 2, films: 1, titles: 2, activeDays: 3 });
    expect(r.totals.minutes).toBeGreaterThan(0);
    expect(r.undated).toBe(1);
    expect(r.years).toEqual([2026]);
    expect(
      r.topTitles.map((t: { titleKey: string; title: string }) => [t.titleKey, t.title]).sort(),
    ).toEqual([
      ["movie:7001", "Northbound"],
      ["tv:9001", "The Lantern Keepers"],
    ]);
    await core.stop();
  });

  test("a year gives twelve months; another year is empty", async () => {
    const { me, core } = await seeded();
    const r = (await me.get("/stats?year=2026")).body;
    expect(r.perMonth).toHaveLength(12);
    expect(r.perMonth[8]).toMatchObject({ month: "2026-09", episodes: 2 });
    expect(r.perMonth[9]).toMatchObject({ month: "2026-10", films: 1 });
    expect(r.perDay["2026-09-05"]).toBe(1);
    const other = (await me.get("/stats?year=2024")).body;
    expect(other.totals).toMatchObject({ episodes: 0, films: 0 });
    expect(other.years).toEqual([2026]);
    await core.stop();
  });

  test("days, hours and weekdays follow my time zone", async () => {
    const { me, core } = await seeded();
    // 23:00 UTC on 12 September is 01:00 on the 13th in Brussels (summer time).
    await me.patch("/me/preferences", { timezone: "Europe/Brussels" });
    const r = (await me.get("/stats?year=2026")).body;
    expect(r.perDay["2026-09-13"]).toBe(1);
    expect(r.perDay["2026-09-12"]).toBeUndefined();
    expect(r.byHour[1]).toBe(1);
    await core.stop();
  });

  test("a month: only its viewings, its first one, and the ratings given in it", async () => {
    const { me, core } = await seeded();
    await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      rating: 4.5,
      at: new Date(at(9, 20)).toISOString(),
    });
    const r = (await me.get("/stats?month=2026-09")).body;
    expect(r.totals).toMatchObject({ episodes: 2, films: 0 });
    expect(r.first).toMatchObject({ titleKey: "tv:9001", day: "2026-09-05" });
    expect(r.first.title).toBe("The Lantern Keepers");
    expect(r.ratings).toMatchObject({ count: 1, average: 4.5 });
    expect(r.ratings.distribution[8]).toBe(1);
    expect(Array.isArray(r.topPeople)).toBe(true);
    expect((await me.get("/stats?month=2026-13")).status).toBe(422);
    await core.stop();
  });

  test("genres come with the title; a bad year is refused", async () => {
    const { me, core } = await seeded();
    const r = (await me.get("/stats")).body;
    expect(r.topGenres.map((g: { genreId: number }) => g.genreId)).toContain(18);
    expect((await me.get("/stats?year=soon")).status).toBe(422);
    await core.stop();
  });

  test("it needs a session, and nobody sees another person's numbers", async () => {
    const { me, core, addFriend, app } = await seeded();
    expect((await app.request("/api/v1/stats")).status).toBe(401);
    const other = await addFriend("sam");
    const theirs = (await other.get("/stats")).body;
    expect(theirs.totals).toMatchObject({ episodes: 0, films: 0, activeDays: 0 });
    expect(theirs.years).toEqual([]);
    expect((await me.get("/stats")).body.totals.episodes).toBe(2);
    await core.stop();
  });
});

describe("statistics, advanced", () => {
  test("a simple call has no advanced block; advanced=true adds all the insights and the facets", async () => {
    const { me, core } = await seeded();
    expect((await me.get("/stats?year=2026")).body.advanced).toBeUndefined();
    const a = (await me.get("/stats?year=2026&advanced=true")).body.advanced;
    expect(a.compare).toBeNull();
    expect(a.heat.cells).toHaveLength(7);
    expect(a.heat.total).toBe(3);
    expect(a.heat.noTime).toBe(0);
    expect(a.bySource.sources).toEqual(["manual"]);
    expect(a.bySource.perMonth).toHaveLength(12);
    expect(a.bySource.perMonth[8].counts).toEqual([2]);
    expect(a.seriesOutcome).toMatchObject({ started: 1 });
    expect(a.vsTmdb).toMatchObject({ count: 0, average: null });
    expect(a.facets.sources).toEqual(["manual"]);
    expect(a.facets.genres).toContain(18);
    expect(a.facets.friends).toEqual([]);
    await core.stop();
  });

  test("filters: type, source, genre, language and a custom range", async () => {
    const { me, core } = await seeded();
    const episodes = async (q: string) => (await me.get(`/stats?${q}`)).body.totals.episodes;
    const films = async (q: string) => (await me.get(`/stats?${q}`)).body.totals.films;
    expect(await films("type=movie")).toBe(1);
    expect(await episodes("type=movie")).toBe(0);
    expect(await episodes("type=tv")).toBe(2);
    expect(await episodes("sources=manual")).toBe(2);
    expect(await episodes("sources=plex,jellyfin")).toBe(0);
    expect(await episodes("genres=18")).toBe(2);
    expect(await episodes("genres=99999")).toBe(0);
    expect(await episodes("language=zz")).toBe(0);
    expect(await episodes("from=2026-09-01&to=2026-09-06")).toBe(1);
    // A range replaces the year and lists every month in it.
    const r = (await me.get("/stats?year=2020&from=2026-09-01&to=2026-11-30")).body;
    expect(r.perMonth.map((m: { month: string }) => m.month)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    // The years on offer stay those of all history.
    expect((await me.get("/stats?type=movie&sources=plex")).body.years).toEqual([2026]);
    expect((await me.get("/stats?from=2026-12-01&to=2026-01-01")).status).toBe(422);
    expect((await me.get("/stats?compareFrom=2025-01-01")).status).toBe(422);
    await core.stop();
  });

  test("rewatches can be left out", async () => {
    const { me, core, now } = await seeded();
    await mark(me, [{ episodeId: E(1, 1), at: at(9, 20) }], now());
    expect((await me.get("/stats")).body.totals.episodes).toBe(3);
    expect((await me.get("/stats?rewatches=true")).body.totals.episodes).toBe(3);
    expect((await me.get("/stats?rewatches=false")).body.totals.episodes).toBe(2);
    await core.stop();
  });

  test("the comparison period gives its own totals and months", async () => {
    const { me, core } = await seeded();
    const q = "year=2026&advanced=true";
    const same = (await me.get(`/stats?${q}&compareFrom=2026-09-01&compareTo=2026-09-30`)).body;
    expect(same.advanced.compare.totals).toMatchObject({ episodes: 2, films: 0 });
    expect(same.advanced.compare.perMonth.map((m: { month: string }) => m.month)).toEqual([
      "2026-09",
    ]);
    const none = (await me.get(`/stats?${q}&compareFrom=2025-01-01&compareTo=2025-12-31`)).body;
    expect(none.advanced.compare.totals.episodes).toBe(0);
    expect(none.advanced.compare.perMonth).toHaveLength(12);
    await core.stop();
  });

  test("per day for a short period, and the most rewatched titles", async () => {
    const { me, core, now } = await seeded();
    await mark(me, [{ episodeId: E(1, 1), at: at(9, 20) }], now());
    const long = (await me.get("/stats?year=2026&advanced=true")).body.advanced;
    expect(long.perDay).toBeNull();
    const q = "advanced=true&from=2026-09-01&to=2026-09-30";
    const a = (await me.get(`/stats?${q}&compareFrom=2026-08-01&compareTo=2026-08-30`)).body
      .advanced;
    expect(a.perDay).toHaveLength(30);
    expect(a.perDay[4]).toMatchObject({ day: "2026-09-05", plays: 1 });
    expect(a.compare.perDay).toHaveLength(30);
    expect((await me.get("/stats?advanced=true&month=2026-09")).body.advanced.perDay).toHaveLength(
      30,
    );
    expect(a.rewatched).toMatchObject([{ titleKey: "tv:9001", kind: "tv", count: 1 }]);
    expect(a.rewatched[0].title).toBe("The Lantern Keepers");
    const off = (await me.get(`/stats?${q}&rewatches=false`)).body.advanced;
    expect(off.rewatched).toEqual([]);
    await core.stop();
  });

  test("an empty filter result is empty everywhere, not an error", async () => {
    const { me, core } = await seeded();
    const r = (await me.get("/stats?year=2026&advanced=true&sources=plex")).body;
    expect(r.totals).toMatchObject({ episodes: 0, films: 0, titles: 0 });
    expect(r.advanced.heat.total).toBe(0);
    expect(r.advanced.sessions).toEqual([]);
    expect(r.advanced.crew.actors).toEqual([]);
    await core.stop();
  });

  test("a viewing without a time counts as 'no time' in the heatmap; sessions chain episodes", async () => {
    const { me, core, now } = await boot().then(async (t) => {
      await mark(t.me, [{ episodeId: E(1, 1), at: at(9, 5, 18) }], t.now());
      // The next episode starts within 30 minutes of the first one ending.
      await mark(t.me, [{ episodeId: E(1, 2), at: at(9, 5, 18) + 40 * 60_000 }], t.now());
      await me_dayOnly(t.me, t.now());
      return t;
    });
    const a = (await me.get("/stats?year=2026&advanced=true")).body.advanced;
    expect(a.heat.noTime).toBe(1);
    expect(a.sessions[0]).toMatchObject({ titleKey: "tv:9001", count: 2 });
    expect(a.sessions[0].title).toBe("The Lantern Keepers");
    expect(now()).toBeGreaterThan(0);
    await core.stop();
  });

  test("watched together: only through an approved request, and only my own data", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const id = (name: string) =>
      (t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(name) as { id: string })
        .id;
    await t.me.post("/events", {
      events: [
        {
          id: uuidv7(t.now()),
          titleKey: "tv:9001",
          episodeId: E(1, 1),
          watchedAt: new Date(at(9, 5)).toISOString(),
          precision: "exact",
        },
      ],
      with: [id("sam")],
    });
    await mark(t.me, [{ episodeId: E(1, 2), at: at(9, 6) }], t.now());
    const q = `/stats?advanced=true&with=${id("sam")}`;
    // Pending is not together.
    expect((await t.me.get(q)).body.totals.episodes).toBe(0);
    const [req] = (await sam.get("/notifications")).body.items.filter(
      (n: { kind: string }) => n.kind === "together_request",
    );
    await sam.post("/together/answer", { ids: req.together.ids, approve: true });
    const mine = (await t.me.get(q)).body;
    expect(mine.totals.episodes).toBe(1);
    expect(mine.advanced.facets.friends).toEqual([{ id: id("sam"), name: "sam" }]);
    // Sam sees the shared viewing with me, and nothing of mine beyond it.
    const theirs = (await sam.get(`/stats?advanced=true&with=${id("rowan")}`)).body;
    expect(theirs.totals.episodes).toBe(1);
    expect((await sam.get("/stats")).body.totals.episodes).toBe(1);
    // A stranger's ID filters to nothing, and reveals nothing.
    expect((await t.me.get("/stats?with=someone-else")).body.totals.episodes).toBe(0);
    await t.core.stop();
  });
});

/** A viewing known only by its day. */
function me_dayOnly(api: Api, now: number) {
  return api.post("/events", {
    events: [
      {
        id: uuidv7(now + 5),
        titleKey: "movie:7001",
        episodeId: null,
        watchedAt: new Date(at(9, 7)).toISOString(),
        precision: "day",
      },
    ],
  });
}
