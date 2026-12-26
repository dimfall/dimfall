import { describe, expect, test } from "vitest";
import {
  chunk,
  filterItems,
  type Item,
  mayMark,
  nextEpisodes,
  planTitle,
  rangeKeys,
  statusChoices,
  statusCounts,
} from "../src/features/library/model.ts";

const item = (key: string, over: Partial<Item> = {}): Item => ({
  key,
  kind: "tv",
  title: key,
  year: 2020,
  posterPath: null,
  status: "watching",
  watchedCount: 1,
  airedCount: 3,
  totalCount: 4,
  lastViewingAt: null,
  addedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const ep = (id: number, number: number, airDate: string) => ({
  id,
  number,
  name: `E${number}`,
  overview: "",
  airDate,
  runtime: 40,
  stillPath: null,
});

const view = {
  firstDate: "2020-01-01",
  seasons: [
    { number: 0, episodes: [ep(1, 1, "2020-01-01")] },
    {
      number: 1,
      episodes: [
        ep(11, 1, "2020-01-01"),
        ep(12, 2, "2020-01-08"),
        ep(13, 3, "2020-01-15"),
        ep(14, 4, "2099-01-01"),
      ],
    },
  ],
} as never;

const watched = (ids: number[], includeSpecials = false) =>
  ({
    includeSpecials,
    items: Object.fromEntries(
      ids.map((id) => [`episode:${id}`, { count: 1, lastWatchedAt: null, eventIds: ["a"] }]),
    ),
  }) as never;

describe("library logic", () => {
  test("filters by status, type and list together", () => {
    const items = [item("tv:1"), item("movie:2", { kind: "movie", status: "want" }), item("tv:3")];
    const keys = (f: Parameters<typeof filterItems>[1]) => filterItems(items, f).map((i) => i.key);
    expect(keys({ status: "watching", type: "tv", members: null })).toEqual(["tv:1", "tv:3"]);
    expect(keys({ status: "", type: "", members: new Set(["movie:2"]) })).toEqual(["movie:2"]);
  });

  test("an empty status is hidden unless it is the chosen one", () => {
    const items = [item("tv:1")];
    expect(statusCounts(items, "").map((c) => c.st)).toEqual(["watching"]);
    expect(statusCounts(items, "paused")).toContainEqual({ st: "paused", n: 0 });
  });

  test("a range runs from the anchor to the target in either direction", () => {
    const keys = ["a", "b", "c", "d"];
    expect(rangeKeys(keys, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeKeys(keys, "c", "a")).toEqual(["a", "b", "c"]);
    expect(rangeKeys(keys, null, "c")).toEqual(["c"]);
    expect(rangeKeys(keys, "gone", "c")).toEqual(["c"]);
  });

  test("a mark counts aired, unwatched episodes, and specials only when the title does", () => {
    const series = item("tv:1");
    expect(planTitle(series, view, watched([11]), "2026-01-01").map((p) => p.episodeId)).toEqual([
      12, 13,
    ]);
    expect(planTitle(series, view, watched([11], true), "2026-01-01")).toHaveLength(3);
  });

  test("a film counts when it is out and unwatched", () => {
    const film = item("movie:2", { kind: "movie", watchedCount: 0, airedCount: 1, totalCount: 1 });
    expect(planTitle(film, view, undefined, "2026-01-01")).toEqual([
      { titleKey: "movie:2", episodeId: null },
    ]);
    expect(planTitle(film, view, undefined, "2019-01-01")).toEqual([]);
    expect(mayMark({ ...film, watchedCount: 1 })).toBe(false);
  });

  test("the next three aired episodes start where progress is", () => {
    expect(nextEpisodes(view, watched([11]), "2026-01-01").map((e) => e.number)).toEqual([2, 3]);
  });

  test("status choices follow the title page", () => {
    expect(statusChoices("tv", "watching")).toEqual(["pause", "stop"]);
    expect(statusChoices("tv", "completed")).toEqual([]);
    expect(statusChoices("movie", "want")).toEqual(["unwant"]);
    expect(statusChoices("tv", "paused")).toEqual(["resume"]);
  });

  test("events are sent in chunks", () => {
    expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });
});
