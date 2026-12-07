import { describe, expect, test } from "vitest";
import {
  buildIcs,
  bundleBySeries,
  type CalendarEntry,
  entryDay,
  episodeRange,
  flagEpisodes,
  groupByDay,
} from "./calendar.ts";

const entry = (over: Partial<CalendarEntry>): CalendarEntry => ({
  kind: "episode",
  titleKey: "tv:1",
  title: "The Lantern Keepers",
  season: 1,
  number: 1,
  episodeName: "Pilot",
  episodeId: 11,
  airstamp: null,
  airDate: "2026-10-20",
  runtime: 50,
  premiere: null,
  finale: false,
  ...over,
});

describe("which day an entry belongs to", () => {
  test("an exact time lands on the day it is in my time zone", () => {
    const e = entry({ airstamp: Date.UTC(2026, 9, 20, 23, 30) });
    expect(entryDay(e, "UTC")).toBe("2026-10-20");
    expect(entryDay(e, "Europe/Brussels")).toBe("2026-10-21");
    expect(entryDay(e, "America/New_York")).toBe("2026-10-20");
  });

  test("a date without a time stays on that date, whatever the zone", () => {
    expect(entryDay(entry({}), "Pacific/Auckland")).toBe("2026-10-20");
  });
});

describe("the agenda", () => {
  test("grouped by day, days in order, timed entries by time, untimed ones last", () => {
    const a = entry({ episodeId: 1, airstamp: Date.UTC(2026, 9, 20, 20) });
    const b = entry({ episodeId: 2, airstamp: Date.UTC(2026, 9, 20, 18) });
    const c = entry({ episodeId: 3, title: "A Show", airstamp: null, airDate: "2026-10-20" });
    const d = entry({ episodeId: 4, airstamp: null, airDate: "2026-10-19" });
    const days = groupByDay([a, b, c, d], "UTC");
    expect(days.map((x) => x.day)).toEqual(["2026-10-19", "2026-10-20"]);
    expect(days[1]?.entries.map((x) => x.episodeId)).toEqual([2, 1, 3]);
  });
});

describe("premieres and finales", () => {
  const eps = [
    { id: 1, season: 1, number: 1 },
    { id: 2, season: 1, number: 2 },
    { id: 3, season: 1, number: 3 },
    { id: 4, season: 2, number: 1 },
    { id: 5, season: 2, number: 2 },
  ];
  test("the first episode of the series is a series premiere, of a later season a season premiere", () => {
    expect(flagEpisodes(eps[0] as never, eps).premiere).toBe("series");
    expect(flagEpisodes(eps[3] as never, eps).premiere).toBe("season");
    expect(flagEpisodes(eps[1] as never, eps).premiere).toBeNull();
  });
  test("the last known episode of a season is a finale", () => {
    expect(flagEpisodes(eps[2] as never, eps).finale).toBe(true);
    expect(flagEpisodes(eps[4] as never, eps).finale).toBe(true);
    expect(flagEpisodes(eps[1] as never, eps).finale).toBe(false);
  });
  test("a single-episode season is both", () => {
    const one = [{ id: 9, season: 1, number: 1 }];
    expect(flagEpisodes(one[0] as never, one)).toEqual({ premiere: "series", finale: true });
  });
});

describe("the iCal feed", () => {
  const now = Date.UTC(2026, 9, 18, 12);
  const lines = (s: string) => s.split("\r\n");

  test("a valid calendar with CRLF lines, events with exact UTC times and the runtime", () => {
    const ics = buildIcs([entry({ airstamp: Date.UTC(2026, 9, 20, 20) })], { now, shield: false });
    const l = lines(ics);
    expect(l[0]).toBe("BEGIN:VCALENDAR");
    expect(l).toContain("VERSION:2.0");
    expect(l).toContain("BEGIN:VEVENT");
    expect(l).toContain("UID:episode-11@dimfall");
    expect(l).toContain("DTSTAMP:20261018T120000Z");
    expect(l).toContain("DTSTART:20261020T200000Z");
    expect(l).toContain("DTEND:20261020T205000Z");
    expect(l.at(-2)).toBe("END:VCALENDAR");
    expect(l.at(-1)).toBe("");
  });

  test("a date without a time is an all-day event", () => {
    const l = lines(buildIcs([entry({})], { now, shield: false }));
    expect(l).toContain("DTSTART;VALUE=DATE:20261020");
    expect(l).toContain("DTEND;VALUE=DATE:20261021");
  });

  test("the spoiler shield keeps the episode title out; without it the title is in", () => {
    const shielded = buildIcs([entry({})], { now, shield: true });
    expect(shielded).toContain("SUMMARY:The Lantern Keepers · S1E1");
    expect(shielded).not.toContain("Pilot");
    expect(buildIcs([entry({})], { now, shield: false })).toContain(
      "SUMMARY:The Lantern Keepers · S1E1 · Pilot",
    );
  });

  test("a film is its title, and premieres and finales are said in the description", () => {
    const film = buildIcs(
      [entry({ kind: "film", titleKey: "movie:7", title: "Northbound", episodeId: null })],
      { now, shield: true },
    );
    expect(film).toContain("SUMMARY:Northbound");
    expect(film).toContain("UID:film-movie:7@dimfall");
    const p = buildIcs([entry({ premiere: "series", finale: true })], { now, shield: true });
    expect(p).toContain("DESCRIPTION:Series premiere · Season finale");
  });

  test("commas, semicolons, backslashes and new lines are escaped; long lines are folded at 75 bytes", () => {
    const ics = buildIcs([entry({ title: "A, B; C\\D\nE" })], { now, shield: true });
    expect(ics).toContain("SUMMARY:A\\, B\\; C\\\\D\\nE · S1E1");
    const long = buildIcs([entry({ title: "x".repeat(200) })], { now, shield: true });
    for (const line of long.split("\r\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    // Unfolding gives the original line back.
    expect(long.replace(/\r\n /g, "")).toContain(`SUMMARY:${"x".repeat(200)} · S1E1`);
  });

  test("an empty feed is still a valid calendar", () => {
    const l = lines(buildIcs([], { now, shield: true }));
    expect(l[0]).toBe("BEGIN:VCALENDAR");
    expect(l).not.toContain("BEGIN:VEVENT");
  });
});

describe("a series' episodes on one day, together", () => {
  test("a whole season at once is one row, in episode order; films and other series stay apart", () => {
    const day = [
      entry({ episodeId: 3, number: 3 }),
      entry({ titleKey: "movie:9", kind: "film", episodeId: null, title: "Northbound" }),
      entry({ episodeId: 1, number: 1 }),
      entry({ titleKey: "tv:2", episodeId: 21, title: "Harbour Lights" }),
      entry({ episodeId: 2, number: 2 }),
    ];
    const b = bundleBySeries(day);
    expect(b.map((x) => x.key)).toEqual(["tv:1", "movie:9:film", "tv:2"]);
    expect(b[0]?.entries.map((e) => e.number)).toEqual([1, 2, 3]);
  });

  test("the episodes as a range", () => {
    expect(episodeRange([{ season: 2, number: 3 }])).toBe("S2E3");
    expect(
      episodeRange([
        { season: 2, number: 1 },
        { season: 2, number: 8 },
      ]),
    ).toBe("S2E1–E8");
    expect(
      episodeRange([
        { season: 1, number: 10 },
        { season: 2, number: 1 },
      ]),
    ).toBe("S1E10–S2E1");
    expect(episodeRange([])).toBe("");
  });
});
