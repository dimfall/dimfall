import { describe, expect, test } from "vitest";
import {
  libraryLookup,
  libraryTitles,
  lookDue,
  lookSlot,
  onServerLabels,
  removedByFullLook,
} from "./library.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe("when a server is looked at", () => {
  const now = Date.UTC(2026, 10, 1, 12);

  test("never looked: everything", () => {
    expect(lookDue({ serverId: "a", now, fullAt: null, lookedAt: null })).toBe("full");
  });

  test("at most every half hour, also after a failed look", () => {
    expect(lookDue({ serverId: "a", now, fullAt: null, lookedAt: now - 29 * MIN })).toBeNull();
    expect(
      lookDue({ serverId: "a", now, fullAt: now - MIN, lookedAt: now - 30 * MIN }),
    ).not.toBeNull();
  });

  test("everything once a day, at the server's own time; what was added in between", () => {
    let fullAt = now;
    let lookedAt = now;
    const full: number[] = [];
    for (let t = now + 30 * MIN; t <= now + 3 * DAY; t += 30 * MIN) {
      const due = lookDue({ serverId: "a", now: t, fullAt, lookedAt });
      expect(due).not.toBeNull();
      lookedAt = t;
      if (due === "full") {
        full.push(t);
        fullAt = t;
      }
    }
    expect(full).toHaveLength(3);
    expect((full[1] as number) - (full[0] as number)).toBe(DAY);
  });
});

describe("what a full look removes", () => {
  const had = ["1", "2", "3"];
  const seen = (...ids: string[]) => new Set(ids);

  test("what is gone, after a complete look only", () => {
    expect(removedByFullLook(had, seen("1", "3"), { complete: true, now: 0 })).toEqual({
      remove: ["2"],
      error: null,
      empty: null,
    });
    const early = removedByFullLook(had, seen("1"), { complete: false, now: 0 });
    expect(early.remove).toEqual([]);
    expect(early.error).not.toBeNull();
  });

  test("an empty answer where there was something is a failure", () => {
    const r = removedByFullLook(had, seen(), { complete: true, now: 0 });
    expect(r.remove).toEqual([]);
    expect(r.error).not.toBeNull();
  });

  test("or has said so three times over at least a day", () => {
    let empty: { count: number; since: number } | null = null;
    const look = (now: number) => {
      const r = removedByFullLook(had, seen(), { complete: true, now, empty });
      empty = r.empty;
      return r.remove;
    };
    expect(look(0)).toEqual([]);
    expect(look(MIN)).toEqual([]);
    expect(look(2 * MIN)).toEqual([]);
    expect(look(DAY)).toEqual(had);
  });

  test("an empty answer counts as the day's full look", () => {
    const now = lookSlot("a", DAY * 100) + 40 * MIN;
    expect(
      lookDue({ serverId: "a", now, fullAt: null, lookedAt: now - 31 * MIN, emptyAt: now - MIN }),
    ).toBe("added");
  });

  test("unless the server says the person has no library at all", () => {
    expect(removedByFullLook(had, seen(), { complete: true, noLibraries: true, now: 0 })).toEqual({
      remove: had,
      error: null,
      empty: null,
    });
  });

  test("nothing before, nothing now: fine", () => {
    expect(removedByFullLook([], seen(), { complete: true, now: 0 })).toEqual({
      remove: [],
      error: null,
      empty: null,
    });
  });
});

test("the reference is the matcher's, so a title chosen by hand holds for the index too", () => {
  const item = { id: "7", name: "Northbound", year: 2019, providerIds: { Tmdb: "7001" } };
  expect(libraryLookup("s", { ...item, kind: "movie" })).toMatchObject({
    ref: "media:s:item:7",
    kind: "movie",
    tmdb: 7001,
  });
  expect(libraryLookup("s", { ...item, kind: "tv" }).ref).toBe("media:s:series:7");
});

test("several versions are one title, with the earliest date and every server", () => {
  const rows = [
    { titleKey: "movie:1", addedAt: 200, seasons: [], serverId: "a", serverName: "A" },
    { titleKey: "movie:1", addedAt: 100, seasons: [], serverId: "a", serverName: "A" },
    { titleKey: "tv:2", addedAt: null, seasons: [2], serverId: "a", serverName: "A" },
    { titleKey: "tv:2", addedAt: 300, seasons: [1, 2], serverId: "b", serverName: "B" },
  ];
  expect(libraryTitles(rows)).toEqual([
    { titleKey: "movie:1", addedAt: 100, seasons: [], servers: [{ id: "a", name: "A" }] },
    {
      titleKey: "tv:2",
      addedAt: 300,
      seasons: [1, 2],
      servers: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ],
    },
  ]);
});

test("a title on my server says so, unless Seerr or the *arrs say more", () => {
  expect(
    onServerLabels(
      { "tv:1": "partial", "movie:2": "requested", "movie:4": "available" },
      new Set(["tv:1", "movie:2", "movie:3"]),
    ),
  ).toEqual({
    "tv:1": "partial",
    "movie:2": "requested",
    "movie:3": "available",
    "movie:4": "available",
  });
});
