import { describe, expect, it } from "vitest";
import { jellystatRows } from "./jellystat.ts";
import { parseStamp } from "./playback.ts";

const known = new Map([["abc123", "ABC-123"]]);
const row = (end: string, seconds = 1500, itemId = "abc-123") => ({ itemId, end, seconds });

describe("jellystatRows", () => {
  it("stamps a session with its start, an instant that needs no clock", () => {
    const [r] = jellystatRows([row("2026-01-19T21:30:00.000+01:00")], known);
    expect(r?.itemId).toBe("ABC-123");
    expect(parseStamp(r?.stamp ?? "", "America/New_York")).toBe(Date.parse("2026-01-19T20:05:00Z"));
  });

  it("leaves out items the person has not played, and rows that are not sessions", () => {
    const rows = jellystatRows(
      [row("2026-01-19T21:30:00Z", 1500, "other"), row("nonsense"), row("2026-01-19T21:30:00Z", 0)],
      known,
    );
    expect(rows).toEqual([]);
  });

  it("keeps one of a session both logs have (same item, ends within ten minutes)", () => {
    const end = Date.parse("2026-09-07T20:00:00Z");
    const rows = jellystatRows([row("2026-09-07T20:08:00Z"), row("2026-09-08T20:00:00Z")], known, [
      { itemId: "ABC-123", end },
    ]);
    expect(rows.map((r) => r.stamp)).toEqual([
      new Date(Date.parse("2026-09-08T20:00:00Z") - 1_500_000).toISOString(),
    ]);
  });

  it("does not match a session of another item, or eleven minutes away", () => {
    const end = Date.parse("2026-09-07T20:00:00Z");
    expect(
      jellystatRows([row("2026-09-07T20:11:00Z")], known, [{ itemId: "ABC-123", end }]),
    ).toHaveLength(1);
    expect(
      jellystatRows([row("2026-09-07T20:01:00Z")], known, [{ itemId: "OTHER", end }]),
    ).toHaveLength(1);
  });

  it("counts a row read twice once", () => {
    expect(
      jellystatRows([row("2026-01-19T21:30:00Z"), row("2026-01-19T21:30:00Z")], known),
    ).toHaveLength(1);
  });
});
