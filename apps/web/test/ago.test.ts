import { describe, expect, test } from "vitest";
import { agoLabel } from "../src/lib.ts";

describe("agoLabel", () => {
  const now = Date.parse("2026-10-25T12:00:00Z");
  const before = (s: number) => new Date(now - s * 1000).toISOString();

  test("recent things say how long ago, older ones their date", () => {
    expect(agoLabel(before(20), now, "en")).toBe("now");
    expect(agoLabel(before(5 * 60), now, "en")).toBe("5 minutes ago");
    expect(agoLabel(before(3 * 3600), now, "en")).toBe("3 hours ago");
    expect(agoLabel(before(86_400), now, "en")).toBe("yesterday");
    expect(agoLabel(before(10 * 86_400), now, "en")).not.toMatch(/ago/);
  });
});
