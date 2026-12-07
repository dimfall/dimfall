import { afterEach, describe, expect, test } from "vitest";
import { createRatings } from "../src/catalog/ratings.ts";
import { loadConfig } from "../src/config.ts";
import { start } from "../src/main.ts";
import { tempDir } from "./helpers.ts";

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };

const JAWS = {
  title: "Jaws",
  ratings: [
    { source: "imdb", value: 8.1, score: 81, votes: 673852, url: 99 },
    { source: "metacritic", value: 87, score: 87, votes: 21, url: "/jaws" },
    { source: "metacriticuser", value: null, score: null, votes: null, url: null },
    { source: "trakt", value: 78, score: 78, votes: 14033, url: null },
    { source: "tomatoes", value: 97, score: 97, votes: 102, url: "/m/jaws" },
    { source: "popcorn", value: 0, score: 0, votes: 0, url: null },
    { source: "letterboxd", value: 4.1, score: 82, votes: 300000, url: null },
  ],
};

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const s of stops.splice(0)) await s();
});

const T0 = Date.parse("2026-10-21T10:00:00Z");

/** `key: null` runs without an MDBList key. */
async function setup(answers: Answer[], key: string | null = "test-key-123") {
  const core = await start(loadConfig({ DATA_DIR: tempDir(), WORKER: "off" }), { log: () => {} });
  stops.push(() => core.stop());
  const calls: string[] = [];
  let t = T0;
  const ratings = createRatings({
    db: core.dbs.catalogDb,
    apiKey: () => key ?? undefined,
    now: () => t,
    fetch: (async (url: URL) => {
      calls.push(String(url));
      const a = answers.shift() ?? { status: 500 };
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), {
        status: a.status,
        headers: a.headers ?? {},
      });
    }) as typeof fetch,
  });
  return { ratings, calls, advance: (ms: number) => (t += ms) };
}

describe("external scores through MDBList", () => {
  test("without a key nothing is asked and nothing is shown", async () => {
    const { ratings, calls } = await setup([], null);
    ratings.want("movie:578");
    expect(await ratings.refreshDue(10)).toBe(0);
    expect(ratings.get("movie:578")).toBeNull();
    expect(calls).toEqual([]);
  });

  test("a page asks; the job fetches by TMDB ID and keeps the five sources we show", async () => {
    const { ratings, calls } = await setup([{ status: 200, body: JAWS }]);
    ratings.want("movie:578");
    expect(ratings.get("movie:578")).toBeNull();
    expect(await ratings.refreshDue(10)).toBe(1);
    expect(calls[0]).toBe("https://api.mdblist.com/tmdb/movie/578?apikey=test-key-123");
    expect(ratings.get("movie:578")).toEqual([
      { source: "imdb", value: 8.1, votes: 673852 },
      { source: "tomatoes", value: 97, votes: 102 },
      { source: "metacritic", value: 87, votes: 21 },
      { source: "letterboxd", value: 4.1, votes: 300000 },
    ]);
  });

  test("series are asked as shows", async () => {
    const { ratings, calls } = await setup([{ status: 200, body: { ratings: [] } }]);
    ratings.want("tv:1399");
    await ratings.refreshDue(10);
    expect(calls[0]).toContain("/tmdb/show/1399");
    expect(ratings.get("tv:1399")).toEqual([]);
  });

  test("fetched scores wait a week before they are asked again", async () => {
    const { ratings, calls, advance } = await setup([
      { status: 200, body: JAWS },
      { status: 200, body: JAWS },
    ]);
    ratings.want("movie:578");
    await ratings.refreshDue(10);
    advance(6 * 86_400_000);
    expect(await ratings.refreshDue(10)).toBe(0);
    advance(2 * 86_400_000);
    expect(await ratings.refreshDue(10)).toBe(1);
    expect(calls).toHaveLength(2);
  });

  test("at the daily limit it stops until MDBList resets", async () => {
    const { ratings, calls, advance } = await setup([
      {
        status: 429,
        body: { error: "Daily API limit exceeded!" },
        headers: { "x-ratelimit-reset": String(Math.floor((T0 + 3_600_000) / 1000)) },
      },
      { status: 200, body: JAWS },
      { status: 200, body: JAWS },
    ]);
    ratings.want("movie:1");
    ratings.want("movie:2");
    expect(await ratings.refreshDue(10)).toBe(0);
    expect(calls).toHaveLength(1);
    advance(30 * 60_000);
    expect(await ratings.refreshDue(10)).toBe(0);
    expect(calls).toHaveLength(1);
    advance(31 * 60_000);
    expect(await ratings.refreshDue(10)).toBe(2);
  });

  test("it stops early when only a little of the day's limit is left", async () => {
    const { ratings, calls } = await setup([
      { status: 200, body: JAWS, headers: { "x-ratelimit-remaining": "20" } },
      { status: 200, body: JAWS },
    ]);
    ratings.want("movie:1");
    ratings.want("movie:2");
    expect(await ratings.refreshDue(10)).toBe(0);
    expect(calls).toHaveLength(1);
  });

  test("an unknown title is left alone for a month; one error does not stop the rest", async () => {
    const { ratings, calls } = await setup([
      { status: 404 },
      { status: 500 },
      { status: 200, body: JAWS },
    ]);
    ratings.want("movie:1");
    ratings.want("movie:2");
    ratings.want("movie:3");
    expect(await ratings.refreshDue(10)).toBe(2);
    expect(calls).toHaveLength(3);
    expect(ratings.get("movie:1")).toEqual([]);
    expect(ratings.get("movie:2")).toBeNull();
    expect(ratings.get("movie:3")).not.toBeNull();
  });

  test("a refused key stops the job for the day", async () => {
    const { ratings, calls } = await setup([{ status: 401, body: { error: "Invalid API key" } }]);
    ratings.want("movie:1");
    ratings.want("movie:2");
    await ratings.refreshDue(10);
    expect(calls).toHaveLength(1);
    expect(await ratings.refreshDue(10)).toBe(0);
  });
});
