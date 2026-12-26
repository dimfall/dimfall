import { describe, expect, test } from "vitest";
import {
  type Choice,
  fits,
  leftOut,
  meanScore,
  moodsOf,
  sortChoices,
  suggest,
  weightedScore,
} from "./choose.ts";

const DAY = 86_400_000;
const choice = (key: string, more: Partial<Choice> = {}): Choice => ({
  key,
  kind: "movie",
  title: key,
  genreIds: [],
  minutes: 90,
  rank: 7,
  addedAt: 0,
  onWatchlist: false,
  started: false,
  ...more,
});

describe("what is left out", () => {
  test("a film seen", () => {
    expect(leftOut({ kind: "movie", status: null, viewings: 1 })).toBe(true);
    expect(leftOut({ kind: "movie", status: "want", viewings: 0 })).toBe(false);
  });

  test.each(["up_to_date", "completed", "stopped"] as const)("a series that is %s", (status) => {
    expect(leftOut({ kind: "tv", status, viewings: 3 })).toBe(true);
  });

  test("not a series being watched or paused", () => {
    expect(leftOut({ kind: "tv", status: "watching", viewings: 3 })).toBe(false);
    expect(leftOut({ kind: "tv", status: "paused", viewings: 3 })).toBe(false);
  });
});

describe("scores", () => {
  test("few votes never lead", () => {
    const mean = 7;
    const few = weightedScore(10, 3, mean) as number;
    const many = weightedScore(8.4, 5000, mean) as number;
    expect(many).toBeGreaterThan(few);
  });

  test("no votes is no score, and does not count in the mean", () => {
    expect(weightedScore(0, 0, 7)).toBeNull();
    expect(weightedScore(null, 10, 7)).toBeNull();
    expect(
      meanScore([
        { score: 8, votes: 5 },
        { score: 0, votes: 0 },
      ]),
    ).toBe(8);
    expect(meanScore([])).toBe(0);
    expect(
      meanScore([
        { score: 10, votes: 1 },
        { score: 7, votes: 999 },
      ]),
    ).toBeCloseTo(7, 1);
  });
});

test("a title may have several moods", () => {
  expect(moodsOf([35, 27, 16])).toEqual(["funny", "scary"]);
  expect(moodsOf([10765, 10759])).toEqual(["exciting", "otherWorlds"]);
});

test("an unknown length is only left out while a length is chosen", () => {
  const c = choice("a", { minutes: null });
  expect(fits(c, { type: "all" })).toBe(true);
  expect(fits(c, { type: "all", maxMinutes: 500 })).toBe(false);
  expect(fits(choice("b"), { type: "tv" })).toBe(false);
});

test("every sort puts what is unknown last", () => {
  const list = [
    choice("b", { rank: null, addedAt: null, minutes: null }),
    choice("c", { rank: 6, addedAt: 1, minutes: 100 }),
    choice("a", { rank: 8, addedAt: 2, minutes: 120 }),
  ];
  const keys = (s: "top" | "new" | "shortest" | "name") => sortChoices(list, s).map((c) => c.key);
  expect(keys("top")).toEqual(["a", "c", "b"]);
  expect(keys("new")).toEqual(["a", "c", "b"]);
  expect(keys("shortest")).toEqual(["c", "a", "b"]);
  expect(keys("name")).toEqual(["a", "b", "c"]);
});

describe("suggestions", () => {
  const list = Array.from({ length: 40 }, (_, n) =>
    choice(`k${n}`, {
      onWatchlist: n < 3,
      started: n >= 3 && n < 5,
      addedAt: n < 8 ? 100 * DAY : 0,
    }),
  );
  const run = (seed: string, more = {}) =>
    suggest(list, { seed, now: 101 * DAY, liked: new Set(["k20"]), ...more });

  test("at most twelve, each once, reasons taking turns", () => {
    const got = run("u:2026-12-22");
    expect(got).toHaveLength(12);
    expect(new Set(got.map((g) => g.choice.key)).size).toBe(12);
    expect(got.slice(0, 5).map((g) => g.reason)).toEqual([
      "liked",
      "watchlist",
      "started",
      "new",
      "top",
    ]);
  });

  test("the same for a day, another the next", () => {
    expect(run("u:2026-12-22")).toEqual(run("u:2026-12-22"));
    expect(run("u:2026-12-23")).not.toEqual(run("u:2026-12-22"));
  });

  test("short enough only once a length is chosen", () => {
    const reasons = (m?: number) => run("s", { maxMinutes: m }).map((g) => g.reason);
    expect(reasons()).not.toContain("short");
    expect(reasons(100)).toContain("short");
  });
});
