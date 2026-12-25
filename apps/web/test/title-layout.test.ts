import { describe, expect, test } from "vitest";
import { byDay, nextPerSeries } from "../src/features/home/comingUp.ts";
import { foldedCount, openingSeason, seasonOrder } from "../src/features/title/layout.ts";

const ep = (id: number) => ({ id });
const season = (number: number) => ({ number });

describe("folding watched episodes", () => {
  const episodes = [1, 2, 3, 4, 5].map(ep);
  test("folds the watched run at the start", () => {
    expect(foldedCount(episodes, new Set([1, 2, 3]))).toBe(3);
  });
  test("stops at the first episode not watched", () => {
    expect(foldedCount(episodes, new Set([1, 2, 4, 5]))).toBe(2);
  });
  test("one episode is not worth a line", () => {
    expect(foldedCount(episodes, new Set([1]))).toBe(0);
  });
  test("a season watched in full stays open", () => {
    expect(foldedCount(episodes, new Set([1, 2, 3, 4, 5]))).toBe(0);
    expect(foldedCount([], new Set())).toBe(0);
  });
});

describe("which season opens", () => {
  const seasons = [0, 1, 2, 3].map(season);
  test("specials go last", () => {
    expect(seasonOrder(seasons).map((s) => s.number)).toEqual([1, 2, 3, 0]);
  });
  test("the season of the next episode", () => {
    expect(openingSeason(seasons, 2, 3)).toBe(2);
  });
  test("up to date: the season of what airs next, else the last one", () => {
    expect(openingSeason(seasons, undefined, 2)).toBe(2);
    expect(openingSeason(seasons, undefined, undefined)).toBe(3);
  });
  test("specials alone, or no seasons", () => {
    expect(openingSeason([season(0)], undefined, undefined)).toBe(0);
    expect(openingSeason([], undefined, undefined)).toBeNull();
  });
});

describe("coming up", () => {
  const entry = (titleKey: string, airDate: string, extra: object = {}) => ({
    kind: "episode",
    watched: false,
    titleKey,
    airDate,
    ...extra,
  });
  test("keeps each series' first episode after today, soonest first", () => {
    const list = nextPerSeries(
      [
        entry("tv:2", "2026-03-09"),
        entry("tv:1", "2026-03-05"),
        entry("tv:2", "2026-03-04"),
        entry("tv:3", "2026-03-01"),
        entry("tv:4", "2026-03-04", { watched: true }),
        entry("movie:5", "2026-03-04", { kind: "movie" }),
      ],
      "2026-03-01",
    );
    expect(list.map((e) => `${e.titleKey} ${e.airDate}`)).toEqual([
      "tv:2 2026-03-04",
      "tv:1 2026-03-05",
    ]);
  });
  test("groups by day, keeping the order", () => {
    const days = byDay([
      entry("tv:1", "2026-03-04"),
      entry("tv:2", "2026-03-04"),
      entry("tv:3", "2026-03-06"),
    ]);
    expect(days.map((d) => [d.day, d.entries.length])).toEqual([
      ["2026-03-04", 2],
      ["2026-03-06", 1],
    ]);
  });
});
