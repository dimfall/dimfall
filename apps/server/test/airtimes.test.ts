import { eq } from "drizzle-orm";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createAirtimes } from "../src/catalog/airtimes.ts";
import { createTvmaze } from "../src/catalog/tvmaze.ts";
import { loadConfig } from "../src/config.ts";
import { episodes, titles } from "../src/db/schema/catalog.ts";
import { start } from "../src/main.ts";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { tempDir } from "./helpers.ts";

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl";
const DAY = 86_400_000;
const E = (season: number, n: number) => 900_000 + season * 100 + n;

const seen: string[] = [];
let known = true;
/** TVmaze's view of "The Lantern Keepers": the first episode airs the evening of 31 Dec (UTC). */
const remoteEpisodes = [
  { id: 1, season: 1, number: 1, airstamp: "2021-01-01T01:00:00+00:00" },
  { id: 2, season: 1, number: 2, airstamp: "2021-02-01T03:30:00+00:00" },
  { id: 3, season: 0, number: null, airstamp: "2021-12-24T12:00:00+00:00" },
];

const tvmazeHandlers = [
  http.get("https://api.tvmaze.com/lookup/shows", ({ request }) => {
    const q = new URL(request.url).searchParams;
    seen.push(`lookup ${q.get("imdb") ?? `tvdb ${q.get("thetvdb")}`}`);
    if (!known || (q.get("imdb") !== "tt9000001" && q.get("thetvdb") !== "444")) {
      return new HttpResponse(null, { status: 404 });
    }
    return HttpResponse.json({ id: 77, name: "The Lantern Keepers" });
  }),
  http.get("https://api.tvmaze.com/shows/77/episodes", () => {
    seen.push("episodes 77");
    return HttpResponse.json(remoteEpisodes);
  }),
];

const server = setupServer(...tmdbHandlers, ...tvmazeHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  resetFakeTmdb();
  seen.length = 0;
  known = true;
});

async function boot(now = Date.UTC(2026, 9, 18, 12)) {
  let clock = now;
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", TMDB_API_KEY: TOKEN });
  const core = await start(config, { log: () => {}, now: () => clock });
  return { core, tick: (ms: number) => (clock += ms), now: () => clock };
}

describe("TVmaze client", () => {
  test("finds a show by IMDb ID, then by TVDB ID, and says nothing when it knows neither", async () => {
    const tvmaze = createTvmaze({});
    expect(await tvmaze.findShow({ imdbId: "tt9000001", tvdbId: null })).toBe(77);
    expect(await tvmaze.findShow({ imdbId: "tt0", tvdbId: 444 })).toBe(77);
    expect(await tvmaze.findShow({ imdbId: "tt0", tvdbId: 1 })).toBeNull();
    expect(await tvmaze.findShow({ imdbId: null, tvdbId: null })).toBeNull();
    expect(seen).toEqual([
      "lookup tt9000001",
      "lookup tt0",
      "lookup tvdb 444",
      "lookup tt0",
      "lookup tvdb 1",
    ]);
  });

  test("a server error is an error, not 'no match'", async () => {
    server.use(
      http.get(
        "https://api.tvmaze.com/lookup/shows",
        () => new HttpResponse(null, { status: 503 }),
      ),
    );
    await expect(
      createTvmaze({}).findShow({ imdbId: "tt9000001", tvdbId: null }),
    ).rejects.toThrow();
  });
});

describe("air times in the catalog", () => {
  test("a series gets its exact air times; specials and unmatched episodes keep none", async () => {
    const { core } = await boot();
    await core.catalog.ensure("tv:9001");
    await core.airtimes.sync("tv:9001");
    const eps = core.dbs.catalogDb.select().from(episodes).all();
    const stamp = (id: number) => eps.find((e) => e.id === id)?.airstamp ?? null;
    expect(stamp(E(1, 1))).toBe(Date.UTC(2021, 0, 1, 1));
    expect(stamp(E(1, 2))).toBe(Date.UTC(2021, 1, 1, 3, 30));
    expect(stamp(E(1, 3))).toBeNull();
    expect(stamp(E(0, 1))).toBeNull();
    const t = core.dbs.catalogDb.select().from(titles).where(eq(titles.key, "tv:9001")).get();
    expect(t?.tvmazeId).toBe(77);
    await core.stop();
  });

  test("a TMDB refresh keeps the air times it does not own", async () => {
    const { core } = await boot();
    await core.catalog.ensure("tv:9001");
    await core.airtimes.sync("tv:9001");
    await core.catalog.refresh("tv:9001");
    const first = core.dbs.catalogDb
      .select()
      .from(episodes)
      .where(eq(episodes.id, E(1, 1)))
      .get();
    expect(first?.airstamp).toBe(Date.UTC(2021, 0, 1, 1));
    await core.stop();
  });

  test("no match is remembered and tried again after a week; a match is refreshed daily", async () => {
    const { core, tick } = await boot();
    await core.catalog.ensure("tv:9001");
    known = false;
    await core.airtimes.sync("tv:9001");
    const unmatched = seen.length;
    expect(await core.airtimes.refreshDue()).toBe(0);
    tick(3 * DAY);
    expect(await core.airtimes.refreshDue()).toBe(0);
    expect(seen.length).toBe(unmatched);
    tick(5 * DAY);
    known = true;
    expect(await core.airtimes.refreshDue()).toBe(1);
    expect(seen).toContain("episodes 77");
    seen.length = 0;
    tick(2 * 3_600_000);
    expect(await core.airtimes.refreshDue()).toBe(0);
    tick(DAY);
    expect(await core.airtimes.refreshDue()).toBe(1);
    await core.stop();
  });

  test("series that ended and films are not asked about", async () => {
    const { core } = await boot();
    await core.catalog.ensure("tv:9001");
    await core.catalog.ensure("movie:7001");
    core.dbs.catalogDb
      .update(titles)
      .set({ tmdbStatus: "Ended" })
      .where(eq(titles.key, "tv:9001"))
      .run();
    expect(await core.airtimes.refreshDue()).toBe(0);
    expect(seen).toEqual([]);
    await core.stop();
  });

  test("when TVmaze is down the title keeps what it has and the next run tries again", async () => {
    const { core, tick } = await boot();
    await core.catalog.ensure("tv:9001");
    server.use(
      http.get(
        "https://api.tvmaze.com/lookup/shows",
        () => new HttpResponse(null, { status: 503 }),
      ),
    );
    await expect(core.airtimes.sync("tv:9001")).rejects.toThrow();
    server.resetHandlers();
    tick(60_000);
    expect(await core.airtimes.refreshDue()).toBe(1);
    await core.stop();
  });

  test("tracking is told when air times arrive (derived rows may depend on them)", async () => {
    const { core } = await boot();
    await core.catalog.ensure("tv:9001");
    const told: string[] = [];
    core.airtimes.onChanged((key) => told.push(key));
    await core.airtimes.sync("tv:9001");
    expect(told).toEqual(["tv:9001"]);
    await core.stop();
  });
});

test("series only on a media server wait behind tracked ones, and a month", async () => {
  const { core, tick, now } = await boot();
  await core.catalog.ensure("tv:9001");
  const libraryOnly = new Set<string>();
  const air = createAirtimes({
    db: core.dbs.catalogDb,
    tvmaze: createTvmaze({}),
    now,
    libraryOnly: () => libraryOnly,
  });
  core.dbs.catalog.exec(
    "INSERT INTO titles (key, kind, tmdb_id, original_title, genre_ids, cast, fetched_at, refresh_at, tmdb_status) VALUES ('tv:1', 'tv', 1, 'Only there', '[]', '[]', 0, 0, 'Returning Series')",
  );
  libraryOnly.add("tv:1");
  // Never asked, both: the tracked one first.
  await air.refreshDue(1);
  expect(seen).toContain("episodes 77");
  await air.refreshDue(1);
  seen.length = 0;
  tick(8 * DAY);
  await air.refreshDue(5);
  expect(seen.filter((s) => s.startsWith("lookup"))).toEqual([]);
  await core.stop();
});
