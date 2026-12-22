import { describe, expect, test } from "vitest";
import {
  type PlaybackRow,
  parseStamp,
  playsOf,
  pluginId,
  SESSION_GAP_MS,
  serverClock,
  UNKNOWN_RUNTIME_MIN_SECONDS,
  watchedSeconds,
} from "./playback.ts";

const H = 3_600_000;
const NOW = Date.UTC(2026, 10, 14, 12);
const FILM = 2 * H; // two hours
const row = (stamp: string, seconds: number, itemId = "f1"): PlaybackRow => ({
  itemId,
  stamp,
  seconds,
});
const runtimes = (m: Record<string, number | null>) => (id: string) => m[id] ?? null;
const plays = (
  rows: PlaybackRow[],
  m: Record<string, number | null> = { f1: FILM },
  zone: string | null = null,
) => playsOf(rows, runtimes(m), { timeZone: zone, now: NOW });

describe("the stamp of a playback row", () => {
  test("is the server's local time, read in the given zone", () => {
    expect(parseStamp("2026-09-01 20:00:00", null)).toBe(Date.UTC(2026, 8, 1, 20));
    // Summer and winter time in Brussels: two hours and one hour ahead of UTC.
    expect(parseStamp("2026-09-01 20:00:00", "Europe/Brussels")).toBe(Date.UTC(2026, 8, 1, 18));
    expect(parseStamp("2026-01-15 20:00:00", "Europe/Brussels")).toBe(Date.UTC(2026, 0, 15, 19));
  });

  test("keeps fractions, and an explicit offset wins over the zone", () => {
    expect(parseStamp("2026-09-01 20:00:00.1234567", null)).toBe(
      Date.UTC(2026, 8, 1, 20, 0, 0, 123),
    );
    expect(parseStamp("2026-09-01T20:00:00Z", "Europe/Brussels")).toBe(Date.UTC(2026, 8, 1, 20));
    expect(parseStamp("2026-09-01 20:00:00+02:00", null)).toBe(Date.UTC(2026, 8, 1, 18));
  });

  test("nothing else is a date, and an unknown zone counts as UTC", () => {
    expect(parseStamp("", null)).toBeNull();
    expect(parseStamp("yesterday", null)).toBeNull();
    expect(parseStamp("2026-13-45 99:00:00", null)).toBeNull();
    expect(parseStamp("2026-09-01 20:00:00", "Mars/Olympus")).toBe(Date.UTC(2026, 8, 1, 20));
  });
});

describe("what counts as watched", () => {
  test("four fifths of the runtime: skipped intros and credits are not played time", () => {
    expect(watchedSeconds(FILM)).toBe(5760);
  });

  test("a runtime unknown to the server needs twenty minutes; nothing needs less than a minute", () => {
    expect(watchedSeconds(null)).toBe(UNKNOWN_RUNTIME_MIN_SECONDS);
    expect(watchedSeconds(30_000)).toBe(60);
  });
});

describe("the viewings in a playback log", () => {
  test("one session of four fifths counts; less does not", () => {
    expect(plays([row("2026-09-01 20:00:00", 5760)]).get("f1")).toEqual([Date.UTC(2026, 8, 1, 20)]);
    expect(plays([row("2026-09-01 20:00:00", 5759)]).get("f1")).toBeUndefined();
  });

  test("short sessions of one sitting add up to one viewing, dated by the first", () => {
    const got = plays([
      row("2026-09-01 20:00:00", 3000),
      row("2026-09-01 21:30:00", 3600), // resumed after a break
      row("2026-09-01 22:40:00", 100),
    ]);
    // 3000 + 3600 = 6600 ≥ 5760: complete after two sessions; the third starts a new run.
    expect(got.get("f1")).toEqual([Date.UTC(2026, 8, 1, 20)]);
  });

  test("a finished viewing does not absorb the next one: a rewatch the same evening counts again", () => {
    const got = plays([row("2026-09-01 18:00:00", 7000), row("2026-09-01 21:00:00", 7000)]);
    expect(got.get("f1")).toEqual([Date.UTC(2026, 8, 1, 21), Date.UTC(2026, 8, 1, 18)]);
  });

  test("sessions further apart than the gap are not one viewing", () => {
    expect(SESSION_GAP_MS).toBe(6 * H);
    const split = plays([row("2026-09-01 18:00:00", 3500), row("2026-09-02 18:00:00", 3500)]);
    expect(split.get("f1")).toBeUndefined();
    // Across midnight is still one sitting.
    const night = plays([row("2026-09-01 23:00:00", 3500), row("2026-09-02 01:30:00", 3500)]);
    expect(night.get("f1")).toEqual([Date.UTC(2026, 8, 1, 23)]);
  });

  test("an unfinished run is dropped; the finished one before it stays", () => {
    const got = plays([row("2026-09-01 20:00:00", 7000), row("2026-09-10 20:00:00", 900)]);
    expect(got.get("f1")).toEqual([Date.UTC(2026, 8, 1, 20)]);
  });

  test("each item on its own, newest first, whatever order the rows come in", () => {
    const got = plays(
      [
        row("2026-09-05 20:00:00", 1300, "e1"),
        row("2026-09-03 20:00:00", 7000, "f1"),
        row("2026-09-01 20:00:00", 1300, "e1"),
        row("2026-09-04 20:00:00", 300, "e1"),
        row("2026-09-02 20:00:00", 7000, "f1"),
      ],
      { f1: FILM, e1: 22 * 60_000 },
    );
    expect(got.get("e1")).toEqual([Date.UTC(2026, 8, 5, 20), Date.UTC(2026, 8, 1, 20)]);
    expect(got.get("f1")).toEqual([Date.UTC(2026, 8, 3, 20), Date.UTC(2026, 8, 2, 20)]);
  });

  test("an unknown runtime falls back to twenty minutes", () => {
    const got = plays(
      [row("2026-09-01 20:00:00", 1200, "x"), row("2026-09-02 20:00:00", 1199, "x")],
      { x: null },
    );
    expect(got.get("x")).toEqual([Date.UTC(2026, 8, 1, 20)]);
  });

  test("rows without a readable date or a duration are ignored, and no viewing is in the future", () => {
    const got = plays([
      row("garbage", 7000),
      row("2026-09-01 20:00:00", Number.NaN),
      row("2026-09-01 21:00:00", -5),
      row("2027-01-01 20:00:00", 7000),
    ]);
    expect(got.get("f1")).toEqual([NOW]);
  });

  test("the zone moves the viewings, never their number", () => {
    const rows = [row("2026-09-01 20:00:00", 7000)];
    expect(plays(rows, { f1: FILM }, "Europe/Brussels").get("f1")).toEqual([
      Date.UTC(2026, 8, 1, 18),
    ]);
  });
});

describe("IDs for the plugin's query", () => {
  test("are written the way the plugin stores them", () => {
    expect(pluginId("0F8B2C1A-93D4-4E0B-8B7A-1C2D3E4F5A6B")).toBe(
      "0f8b2c1a93d44e0b8b7a1c2d3e4f5a6b",
    );
    expect(pluginId("0f8b2c1a93d44e0b8b7a1c2d3e4f5a6b")).toBe("0f8b2c1a93d44e0b8b7a1c2d3e4f5a6b");
  });

  test("and nothing that could be more than an ID gets into a query", () => {
    for (const bad of ["", "x' OR '1'='1", "a;b", "u 1", "a".repeat(65), "é"]) {
      expect(pluginId(bad)).toBeNull();
    }
  });
});

describe("the clock of the Jellyfin server", () => {
  // robin watched a two hour film from 20:00 to just before 22:00 UTC; Jellyfin saved the played
  // date (UTC) when it stopped, a minute or so after the session's seconds ran out.
  const stoppedUtc = Date.UTC(2026, 8, 1, 21, 58);
  const last = (m: Record<string, number>) => (id: string) => m[id];

  test("a server that runs in UTC is found out, whatever zone the person has", () => {
    const rows = [row("2026-09-01 20:00:00", 7000)];
    const clock = serverClock(rows, last({ f1: stoppedUtc }), "Europe/Brussels");
    expect(clock).toEqual({ timeZone: null, offsetMinutes: 0 });
    expect(parseStamp(rows[0]?.stamp ?? "", clock.timeZone, clock.offsetMinutes)).toBe(
      Date.UTC(2026, 8, 1, 20),
    );
  });

  test("a server in the person's zone keeps the zone, so winter and summer time both come out right", () => {
    // 22:00 local in Brussels in September is 20:00 UTC.
    const rows = [row("2026-09-01 22:00:00", 7000)];
    expect(serverClock(rows, last({ f1: stoppedUtc }), "Europe/Brussels")).toEqual({
      timeZone: "Europe/Brussels",
      offsetMinutes: null,
    });
  });

  test("a server in another zone than the guess gets its own fixed offset, in quarter hours", () => {
    // India: UTC+05:30, local 01:30 the next day.
    const rows = [row("2026-09-02 01:30:00", 7000)];
    expect(serverClock(rows, last({ f1: stoppedUtc }), "Europe/Brussels")).toEqual({
      timeZone: null,
      offsetMinutes: 330,
    });
    expect(serverClock(rows, last({ f1: stoppedUtc }), null)).toEqual({
      timeZone: null,
      offsetMinutes: 330,
    });
  });

  test("a history across the autumn clock change is read by zone, not by one offset", () => {
    // The server's clock is Brussels; its log stamps are local, its played dates UTC. Before 25
    // October the offset is +2, after it +1: a fixed offset would be an hour off for one side.
    const items = [
      ["a", Date.UTC(2026, 8, 20, 21, 58), "2026-09-20 22:00:00"],
      ["b", Date.UTC(2026, 9, 10, 21, 58), "2026-10-10 22:00:00"],
      ["c", Date.UTC(2026, 9, 24, 21, 58), "2026-10-24 22:00:00"],
      ["d", Date.UTC(2026, 10, 2, 22, 58), "2026-11-02 22:00:00"],
      ["e", Date.UTC(2026, 10, 9, 22, 58), "2026-11-09 22:00:00"],
      ["f", Date.UTC(2026, 11, 1, 22, 58), "2026-12-01 22:00:00"],
    ] as const;
    const rows = items.map(([id, , stamp]) => row(stamp, 7000, id));
    const stopped = Object.fromEntries(items.map(([id, at]) => [id, at]));
    // The person's zone is not Brussels either: the common zones are tried.
    for (const guess of [null, "America/New_York"]) {
      const clock = serverClock(rows, last(stopped), guess);
      expect(clock).toEqual({ timeZone: "Europe/Brussels", offsetMinutes: null });
      // Either side of the change comes out right: 22:00 local is 20:00 UTC in summer, 21:00 UTC in winter.
      expect(parseStamp("2026-10-10 22:00:00", clock.timeZone, clock.offsetMinutes)).toBe(
        Date.UTC(2026, 9, 10, 20),
      );
      expect(parseStamp("2026-11-09 22:00:00", clock.timeZone, clock.offsetMinutes)).toBe(
        Date.UTC(2026, 10, 9, 21),
      );
    }
    // A zone that is given wins over the common ones when it fits as well.
    expect(serverClock(rows, last(stopped), null, ["Europe/Amsterdam"]).timeZone).toBe(
      "Europe/Amsterdam",
    );
  });

  test("one offset all year stays a fixed offset, also with a little noise from pauses", () => {
    const rows = [
      row("2026-09-01 20:00:00", 7000, "a"),
      row("2026-11-05 20:00:00", 7000, "b"),
      row("2026-11-06 20:00:00", 7000, "c"),
    ];
    const stopped = {
      a: Date.UTC(2026, 8, 1, 21, 58),
      b: Date.UTC(2026, 10, 5, 21, 58),
      c: Date.UTC(2026, 10, 6, 21, 41),
    };
    expect(serverClock(rows, last(stopped), "Europe/Brussels")).toEqual({
      timeZone: null,
      offsetMinutes: 0,
    });
  });

  test("the median of the items wins over one that does not fit, and only the newest session of an item counts", () => {
    const at = (day: number) => Date.UTC(2026, 8, day, 21, 58);
    const rows = [
      row("2026-09-01 20:00:00", 7000, "a"),
      row("2026-09-02 20:00:00", 7000, "b"),
      row("2026-09-03 20:00:00", 7000, "c"),
      // The server's last played date of d is from a play the log did not see: no fit.
      row("2026-09-04 08:00:00", 7000, "d"),
      // An older session of e must not be paired with its last played date.
      row("2026-09-04 20:00:00", 7000, "e"),
      row("2026-09-01 05:00:00", 7000, "e"),
    ];
    const clock = serverClock(
      rows,
      last({ a: at(1), b: at(2), c: at(3), d: at(4) + 20 * H, e: at(4) }),
      null,
    );
    expect(clock).toEqual({ timeZone: null, offsetMinutes: 0 });
  });

  // Up to 10.11 the played date is the start of playback, so the session's length is no part of it.
  test("played dates that are the start of playback give the same clock", () => {
    // Episodes of about 45 minutes: read as a stop, they would put the clock 45 minutes off.
    const lengths = [2701, 2650, 2745, 2690, 2700];
    const rows = lengths.map((s, i) => row(`2026-09-0${i + 1} 22:00:01`, s, `i${i}`));
    const starts = Object.fromEntries(
      lengths.map((_, i) => [`i${i}`, Date.UTC(2026, 8, i + 1, 20)]),
    );
    expect(serverClock(rows, last(starts), "Europe/Brussels")).toEqual({
      timeZone: "Europe/Brussels",
      offsetMinutes: null,
    });
    const utc = rows.map((r) => ({ ...r, stamp: r.stamp.replace(" 22:", " 20:") }));
    expect(serverClock(utc, last(starts), "Europe/Brussels")).toEqual({
      timeZone: null,
      offsetMinutes: 0,
    });
  });

  test("a server upgraded to 12 has both kinds of dates, and one clock", () => {
    const rows = [
      row("2026-09-01 20:00:00", 6000, "a"),
      row("2026-09-02 20:00:00", 2700, "b"),
      row("2026-09-03 20:00:00", 7300, "c"),
      row("2026-11-04 20:00:00", 6100, "d"),
      row("2026-11-05 20:00:00", 2650, "e"),
    ];
    const dates = {
      a: Date.UTC(2026, 8, 1, 20),
      b: Date.UTC(2026, 8, 2, 20),
      c: Date.UTC(2026, 8, 3, 20),
      d: Date.UTC(2026, 10, 4, 20) + 6100_000,
      e: Date.UTC(2026, 10, 5, 20) + 2650_000,
    };
    expect(serverClock(rows, last(dates), "Europe/Brussels")).toEqual({
      timeZone: null,
      offsetMinutes: 0,
    });
  });

  test("nothing to pair, or stamps that carry their own offset, leave the guess", () => {
    const guess = { timeZone: "Europe/Brussels", offsetMinutes: null };
    expect(serverClock([], last({}), "Europe/Brussels")).toEqual(guess);
    expect(serverClock([row("2026-09-01 20:00:00", 7000)], last({}), "Europe/Brussels")).toEqual(
      guess,
    );
    expect(
      serverClock([row("2026-09-01T20:00:00Z", 7000)], last({ f1: stoppedUtc }), "Europe/Brussels"),
    ).toEqual(guess);
    expect(serverClock([], last({}), null)).toEqual({ timeZone: null, offsetMinutes: null });
  });

  test("a fixed offset reads the stamps, and wins over the zone", () => {
    expect(parseStamp("2026-09-01 20:00:00", "Europe/Brussels", 0)).toBe(Date.UTC(2026, 8, 1, 20));
    expect(parseStamp("2026-09-01 20:00:00", null, 330)).toBe(Date.UTC(2026, 8, 1, 14, 30));
    const got = playsOf([row("2026-09-01 20:00:00", 7000)], runtimes({ f1: FILM }), {
      timeZone: "Europe/Brussels",
      offsetMinutes: 0,
      now: NOW,
    });
    expect(got.get("f1")).toEqual([Date.UTC(2026, 8, 1, 20)]);
  });
});
