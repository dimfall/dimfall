import { describe, expect, test } from "vitest";
import {
  airedAt,
  asSummary,
  classifyAired,
  dueAnnouncements,
  nextDelivery,
  wallTimeToUtc,
} from "./notifications.ts";

const ep = (id: number, season: number, number: number, airDate: string | null) => ({
  id,
  season,
  number,
  airDate,
});

describe("what kind of news an aired episode is", () => {
  const all = [
    ep(1, 1, 1, "2025-01-01"),
    ep(2, 1, 2, "2025-01-08"),
    ep(3, 2, 1, "2026-01-01"),
    ep(4, 2, 2, "2026-01-08"),
    ep(5, 2, 3, "2026-06-01"),
  ];
  test("the first episode of a later season is a new season", () => {
    expect(classifyAired(all[2] as never, all)).toBe("new_season");
  });
  test("an episode after a long break within a season is a return", () => {
    expect(classifyAired(all[4] as never, all)).toBe("returning");
  });
  test("anything else is a new episode", () => {
    expect(classifyAired(all[1] as never, all)).toBe("new_episode");
    expect(classifyAired(all[3] as never, all)).toBe("new_episode");
  });
  test("the very first episode of a series is a new episode, not a season", () => {
    expect(classifyAired(all[0] as never, all)).toBe("new_episode");
  });
});

describe("when an episode counts as aired", () => {
  test("the exact time when TVmaze knows it", () => {
    expect(airedAt({ airstamp: 1234, airDate: "2026-10-18" }, "UTC")).toBe(1234);
  });
  test("otherwise noon of its air date in my time zone", () => {
    expect(airedAt({ airstamp: null, airDate: "2026-10-18" }, "UTC")).toBe(
      Date.UTC(2026, 9, 18, 12),
    );
    expect(airedAt({ airstamp: null, airDate: "2026-10-18" }, "Europe/Brussels")).toBe(
      Date.UTC(2026, 9, 18, 10),
    );
  });
  test("no date: never", () => {
    expect(airedAt({ airstamp: null, airDate: null }, "UTC")).toBeNull();
  });
});

describe("a wall-clock time in a time zone", () => {
  test("summer and winter time in Brussels", () => {
    expect(wallTimeToUtc("2026-07-01", "20:00", "Europe/Brussels")).toBe(Date.UTC(2026, 6, 1, 18));
    expect(wallTimeToUtc("2026-12-01", "20:00", "Europe/Brussels")).toBe(Date.UTC(2026, 11, 1, 19));
  });
  test("New York, and UTC", () => {
    expect(wallTimeToUtc("2026-10-18", "08:30", "America/New_York")).toBe(
      Date.UTC(2026, 9, 18, 12, 30),
    );
    expect(wallTimeToUtc("2026-10-18", "08:30", null)).toBe(Date.UTC(2026, 9, 18, 8, 30));
  });
});

describe("when a notification is sent", () => {
  const t = Date.UTC(2026, 9, 24, 19, 30); // 21:30 in Brussels, the night before winter time
  test("instantly: now", () => {
    expect(nextDelivery({ timing: "instant", localTime: null }, t, "Europe/Brussels")).toBe(t);
  });
  test("at a time of day: the next time the clock shows it, across the change to winter time", () => {
    // 20:00 has passed today, so tomorrow 20:00, which is 19:00 UTC after the clocks go back.
    expect(nextDelivery({ timing: "time_of_day", localTime: "20:00" }, t, "Europe/Brussels")).toBe(
      Date.UTC(2026, 9, 25, 19),
    );
    expect(nextDelivery({ timing: "digest", localTime: "22:00" }, t, "Europe/Brussels")).toBe(
      Date.UTC(2026, 9, 24, 20),
    );
  });
  test("switched off: never", () => {
    expect(nextDelivery({ timing: "off", localTime: null }, t, "UTC")).toBeNull();
  });
  test("a time of day without a time falls back to the evening", () => {
    expect(
      nextDelivery({ timing: "digest", localTime: null }, Date.UTC(2026, 9, 18, 6), "UTC"),
    ).toBe(Date.UTC(2026, 9, 18, 19));
  });
});

describe("which aired episodes to announce", () => {
  const all = [
    { id: 1, season: 1, number: 1, airDate: "2026-10-01", airstamp: null },
    { id: 2, season: 1, number: 2, airDate: "2026-10-08", airstamp: Date.UTC(2026, 9, 8, 2) },
    { id: 3, season: 1, number: 3, airDate: "2026-10-15", airstamp: null },
    { id: 9, season: 0, number: 1, airDate: "2026-10-08", airstamp: null },
  ];
  const base = {
    episodes: all,
    watched: new Set<number>(),
    includeSpecials: false,
    from: Date.UTC(2026, 9, 7),
    to: Date.UTC(2026, 9, 9),
    timeZone: "UTC",
  };

  test("aired in the window, unwatched, specials only when counted, each with its kind", () => {
    expect(dueAnnouncements(base)).toEqual([{ episode: all[1], kind: "new_episode" }]);
    expect(dueAnnouncements({ ...base, includeSpecials: true }).map((a) => a.episode.id)).toEqual([
      2, 9,
    ]);
    expect(dueAnnouncements({ ...base, watched: new Set([2]) })).toEqual([]);
  });

  test("the window is open at the start and closed at the end", () => {
    expect(dueAnnouncements({ ...base, from: Date.UTC(2026, 9, 8, 2) })).toEqual([]);
    expect(
      dueAnnouncements({ ...base, to: Date.UTC(2026, 9, 8, 2) }).map((a) => a.episode.id),
    ).toEqual([2]);
  });
});

describe("one message or a summary", () => {
  test("a digest is always one message; otherwise up to three single ones", () => {
    expect(asSummary(1, "digest")).toBe(true);
    expect(asSummary(3, "instant")).toBe(false);
    expect(asSummary(4, "time_of_day")).toBe(true);
  });
});

describe("clock changes are handled the same way everywhere", () => {
  test("a time that does not exist (the spring-forward hour) moves to after the change", () => {
    // 02:30 on 2026-03-08 does not exist in New York; it becomes 03:30 EDT = 07:30 UTC.
    expect(wallTimeToUtc("2026-03-08", "02:30", "America/New_York")).toBe(
      Date.UTC(2026, 2, 8, 7, 30),
    );
    // Same in Brussels on 2026-03-29: 03:30 CEST = 01:30 UTC.
    expect(wallTimeToUtc("2026-03-29", "02:30", "Europe/Brussels")).toBe(
      Date.UTC(2026, 2, 29, 1, 30),
    );
  });

  test("a time that happens twice (the fall-back hour) is taken the second time", () => {
    // 01:30 on 2026-11-01 happens twice in New York; the second is 01:30 EST = 06:30 UTC.
    expect(wallTimeToUtc("2026-11-01", "01:30", "America/New_York")).toBe(
      Date.UTC(2026, 10, 1, 6, 30),
    );
    // 02:30 on 2026-10-25 happens twice in Brussels; the second is 02:30 CET = 01:30 UTC.
    expect(wallTimeToUtc("2026-10-25", "02:30", "Europe/Brussels")).toBe(
      Date.UTC(2026, 9, 25, 1, 30),
    );
  });
});
