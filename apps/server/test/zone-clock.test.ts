import { describe, expect, test } from "vitest";
import { isoDateIn, viewingClock, zoneClock } from "../src/tracking/tracking.ts";

/** The slow, certain answer: a formatter per moment. */
function direct(ms: number, timeZone: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(ms);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    p.find((x) => x.type === "weekday")?.value ?? "",
  );
  return {
    day: isoDateIn(ms, timeZone),
    weekday,
    hour: Number(p.find((x) => x.type === "hour")?.value) % 24,
  };
}

describe("a time zone's clock for many moments", () => {
  test("matches a formatter per moment, also on the days the clocks change", () => {
    const zones = [
      "Europe/Brussels",
      "America/New_York",
      "Asia/Kolkata",
      // Half an hour of daylight saving, changed at a half hour in UTC.
      "Australia/Lord_Howe",
      "Pacific/Chatham",
      "UTC",
    ];
    const days = [
      Date.UTC(2026, 2, 29), // Europe springs forward
      Date.UTC(2026, 9, 25), // Europe falls back
      Date.UTC(2026, 2, 8), // the US springs forward
      Date.UTC(2026, 3, 5), // Lord Howe and Chatham fall back
      Date.UTC(2026, 9, 4), // Lord Howe springs forward
      Date.UTC(2026, 6, 15),
    ];
    for (const zone of zones) {
      const clock = zoneClock(zone);
      for (const day of days) {
        // Every quarter of an hour over three days around the change.
        for (let ms = day - 86_400_000; ms < day + 2 * 86_400_000; ms += 15 * 60_000) {
          expect(clock(ms), `${zone} ${new Date(ms).toISOString()}`).toEqual(direct(ms, zone));
        }
      }
    }
  });

  test("an unknown zone counts as UTC", () => {
    const ms = Date.UTC(2026, 10, 27, 23, 30);
    expect(zoneClock("Not/AZone")(ms)).toEqual({ day: "2026-11-27", weekday: 5, hour: 23 });
    expect(zoneClock(null)(ms)).toEqual({ day: "2026-11-27", weekday: 5, hour: 23 });
  });
});

describe("the clock for viewings", () => {
  const noon = Date.parse("2026-12-31T12:00:00Z");
  test("a viewing known by its day is that day everywhere, without an hour", () => {
    const clock = viewingClock("Pacific/Auckland");
    expect(clock(noon, "day")).toEqual({ day: "2026-12-31", weekday: 4, hour: null });
    expect(viewingClock("America/Los_Angeles")(noon, "day").day).toBe("2026-12-31");
  });
  test("an exact time falls on the day and hour of the zone", () => {
    expect(viewingClock("Pacific/Auckland")(noon, "exact")).toMatchObject({
      day: "2027-01-01",
      hour: 1,
    });
  });
});
