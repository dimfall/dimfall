import { describe, expect, test } from "vitest";
import { parseTitleKey, showState, titleKey, titleKeySchema } from "./catalog.ts";

describe("title keys", () => {
  test("round trip and validation", () => {
    expect(titleKey("tv", 1399)).toBe("tv:1399");
    expect(parseTitleKey("movie:603")).toEqual({ kind: "movie", tmdbId: 603 });
    expect(titleKeySchema.safeParse("tv:1399").success).toBe(true);
    for (const bad of ["tv:0", "tv:abc", "person:1", "tv:12345678901", "tv:-1"]) {
      expect(titleKeySchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("showState", () => {
  const today = "2026-10-16";
  test("series", () => {
    expect(showState("tv", "Returning Series", "2020-01-01", today)).toBe("returning");
    expect(showState("tv", "In Production", "2020-01-01", today)).toBe("returning");
    expect(showState("tv", "Ended", "2010-01-01", today)).toBe("ended");
    expect(showState("tv", "Canceled", "2010-01-01", today)).toBe("cancelled");
    expect(showState("tv", "Planned", null, today)).toBe("upcoming");
    expect(showState("tv", "Returning Series", "2027-01-01", today)).toBe("upcoming");
  });
  test("films", () => {
    expect(showState("movie", "Released", "1999-03-31", today)).toBe("released");
    expect(showState("movie", "Post Production", "2027-05-01", today)).toBe("upcoming");
    expect(showState("movie", "Rumored", null, today)).toBe("upcoming");
  });
});
