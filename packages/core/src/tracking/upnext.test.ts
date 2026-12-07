import { describe, expect, test } from "vitest";
import { isPremiere, newEpisodes, seasonLeft, startWatching } from "./upnext.ts";

const ep = (id: number, season: number, number: number, airDate: string | null) => ({
  id,
  season,
  number,
  airDate,
});

describe("new episodes since my last visit", () => {
  const eps = [
    ep(1, 1, 1, "2026-10-01"),
    ep(2, 1, 2, "2026-10-10"),
    ep(3, 1, 3, "2026-10-17"),
    ep(4, 1, 4, "2026-10-25"),
    ep(5, 0, 1, "2026-10-16"),
  ];
  const base = {
    since: "2026-10-09",
    today: "2026-10-18",
    watched: new Set<number>(),
    dismissed: new Set<number>(),
  };

  test("aired after the last visit and not after today, oldest first", () => {
    expect(newEpisodes(eps, base).map((e) => e.id)).toEqual([2, 3]);
  });

  test("an episode aired on the day of the last visit was already seen then", () => {
    expect(newEpisodes(eps, { ...base, since: "2026-10-10" }).map((e) => e.id)).toEqual([3]);
  });

  test("watched and dismissed ones are left out", () => {
    const r = newEpisodes(eps, { ...base, watched: new Set([2]), dismissed: new Set([3]) });
    expect(r).toEqual([]);
  });

  test("specials only when switched on for the series", () => {
    expect(newEpisodes(eps, { ...base, includeSpecials: true }).map((e) => e.id)).toEqual([
      2, 5, 3,
    ]);
  });

  test("episodes without an air date never count", () => {
    expect(newEpisodes([ep(9, 1, 9, null)], base)).toEqual([]);
  });
});

describe("start watching", () => {
  const row = (
    titleKey: string,
    premiereDate: string | null,
    addedAt: number,
    status = "want",
  ) => ({
    titleKey,
    status,
    next: { id: 1 },
    premiereDate,
    addedAt,
  });

  test("only wanted series that have an episode to start with", () => {
    const list = [
      row("tv:1", "2020-01-01", 1),
      row("tv:2", "2020-01-01", 2, "watching"),
      { ...row("tv:3", "2020-01-01", 3), next: null },
    ];
    expect(startWatching(list, "2026-10-18").map((x) => x.titleKey)).toEqual(["tv:1"]);
  });

  test("series that just premiered come first, newest premiere first, then the rest by when I added them", () => {
    const list = [
      row("tv:old-late", "2015-05-05", 300),
      row("tv:fresh-a", "2026-10-01", 100),
      row("tv:old-early", "2015-05-05", 200),
      row("tv:fresh-b", "2026-10-15", 50),
    ];
    const r = startWatching(list, "2026-10-18");
    expect(r.map((x) => x.titleKey)).toEqual([
      "tv:fresh-b",
      "tv:fresh-a",
      "tv:old-late",
      "tv:old-early",
    ]);
    expect(r.map((x) => x.premiered)).toEqual([true, true, false, false]);
  });
});

describe("just premiered", () => {
  test("the first episode aired in the last 30 days, not in the future", () => {
    expect(isPremiere("2026-10-18", "2026-10-18")).toBe(true);
    expect(isPremiere("2026-09-18", "2026-10-18")).toBe(true);
    expect(isPremiere("2026-09-17", "2026-10-18")).toBe(false);
    expect(isPremiere("2026-10-19", "2026-10-18")).toBe(false);
    expect(isPremiere(null, "2026-10-18")).toBe(false);
  });
});

describe("what is left in the season", () => {
  const eps = [
    ep(1, 1, 1, "2026-10-01"),
    ep(2, 1, 2, "2026-10-08"),
    ep(3, 1, 3, "2026-10-25"),
    ep(4, 2, 1, "2026-11-01"),
  ];
  test("aired and unwatched episodes of the season, counting the next one", () => {
    expect(seasonLeft(eps, 1, new Set(), "2026-10-18")).toBe(2);
    expect(seasonLeft(eps, 1, new Set([1]), "2026-10-18")).toBe(1);
    expect(seasonLeft(eps, 1, new Set([1, 2]), "2026-10-18")).toBe(0);
  });
});
