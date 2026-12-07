import { describe, expect, test } from "vitest";
import { UUID_V7, uuidv7Time } from "../tracking/uuid.ts";
import { importId, importIdFor } from "./ids.ts";
import { parseTrakt } from "./trakt.ts";

const movie = (tmdb: number | null = 603) => ({
  title: "The Matrix",
  year: 1999,
  ids: { trakt: 481, imdb: "tt0133093", ...(tmdb === null ? {} : { tmdb }) },
});
const show = (tmdb: number | null = 1399) => ({
  title: "Thrones",
  year: 2011,
  ids: { trakt: 1390, ...(tmdb === null ? {} : { tmdb }) },
});
const episode = (tmdb: number | null = 63056) => ({
  season: 1,
  number: 1,
  title: "Winter Is Coming",
  ids: { trakt: 36440, ...(tmdb === null ? {} : { tmdb }) },
});

describe("import IDs", () => {
  test("a valid UUIDv7 that is the same for the same entry, and carries the watch time", () => {
    const at = Date.parse("2021-03-22T06:33:24Z");
    const a = importId("trakt", "123", at);
    expect(a).toMatch(UUID_V7);
    expect(a).toBe(importId("trakt", "123", at));
    expect(uuidv7Time(a)).toBe(at);
  });

  test("one viewing is one ID per person, the same on every run", () => {
    const id = importId("netflix", "Stranger Things: Chapter One", 1_600_000_000_000);
    const when = new Date(1_600_000_000_000).toISOString();
    const rowan = importIdFor("rowan", id, when);
    expect(rowan).toMatch(UUID_V7);
    expect(rowan).toBe(importIdFor("rowan", id, when));
    expect(rowan).not.toBe(importIdFor("sam", id, when));
    expect(uuidv7Time(rowan)).toBe(1_600_000_000_000);
    expect(importIdFor("rowan", id, null)).toMatch(UUID_V7);
  });

  test("another entry, another source or another time is another ID", () => {
    const at = 1_600_000_000_000;
    const ids = new Set([
      importId("trakt", "1", at),
      importId("trakt", "2", at),
      importId("letterboxd", "1", at),
      importId("trakt", "1", at + 1),
    ]);
    expect(ids.size).toBe(4);
  });

  test("an undated entry still gets a valid ID", () => {
    expect(importId("trakt", "9", null)).toMatch(UUID_V7);
  });
});

describe("Trakt history", () => {
  test("films and episodes become viewings, with the TMDB IDs of the title and the episode", () => {
    const r = parseTrakt([
      {
        name: "history-movies.json",
        json: [
          {
            id: 1,
            watched_at: "2021-03-22T06:33:24.000Z",
            action: "watch",
            type: "movie",
            movie: movie(),
          },
        ],
      },
      {
        name: "history-shows.json",
        json: [
          {
            id: 2,
            watched_at: "2021-04-01T20:00:00.000Z",
            action: "watch",
            type: "episode",
            episode: episode(),
            show: show(),
          },
        ],
      },
    ]);
    expect(r.events).toEqual([
      {
        id: importId("trakt", "1", Date.parse("2021-03-22T06:33:24Z")),
        titleKey: "movie:603",
        episodeId: null,
        watchedAt: "2021-03-22T06:33:24.000Z",
        precision: "exact",
      },
      {
        id: importId("trakt", "2", Date.parse("2021-04-01T20:00:00Z")),
        titleKey: "tv:1399",
        episodeId: 63056,
        watchedAt: "2021-04-01T20:00:00.000Z",
        precision: "exact",
      },
    ]);
  });

  test("a rewatch is its own viewing; the same history entry twice is one", () => {
    const entry = (id: number, at: string) => ({
      id,
      watched_at: at,
      type: "movie",
      movie: movie(),
    });
    const r = parseTrakt([
      {
        name: "history-1.json",
        json: [entry(1, "2020-01-01T10:00:00.000Z"), entry(2, "2022-02-02T10:00:00.000Z")],
      },
      { name: "history-2.json", json: [entry(1, "2020-01-01T10:00:00.000Z")] },
    ]);
    expect(r.events).toHaveLength(2);
  });

  test("entries without a TMDB ID, without a date or of an unknown kind are counted, not lost silently", () => {
    const r = parseTrakt([
      {
        name: "history.json",
        json: [
          { id: 1, watched_at: "2020-01-01T10:00:00.000Z", type: "movie", movie: movie(null) },
          {
            id: 2,
            watched_at: "2020-01-01T10:00:00.000Z",
            type: "episode",
            episode: episode(null),
            show: show(),
          },
          { id: 3, watched_at: "2020-01-01T10:00:00.000Z", type: "movie", movie: movie(7) },
          { id: 4, type: "movie", movie: movie(8) },
          { id: 5, watched_at: "not a date", type: "movie", movie: movie(9) },
          { id: 6, watched_at: "2020-01-01T10:00:00.000Z", type: "podcast" },
        ],
      },
    ]);
    expect(r.events.map((e) => e.titleKey)).toEqual(["movie:7", "movie:8"]);
    // Entry 4 has no date: kept, with an unknown date.
    expect(r.events[1]).toMatchObject({ watchedAt: null, precision: "unknown" });
    expect(r.skipped).toEqual({ noId: 2, badDate: 1, unknownKind: 1 });
  });
});

describe("Trakt ratings and watchlist", () => {
  test("ratings of 1 to 10 become half stars; films, series and episodes", () => {
    const r = parseTrakt([
      {
        name: "ratings-movies.json",
        json: [{ rated_at: "2021-01-01T00:00:00.000Z", rating: 7, type: "movie", movie: movie() }],
      },
      {
        name: "ratings-shows.json",
        json: [{ rated_at: "2021-01-02T00:00:00.000Z", rating: 10, type: "show", show: show() }],
      },
      {
        name: "ratings-episodes.json",
        json: [
          {
            rated_at: "2021-01-03T00:00:00.000Z",
            rating: 1,
            type: "episode",
            episode: episode(),
            show: show(),
          },
        ],
      },
    ]);
    expect(r.ratings).toEqual([
      { target: "movie:603", titleKey: "movie:603", rating: 3.5, at: "2021-01-01T00:00:00.000Z" },
      { target: "tv:1399", titleKey: "tv:1399", rating: 5, at: "2021-01-02T00:00:00.000Z" },
      { target: "episode:63056", titleKey: "tv:1399", rating: 0.5, at: "2021-01-03T00:00:00.000Z" },
    ]);
  });

  test("season ratings are left out, and out-of-range ratings are ignored", () => {
    const r = parseTrakt([
      {
        name: "ratings-seasons.json",
        json: [
          {
            rated_at: "2021-01-01T00:00:00.000Z",
            rating: 8,
            type: "season",
            season: { number: 1, ids: { tmdb: 1 } },
            show: show(),
          },
          { rated_at: "2021-01-01T00:00:00.000Z", rating: 0, type: "movie", movie: movie() },
          { rated_at: "2021-01-01T00:00:00.000Z", rating: 11, type: "movie", movie: movie() },
        ],
      },
    ]);
    expect(r.ratings).toEqual([]);
  });

  test("the watchlist: films and series", () => {
    const r = parseTrakt([
      {
        name: "watchlist.json",
        json: [
          { listed_at: "2021-05-05T00:00:00.000Z", type: "movie", movie: movie() },
          { listed_at: "2021-05-06T00:00:00.000Z", type: "show", show: show() },
          {
            listed_at: "2021-05-07T00:00:00.000Z",
            type: "episode",
            episode: episode(),
            show: show(),
          },
        ],
      },
    ]);
    expect(r.watchlist.map((w) => w.titleKey)).toEqual(["movie:603", "tv:1399"]);
  });
});

describe("what a file is", () => {
  test("it is told from the content, not the name; unknown files and fields are ignored", () => {
    const r = parseTrakt([
      {
        name: "something-else.json",
        json: [
          {
            id: 1,
            watched_at: "2020-01-01T10:00:00.000Z",
            type: "movie",
            movie: movie(),
            extra: { x: 1 },
          },
        ],
      },
      { name: "comments.json", json: [{ comment: "nice", id: 5 }] },
      { name: "lists.json", json: { not: "an array" } },
      { name: "broken.json", json: null },
    ]);
    expect(r.events).toHaveLength(1);
    expect(r.ratings).toEqual([]);
  });

  test("nothing to import is an empty result", () => {
    const r = parseTrakt([]);
    expect(r).toEqual({
      events: [],
      ratings: [],
      watchlist: [],
      skipped: { noId: 0, badDate: 0, unknownKind: 0 },
    });
  });
});
