import { describe, expect, test } from "vitest";
import { type StatRow, summarize } from "./stats.ts";

const row = (day: string, o: Partial<StatRow> = {}): StatRow => ({
  day,
  hour: 20,
  weekday: 1,
  kind: "tv",
  titleKey: "tv:1",
  minutes: 45,
  genreIds: [18],
  ...o,
});

const TODAY = "2026-10-21";

describe("totals", () => {
  test("minutes, episodes, films, distinct titles and active days", () => {
    const s = summarize(
      [
        row("2026-01-02"),
        row("2026-01-02", { titleKey: "tv:2", minutes: 30 }),
        row("2026-02-03", { kind: "movie", titleKey: "movie:9", minutes: 120 }),
      ],
      { year: 2026, today: TODAY },
    );
    expect(s.totals).toEqual({
      minutes: 195,
      filmMinutes: 120,
      episodes: 2,
      films: 1,
      titles: 3,
      activeDays: 2,
    });
  });

  test("a year only counts that year; years lists them all, newest first", () => {
    const rows = [row("2025-12-31"), row("2026-01-01"), row("2024-05-05")];
    const s = summarize(rows, { year: 2026, today: TODAY });
    expect(s.totals.episodes).toBe(1);
    expect(s.years).toEqual([2026, 2025, 2024]);
    expect(summarize(rows, { year: null, today: TODAY }).totals.episodes).toBe(3);
  });

  test("nothing at all is zeros, not an error", () => {
    const s = summarize([], { year: null, today: TODAY });
    expect(s.totals).toEqual({
      minutes: 0,
      filmMinutes: 0,
      episodes: 0,
      films: 0,
      titles: 0,
      activeDays: 0,
    });
    expect(s.years).toEqual([]);
    expect(s.streaks).toEqual({ longest: 0, current: 0 });
    expect(s.topTitles).toEqual([]);
    expect(s.busiestDay).toBeNull();
  });
});

describe("over time", () => {
  test("twelve months of a year with their minutes and counts, empty ones included", () => {
    const s = summarize(
      [
        row("2026-01-02"),
        row("2026-01-09", { kind: "movie", titleKey: "movie:1", minutes: 100 }),
        row("2026-03-01"),
      ],
      { year: 2026, today: TODAY },
    );
    expect(s.perMonth).toHaveLength(12);
    expect(s.perMonth[0]).toEqual({ month: "2026-01", minutes: 145, episodes: 1, films: 1 });
    expect(s.perMonth[1]).toEqual({ month: "2026-02", minutes: 0, episodes: 0, films: 0 });
    expect(s.perMonth[2]?.episodes).toBe(1);
  });

  test("all time lists every month that has something, oldest first", () => {
    const s = summarize([row("2025-11-01"), row("2026-02-01")], { year: null, today: TODAY });
    expect(s.perMonth.map((m) => m.month)).toEqual(["2025-11", "2026-02"]);
  });

  test("per day counts for the heatmap, weekdays and hours", () => {
    const s = summarize(
      [
        row("2026-01-02", { weekday: 5, hour: 21 }),
        row("2026-01-02", { weekday: 5, hour: 22 }),
        row("2026-01-04", { weekday: 0, hour: 21 }),
      ],
      { year: 2026, today: TODAY },
    );
    expect(s.perDay).toEqual({ "2026-01-02": 2, "2026-01-04": 1 });
    expect(s.byWeekday).toEqual([1, 0, 0, 0, 0, 2, 0]);
    expect(s.byHour[21]).toBe(2);
    expect(s.byHour[22]).toBe(1);
    expect(s.busiestDay).toEqual({ day: "2026-01-02", count: 2 });
  });
});

describe("streaks", () => {
  test("the longest run of days in a row", () => {
    const days = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-10", "2026-03-11"];
    const s = summarize(
      days.map((d) => row(d)),
      { year: null, today: TODAY },
    );
    expect(s.streaks.longest).toBe(3);
  });

  test("the current streak counts when the last day is today or yesterday", () => {
    const current = (days: string[]) =>
      summarize(
        days.map((d) => row(d)),
        { year: null, today: TODAY },
      ).streaks.current;
    expect(current(["2026-10-18", "2026-10-19", "2026-10-20"])).toBe(3);
    expect(current(["2026-10-19", "2026-10-20", "2026-10-21"])).toBe(3);
    // The last day was the day before yesterday: it is over.
    expect(current(["2026-10-17", "2026-10-18", "2026-10-19"])).toBe(0);
  });

  test("a broken streak is zero now", () => {
    const s = summarize([row("2026-10-01"), row("2026-10-02")], { year: null, today: TODAY });
    expect(s.streaks.current).toBe(0);
    expect(s.streaks.longest).toBe(2);
  });

  test("streaks run across month and year ends", () => {
    const s = summarize(
      ["2025-12-30", "2025-12-31", "2026-01-01"].map((d) => row(d)),
      { year: null, today: TODAY },
    );
    expect(s.streaks.longest).toBe(3);
  });
});

describe("what you watched most", () => {
  test("top titles by time, with how many viewings", () => {
    const rows = [
      row("2026-01-01", { titleKey: "tv:1", minutes: 50 }),
      row("2026-01-02", { titleKey: "tv:1", minutes: 50 }),
      row("2026-01-03", { titleKey: "tv:2", minutes: 60 }),
      row("2026-01-04", { kind: "movie", titleKey: "movie:3", minutes: 20 }),
    ];
    const s = summarize(rows, { year: 2026, today: TODAY });
    expect(s.topTitles).toEqual([
      { titleKey: "tv:1", minutes: 100, count: 2 },
      { titleKey: "tv:2", minutes: 60, count: 1 },
      { titleKey: "movie:3", minutes: 20, count: 1 },
    ]);
  });

  test("at most ten titles", () => {
    const rows = Array.from({ length: 15 }, (_, i) => row("2026-01-01", { titleKey: `tv:${i}` }));
    expect(summarize(rows, { year: 2026, today: TODAY }).topTitles).toHaveLength(10);
  });

  test("genres by time, a title counted in each of its genres, shares of the total", () => {
    const rows = [
      row("2026-01-01", { minutes: 60, genreIds: [18, 35] }),
      row("2026-01-02", { minutes: 40, genreIds: [35] }),
      row("2026-01-03", { minutes: 100, genreIds: [] }),
    ];
    const s = summarize(rows, { year: 2026, today: TODAY });
    expect(s.topGenres).toEqual([
      { genreId: 35, minutes: 100, share: 0.5 },
      { genreId: 18, minutes: 60, share: 0.3 },
    ]);
  });
});

describe("people, networks, the first viewing, ratings and a month", () => {
  const ann = { id: 1, name: "Ann", profilePath: null };
  const bo = { id: 2, name: "Bo", profilePath: "/bo.jpg" };

  test("people in the most titles, networks by time, and the first viewing", () => {
    const s = summarize(
      [
        row("2026-03-02", { titleKey: "tv:1", people: [ann, bo], networks: ["HBO"] }),
        row("2026-03-03", { titleKey: "tv:1", people: [ann, bo], networks: ["HBO"] }),
        row("2026-02-01", { titleKey: "movie:2", kind: "movie", minutes: 120, people: [ann] }),
        row("2026-04-01", { titleKey: "tv:3", people: [bo, ann], networks: ["Netflix"] }),
      ],
      { year: 2026, today: TODAY },
    );
    expect(s.topPeople.map((p) => [p.name, p.titles])).toEqual([
      ["Ann", 3],
      ["Bo", 2],
    ]);
    expect(s.topNetworks).toEqual([
      { name: "HBO", titles: 1, minutes: 90 },
      { name: "Netflix", titles: 1, minutes: 45 },
    ]);
    expect(s.first).toEqual({ titleKey: "movie:2", day: "2026-02-01" });
  });

  test("someone in one title only is no pattern", () => {
    const s = summarize([row("2026-03-02", { people: [ann] })], { year: 2026, today: TODAY });
    expect(s.topPeople).toEqual([]);
  });

  test("a month counts only that month; ratings of the period with their spread", () => {
    const s = summarize([row("2026-03-02"), row("2026-03-30"), row("2026-04-01")], {
      year: 2026,
      month: "2026-03",
      today: TODAY,
      ratings: [
        { day: "2026-03-05", stars: 4.5 },
        { day: "2026-03-06", stars: 3 },
        { day: "2026-04-06", stars: 1 },
      ],
    });
    expect(s.totals.episodes).toBe(2);
    expect(s.perMonth.map((x) => x.month)).toEqual(["2026-03"]);
    expect(s.ratings.count).toBe(2);
    expect(s.ratings.average).toBe(3.8);
    expect(s.ratings.distribution[8]).toBe(1);
    expect(s.ratings.distribution[5]).toBe(1);
  });
});
