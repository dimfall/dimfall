import { describe, expect, test } from "vitest";
import { matchAirstamps } from "./airtimes.ts";

const local = [
  { id: 11, season: 1, number: 1, airDate: "2021-01-01" },
  { id: 12, season: 1, number: 2, airDate: "2021-01-08" },
  { id: 21, season: 2, number: 1, airDate: null },
];

describe("matching TVmaze air times to catalog episodes", () => {
  test("by season and episode number, as UTC milliseconds", () => {
    const m = matchAirstamps(
      [
        { season: 1, number: 1, airstamp: "2021-01-02T02:00:00+00:00" },
        { season: 1, number: 2, airstamp: "2021-01-08T21:00:00-05:00" },
      ],
      local,
    );
    expect(m.get(11)).toBe(Date.UTC(2021, 0, 2, 2));
    expect(m.get(12)).toBe(Date.UTC(2021, 0, 9, 2));
  });

  test("a date TMDB does not have yet is taken as it is", () => {
    const m = matchAirstamps(
      [{ season: 2, number: 1, airstamp: "2022-03-01T20:00:00+00:00" }],
      local,
    );
    expect(m.get(21)).toBe(Date.UTC(2022, 2, 1, 20));
  });

  test("specials without a number, missing or broken times, and unknown episodes are skipped", () => {
    const m = matchAirstamps(
      [
        { season: 1, number: null, airstamp: "2021-01-02T02:00:00+00:00" },
        { season: 1, number: 1, airstamp: null },
        { season: 1, number: 2, airstamp: "not a time" },
        { season: 9, number: 9, airstamp: "2021-01-02T02:00:00+00:00" },
      ],
      local,
    );
    expect(m.size).toBe(0);
  });

  test("a time far from TMDB's date points at a different episode: it is refused", () => {
    // One day of difference is time zones; weeks apart means the numbering does not line up.
    const m = matchAirstamps(
      [
        { season: 1, number: 1, airstamp: "2021-01-02T02:00:00+00:00" },
        { season: 1, number: 2, airstamp: "2021-03-01T02:00:00+00:00" },
      ],
      local,
    );
    expect([...m.keys()]).toEqual([11]);
  });
});
