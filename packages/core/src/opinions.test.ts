import { describe, expect, test } from "vitest";
import {
  allowsField,
  applyOpinionChange,
  changeTime,
  fromHalves,
  isHalfStar,
  type OpinionFields,
  opinionTargetSchema,
  parseTarget,
  REACTIONS,
  targetTitleKey,
  toHalves,
  wins,
} from "./opinions.ts";

describe("targets", () => {
  test("film, series, season and episode parse; anything else is refused", () => {
    expect(parseTarget("movie:603")).toEqual({ kind: "movie", id: 603 });
    expect(parseTarget("tv:1399")).toEqual({ kind: "tv", id: 1399 });
    expect(parseTarget("season:1399:2")).toEqual({ kind: "season", id: 1399, season: 2 });
    expect(parseTarget("season:1399:0")).toEqual({ kind: "season", id: 1399, season: 0 });
    expect(parseTarget("episode:63056")).toEqual({ kind: "episode", id: 63056 });
    for (const bad of [
      "",
      "movie:",
      "movie:0",
      "film:1",
      "season:1",
      "episode:-1",
      "tv:1:2",
      "season:1:01",
      "season:1:000",
    ]) {
      expect(opinionTargetSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  test("the title a target belongs to, when the target itself says so", () => {
    expect(targetTitleKey("movie:603")).toBe("movie:603");
    expect(targetTitleKey("tv:1399")).toBe("tv:1399");
    expect(targetTitleKey("season:1399:2")).toBe("tv:1399");
    // An episode ID alone does not say its series; the catalog does.
    expect(targetTitleKey("episode:63056")).toBeNull();
  });

  test("reactions go to an episode or a film; ratings and reviews go anywhere", () => {
    expect(allowsField("episode:1", "reaction")).toBe(true);
    expect(allowsField("movie:1", "reaction")).toBe(true);
    expect(allowsField("tv:1", "reaction")).toBe(false);
    expect(allowsField("season:1:1", "reaction")).toBe(false);
    for (const t of ["movie:1", "tv:1", "season:1:1", "episode:1"]) {
      expect(allowsField(t, "rating")).toBe(true);
      expect(allowsField(t, "review")).toBe(true);
    }
  });

  test("a character vote goes to an episode only", () => {
    expect(allowsField("episode:1", "character")).toBe(true);
    for (const t of ["movie:1", "tv:1", "season:1:1"]) {
      expect(allowsField(t, "character")).toBe(false);
    }
  });
});

describe("ratings", () => {
  test("half stars from 0.5 to 5", () => {
    for (const ok of [0.5, 1, 2.5, 4.5, 5]) expect(isHalfStar(ok), String(ok)).toBe(true);
    for (const bad of [0, 0.25, 5.5, -1, 3.3, Number.NaN]) {
      expect(isHalfStar(bad), String(bad)).toBe(false);
    }
  });

  test("stored as whole halves, so no rounding drift", () => {
    expect(toHalves(3.5)).toBe(7);
    expect(fromHalves(7)).toBe(3.5);
    expect(fromHalves(toHalves(0.5))).toBe(0.5);
  });
});

test("the eight reactions, in the order of the brief", () => {
  expect(REACTIONS).toEqual([
    "loved",
    "funny",
    "shocked",
    "sad",
    "scary",
    "mind_blown",
    "boring",
    "angry",
  ]);
});

describe("the newest change wins per field", () => {
  test("a later change replaces, an older one arriving late does not", () => {
    expect(wins(null, 100)).toBe(true);
    expect(wins(100, 200)).toBe(true);
    expect(wins(200, 100)).toBe(false);
  });

  test("the same change sent twice (an offline retry) still applies", () => {
    expect(wins(100, 100)).toBe(true);
  });
});

describe("applying a change", () => {
  const empty = null;

  test("only the fields in the change move, each by its own time", () => {
    const first = applyOpinionChange(empty, { at: 100, rating: 4, reaction: "sad" });
    expect(first).toMatchObject({
      ratingHalves: 8,
      ratingAt: 100,
      reaction: "sad",
      reactionAt: 100,
    });
    const stored = { ...blank(), ...first };
    // The rating changed later elsewhere; this older change only gets the review through.
    const later = applyOpinionChange(
      { ...stored, ratingHalves: 2, ratingAt: 300 },
      { at: 200, rating: 5, review: { text: "Good", containsSpoilers: true } },
    );
    expect(later).toEqual({
      reviewText: "Good",
      reviewSpoilers: true,
      reviewVisibility: "private",
      reviewAt: 200,
      reviewCreatedAt: 200,
    });
  });

  test("a character vote: the newest wins, and a cleared vote keeps its time", () => {
    const voted = { ...blank(), ...applyOpinionChange(null, { at: 100, character: 17 }) };
    expect(voted).toMatchObject({ characterId: 17, characterAt: 100 });
    // An older vote from an offline device does not overwrite it.
    expect(applyOpinionChange(voted, { at: 50, character: 99 })).toEqual({});
    expect(applyOpinionChange(voted, { at: 200, character: null })).toEqual({
      characterId: null,
      characterAt: 200,
    });
  });

  test("nothing newer: an empty patch", () => {
    expect(
      applyOpinionChange({ ...blank(), ratingHalves: 2, ratingAt: 300 }, { at: 200, rating: 5 }),
    ).toEqual({});
  });

  test("a review keeps its first date when edited, and starts over after a clear", () => {
    let s = {
      ...blank(),
      ...applyOpinionChange(null, { at: 100, review: { text: "a", containsSpoilers: false } }),
    };
    s = {
      ...s,
      ...applyOpinionChange(s, { at: 200, review: { text: "b", containsSpoilers: false } }),
    };
    expect(s).toMatchObject({ reviewText: "b", reviewCreatedAt: 100, reviewAt: 200 });
    s = { ...s, ...applyOpinionChange(s, { at: 300, review: null }) };
    expect(s).toMatchObject({ reviewText: null, reviewAt: 300 });
    s = {
      ...s,
      ...applyOpinionChange(s, { at: 400, review: { text: "c", containsSpoilers: false } }),
    };
    expect(s).toMatchObject({ reviewText: "c", reviewCreatedAt: 400 });
  });

  test("clearing a review also puts its visibility back to private", () => {
    const shared = {
      ...blank(),
      reviewText: "x",
      reviewVisibility: "link" as const,
      reviewAt: 100,
    };
    expect(applyOpinionChange(shared, { at: 200, review: null })).toMatchObject({
      reviewText: null,
      reviewVisibility: "private",
    });
  });
});

describe("the time of a change, corrected for the device clock", () => {
  test("the device's offset is taken out, so a fast clock cannot win for hours", () => {
    // Made at device time 10:00, sent at device time 10:05, arriving at server time 08:05.
    const h = 3_600_000;
    expect(
      changeTime({ at: 10 * h, sentAt: 10 * h + 5 * 60_000, serverNow: 8 * h + 5 * 60_000 }),
    ).toBe(8 * h);
  });

  test("without a send time, it is never later than the server's now", () => {
    expect(changeTime({ at: 500, serverNow: 400 })).toBe(400);
    expect(changeTime({ at: 300, serverNow: 400 })).toBe(300);
  });
});

function blank(): OpinionFields {
  return {
    ratingHalves: null,
    ratingAt: null,
    reaction: null,
    reactionAt: null,
    reviewText: null,
    reviewSpoilers: false,
    reviewVisibility: "private",
    reviewAt: null,
    reviewCreatedAt: null,
    characterId: null,
    characterAt: null,
  };
}

describe("who may read a review", () => {
  test("a new review is private unless chosen; an edit keeps the audience unless changed", () => {
    const fresh = applyOpinionChange(null, {
      at: 1,
      review: { text: "Good", containsSpoilers: false },
    });
    expect(fresh.reviewVisibility).toBe("private");
    const shared = applyOpinionChange(null, {
      at: 1,
      review: { text: "Good", containsSpoilers: false, visibility: "friends" },
    });
    expect(shared.reviewVisibility).toBe("friends");
    const current = {
      ratingHalves: null,
      ratingAt: null,
      reaction: null,
      reactionAt: null,
      reviewText: "Good",
      reviewSpoilers: false,
      reviewVisibility: "friends" as const,
      reviewAt: 1,
      reviewCreatedAt: 1,
      characterId: null,
      characterAt: null,
    };
    expect(
      applyOpinionChange(current, { at: 2, review: { text: "Better", containsSpoilers: false } })
        .reviewVisibility,
    ).toBeUndefined();
  });
});
