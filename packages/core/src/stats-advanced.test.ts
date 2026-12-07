import { describe, expect, test } from "vitest";
import type { StatRow } from "./stats.ts";
import { summarize } from "./stats.ts";
import { type AdvancedInput, advanced, filterRows } from "./stats-advanced.ts";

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

const base = (rows: StatRow[], o: Partial<AdvancedInput> = {}): AdvancedInput => ({
  rows,
  period: { year: 2026 },
  compare: null,
  today: "2026-10-21",
  months: ["2026-01", "2026-02"],
  seasonSizes: new Map(),
  outcomes: new Map(),
  ratings: [],
  ...o,
});

describe("filterRows", () => {
  const rows = [
    row("2026-01-01", { source: "plex", kind: "movie", language: "en", genreIds: [28] }),
    row("2026-01-02", { networks: ["HBO"], withIds: ["u2"], rewatch: true }),
    row("2026-01-03", { source: "jellyfin", language: "nl" }),
  ];
  test("each filter on its own", () => {
    expect(filterRows(rows, { kind: "movie" })).toHaveLength(1);
    expect(filterRows(rows, { sources: ["manual"] })).toHaveLength(1);
    expect(filterRows(rows, { sources: ["plex", "jellyfin"] })).toHaveLength(2);
    expect(filterRows(rows, { genres: [28] })).toHaveLength(1);
    expect(filterRows(rows, { networks: ["HBO"] })).toHaveLength(1);
    expect(filterRows(rows, { language: "nl" })).toHaveLength(1);
    expect(filterRows(rows, { withId: "u2" })).toHaveLength(1);
    expect(filterRows(rows, { rewatches: false })).toHaveLength(2);
  });
  test("together they all apply; nothing set keeps everything", () => {
    expect(filterRows(rows, {})).toHaveLength(3);
    expect(filterRows(rows, { kind: "tv", withId: "u2", rewatches: false })).toHaveLength(0);
  });
});

describe("a custom range", () => {
  test("replaces the year, with every month in between", () => {
    const rows = [row("2025-12-31"), row("2026-01-15"), row("2026-03-02"), row("2026-04-01")];
    const s = summarize(rows, {
      year: null,
      from: "2025-12-15",
      to: "2026-03-31",
      today: "2026-10-21",
    });
    expect(s.totals.episodes).toBe(3);
    expect(s.perMonth.map((m) => m.month)).toEqual(["2025-12", "2026-01", "2026-02", "2026-03"]);
    expect(s.perMonth[2]?.episodes).toBe(0);
  });
});

describe("compare", () => {
  test("totals and months of the other period; none without one", () => {
    const rows = [row("2025-02-01"), row("2025-02-02"), row("2026-02-01")];
    expect(advanced(base(rows)).compare).toBeNull();
    const a = advanced(base(rows, { compare: { year: 2025 } }));
    expect(a.compare?.totals.episodes).toBe(2);
    expect(a.compare?.perMonth).toHaveLength(12);
  });
});

describe("heat", () => {
  test("weekday by hour, and the viewings without a time", () => {
    const a = advanced(
      base([
        row("2026-01-05", { weekday: 1, hour: 20 }),
        row("2026-01-05", { weekday: 1, hour: 20 }),
        row("2026-01-06", { weekday: 2, hour: null }),
        row("2025-01-06", { weekday: 2, hour: 3 }),
      ]),
    );
    expect(a.heat.cells[1]?.[20]).toBe(2);
    expect(a.heat.noTime).toBe(1);
    expect(a.heat.total).toBe(3);
  });
});

describe("by source", () => {
  test("per month, a sixth source folds into other", () => {
    const names = ["a", "b", "c", "d", "e", "f"];
    const rows = names.flatMap((s, i) =>
      Array.from({ length: 6 - i }, () => row("2026-02-01", { source: s })),
    );
    const a = advanced(base([...rows, row("2026-01-01")])).bySource;
    expect(a.sources).toEqual(["a", "b", "c", "d", "e", "other"]);
    expect(a.perMonth[1]?.counts).toEqual([6, 5, 4, 3, 2, 1]);
    expect(a.perMonth[0]?.counts).toEqual([0, 0, 0, 0, 0, 1]);
  });
});

describe("sessions", () => {
  const H = 3_600_000;
  const ep = (i: number, at: number, titleKey = "tv:1") =>
    row("2026-01-10", { titleKey, at, minutes: 60, itemId: `episode:${i}` });
  test("under 30 minutes between end and start chains; the top five by length", () => {
    const t = Date.UTC(2026, 0, 10, 18);
    const a = advanced(
      base([
        ep(1, t),
        ep(2, t + H + 10 * 60_000),
        ep(3, t + 2 * H + 20 * 60_000),
        ep(4, t + 2 * H + 20 * 60_000 + H + 31 * 60_000),
        ep(5, t, "tv:2"),
        row("2026-01-10", { at: null }),
      ]),
    ).sessions;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ titleKey: "tv:1", count: 3, minutes: 180 });
  });
});

describe("series you started", () => {
  test("outcomes of series first watched in the period, and the median days to finish a season", () => {
    const ep = (title: string, season: number, n: number, day: string) =>
      row(day, { titleKey: title, season, itemId: `episode:${title}${n}` });
    const rows = [
      ep("tv:1", 1, 1, "2026-01-01"),
      ep("tv:1", 1, 2, "2026-01-05"),
      ep("tv:2", 1, 1, "2026-02-01"),
      ep("tv:2", 1, 2, "2026-02-03"),
      ep("tv:3", 1, 1, "2025-12-31"),
      ep("tv:4", 1, 1, "2026-03-01"),
    ];
    const a = advanced(
      base(rows, {
        seasonSizes: new Map([
          ["tv:1:1", 2],
          ["tv:2:1", 2],
          ["tv:4:1", 10],
        ]),
        outcomes: new Map([
          ["tv:1", "finished"],
          ["tv:4", "stopped"],
        ]),
      }),
    ).seriesOutcome;
    expect(a).toMatchObject({
      started: 3,
      finished: 1,
      watching: 1,
      stopped: 1,
      seasonsFinished: 2,
    });
    // Seasons took 4 and 2 days.
    expect(a.medianDaysToFinishSeason).toBe(3);
  });
  test("no data gives a null median", () => {
    expect(advanced(base([])).seriesOutcome).toMatchObject({
      started: 0,
      medianDaysToFinishSeason: null,
    });
  });
});

describe("you against TMDB", () => {
  test("three above, three below, the average, only titles watched in the period", () => {
    const rows = ["a", "b", "c", "d", "e"].map((k) => row("2026-01-01", { titleKey: `tv:${k}` }));
    const r = (k: string, stars: number, tmdb: number) => ({ titleKey: `tv:${k}`, stars, tmdb });
    const v = advanced(
      base(rows, {
        ratings: [r("a", 5, 3), r("b", 4, 3.5), r("c", 1, 4), r("d", 3, 3), r("zz", 5, 1)],
      }),
    ).vsTmdb;
    expect(v.count).toBe(4);
    expect(v.above.map((x) => x.titleKey)).toEqual(["tv:a", "tv:b"]);
    expect(v.below.map((x) => x.titleKey)).toEqual(["tv:c"]);
    // Differences 2, 0.5, -3 and 0 average to -0.125.
    expect(v.average).toBeCloseTo(-0.12, 2);
  });
});

describe("people behind it", () => {
  test("directors and actors by minutes", () => {
    const a = advanced(
      base([
        row("2026-01-01", {
          titleKey: "movie:1",
          minutes: 100,
          directors: ["Ana"],
          people: [{ id: 1, name: "Bo", profilePath: null }],
        }),
        row("2026-01-02", { titleKey: "movie:2", minutes: 120, directors: ["Ana", "Cy"] }),
      ]),
    ).crew;
    expect(a.directors).toEqual([
      { name: "Ana", titles: 2, minutes: 220 },
      { name: "Cy", titles: 1, minutes: 120 },
    ]);
    expect(a.actors[0]).toMatchObject({ id: 1, titles: 1, minutes: 100 });
  });
});

describe("per day", () => {
  test("a range of 62 days or fewer lists every day, with the comparison beside it", () => {
    const rows = [
      row("2026-03-01"),
      row("2026-03-01", { minutes: 30 }),
      row("2026-03-03"),
      row("2026-02-02"),
    ];
    const a = advanced(
      base(rows, {
        period: { year: null, from: "2026-03-01", to: "2026-03-04" },
        compare: { year: null, from: "2026-02-01", to: "2026-02-04" },
      }),
    );
    expect(a.perDay?.map((d) => d.day)).toEqual([
      "2026-03-01",
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
    ]);
    expect(a.perDay?.[0]).toEqual({ day: "2026-03-01", minutes: 75, plays: 2 });
    expect(a.compare?.perDay?.[1]).toEqual({ day: "2026-02-02", minutes: 45, plays: 1 });
  });
  test("a month is per day; 63 days, a year and all time are not", () => {
    const m = advanced(base([], { period: { year: 2026, month: "2026-02" } }));
    expect(m.perDay).toHaveLength(28);
    const edge = (to: string) =>
      advanced(base([], { period: { year: null, from: "2026-01-01", to } })).perDay;
    expect(edge("2026-03-03")).toHaveLength(62);
    expect(edge("2026-03-04")).toBeNull();
    expect(advanced(base([])).perDay).toBeNull();
    expect(advanced(base([], { period: { year: null } })).perDay).toBeNull();
  });
  test("a long comparison period has no days", () => {
    const a = advanced(
      base([], {
        period: { year: null, from: "2026-03-01", to: "2026-03-10" },
        compare: { year: 2025 },
      }),
    );
    expect(a.compare?.perDay).toBeNull();
  });
});

describe("most rewatched", () => {
  test("extra viewings per title, top five, in the period only", () => {
    const rows = [
      row("2026-01-01", { kind: "movie", titleKey: "movie:1", minutes: 100 }),
      row("2026-01-02", { kind: "movie", titleKey: "movie:1", minutes: 100, rewatch: true }),
      row("2026-01-03", { kind: "movie", titleKey: "movie:1", minutes: 100, rewatch: true }),
      row("2026-01-04", { titleKey: "tv:2", rewatch: true }),
      row("2025-01-04", { titleKey: "tv:3", rewatch: true }),
      row("2026-01-05", { titleKey: "tv:4" }),
    ];
    const r = advanced(base(rows)).rewatched;
    expect(r).toEqual([
      { titleKey: "movie:1", kind: "movie", count: 2, minutes: 200 },
      { titleKey: "tv:2", kind: "tv", count: 1, minutes: 45 },
    ]);
  });
  test("none without rewatches, and never more than five", () => {
    expect(advanced(base([row("2026-01-01")])).rewatched).toEqual([]);
    const many = Array.from({ length: 8 }, (_, i) =>
      row("2026-01-01", { titleKey: `tv:${i}`, rewatch: true }),
    );
    expect(advanced(base(many)).rewatched).toHaveLength(5);
  });
});
