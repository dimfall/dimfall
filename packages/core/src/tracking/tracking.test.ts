import { describe, expect, test } from "vitest";
import {
  type CatalogEpisode,
  catchUp,
  type EventLike,
  expandMark,
  filmStatus,
  progress,
  seriesStatus,
  upNext,
  viewings,
} from "./tracking.ts";

const H = 3_600_000;
const DAY = 24 * H;
const T0 = Date.UTC(2026, 0, 10, 20); // 10 Jan 2026, 20:00 UTC
const TODAY = "2026-10-16";

let n = 0;
function ev(p: Partial<EventLike> & { itemId: string }): EventLike {
  return {
    id: `e${++n}`,
    watchedAt: T0,
    precision: "exact",
    deletedAt: null,
    ...p,
  };
}

/** A series: specials (S0), season 1 (3 aired), season 2 (2 aired, 1 future). */
const EPISODES: CatalogEpisode[] = [
  { id: 1, season: 0, number: 1, airDate: "2021-12-24" },
  { id: 11, season: 1, number: 1, airDate: "2021-01-01" },
  { id: 12, season: 1, number: 2, airDate: "2021-01-08" },
  { id: 13, season: 1, number: 3, airDate: "2021-01-15" },
  { id: 21, season: 2, number: 1, airDate: "2022-01-01" },
  { id: 22, season: 2, number: 2, airDate: "2022-01-08" },
  { id: 23, season: 2, number: 3, airDate: "2027-01-01" },
];
const ep = (id: number) => `episode:${id}`;

describe("viewings: dedup and rewatch numbers (ADR 0004, ADR 0017)", () => {
  test("deleted events do not count", () => {
    const v = viewings([ev({ itemId: ep(11), deletedAt: T0 + H })]);
    expect(v.get(ep(11))).toBeUndefined();
  });

  test("two marks of the same item within 6 hours are one viewing", () => {
    const v = viewings([ev({ itemId: ep(11) }), ev({ itemId: ep(11), watchedAt: T0 + 5 * H })]);
    expect(v.get(ep(11))).toHaveLength(1);
  });

  test("marks further apart are rewatches, numbered in time order", () => {
    const v = viewings([
      ev({ itemId: ep(11), id: "late", watchedAt: T0 + 30 * DAY }),
      ev({ itemId: ep(11), id: "early", watchedAt: T0 }),
    ]);
    expect(v.get(ep(11))?.map((x) => [x.eventIds[0], x.rewatchNo])).toEqual([
      ["early", 1],
      ["late", 2],
    ]);
  });

  test("a fold is measured from its first event, so a chain of marks does not merge forever", () => {
    const v = viewings([0, 5, 10].map((h) => ev({ itemId: ep(11), watchedAt: T0 + h * H })));
    expect(v.get(ep(11))).toHaveLength(2);
  });

  test("all 'I don't remember' marks of one item are one viewing, counted before dated ones", () => {
    const v = viewings([
      ev({ itemId: ep(11), watchedAt: T0 + DAY }),
      ev({ itemId: ep(11), watchedAt: null, precision: "unknown" }),
      ev({ itemId: ep(11), watchedAt: null, precision: "unknown" }),
    ]);
    expect(v.get(ep(11))?.map((x) => [x.precision, x.rewatchNo])).toEqual([
      ["unknown", 1],
      ["exact", 2],
    ]);
  });

  test("a fold shows the exact time when one of its events has it", () => {
    const v = viewings([
      ev({ itemId: ep(11), watchedAt: T0, precision: "day" }),
      ev({ itemId: ep(11), watchedAt: T0 + 3 * H, precision: "exact" }),
    ]);
    expect(v.get(ep(11))).toMatchObject([{ watchedAt: T0 + 3 * H, precision: "exact" }]);
  });

  test("the outcome does not depend on the order events arrive in", () => {
    const list = [
      ev({ itemId: ep(11), watchedAt: T0 + 40 * DAY }),
      ev({ itemId: ep(11), watchedAt: T0 }),
      ev({ itemId: ep(11), watchedAt: T0 + 2 * H }),
    ];
    const a = viewings(list).get(ep(11));
    const b = viewings([...list].reverse()).get(ep(11));
    expect(b).toEqual(a);
  });
});

describe("progress", () => {
  const watched = (ids: number[]) => new Set(ids);

  test("counts aired, non-special episodes; the next one follows the furthest watched", () => {
    const p = progress(EPISODES, watched([11, 12]), { today: TODAY });
    expect(p).toMatchObject({ aired: 5, watched: 2, total: 6 });
    expect(p.next?.id).toBe(13);
    expect(p.nextAiring).toBeNull();
  });

  test("a gap earlier on does not pull Up Next back", () => {
    const p = progress(EPISODES, watched([11, 21]), { today: TODAY });
    expect(p.next?.id).toBe(22);
    expect(p.watched).toBe(2);
  });

  test("nothing watched: the first episode is next", () => {
    expect(progress(EPISODES, watched([]), { today: TODAY }).next?.id).toBe(11);
  });

  test("all aired watched: no next, but the next airing is known", () => {
    const p = progress(EPISODES, watched([11, 12, 13, 21, 22]), { today: TODAY });
    expect(p.next).toBeNull();
    expect(p.nextAiring?.id).toBe(23);
    expect(p.watched).toBe(p.aired);
  });

  test("specials count only when switched on", () => {
    const off = progress(EPISODES, watched([1]), { today: TODAY });
    expect(off.watched).toBe(0);
    const on = progress(EPISODES, watched([1]), { today: TODAY, includeSpecials: true });
    expect(on).toMatchObject({ aired: 6, watched: 1 });
  });

  test("episodes without an air date are not aired yet", () => {
    const eps = [...EPISODES, { id: 24, season: 2, number: 4, airDate: null }];
    expect(progress(eps, watched([]), { today: TODAY }).aired).toBe(5);
  });

  test("a watched episode that has not aired yet (a premiere) still counts as watched", () => {
    const p = progress(EPISODES, watched([23]), { today: TODAY });
    expect(p.watched).toBe(1);
    // ...and is counted against: all aired plus that one, never "6 of 5".
    const all = progress(EPISODES, watched([11, 12, 13, 21, 22, 23]), { today: TODAY });
    expect(all).toMatchObject({ aired: 5, watched: 6, reached: 6 });
  });
});

describe("series status", () => {
  const base = {
    showState: "returning" as const,
    today: TODAY,
    now: T0 + 10 * DAY,
    stoppedAfterMonths: 6,
  };
  const prog = (ids: number[]) => progress(EPISODES, new Set(ids), { today: TODAY });

  test("no viewings and nothing set: not tracked", () => {
    expect(
      seriesStatus({
        ...base,
        progress: prog([]),
        lastViewingAt: null,
        lastMarkedAt: null,
        manual: null,
      }),
    ).toBeNull();
  });

  test("want to watch is a manual status", () => {
    const manual = { status: "want" as const, at: T0 };
    expect(
      seriesStatus({
        ...base,
        progress: prog([]),
        lastViewingAt: null,
        lastMarkedAt: null,
        manual,
      }),
    ).toBe("want");
  });

  test("watching, up to date and completed follow progress and the show's state", () => {
    expect(
      seriesStatus({
        ...base,
        progress: prog([11]),
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: null,
      }),
    ).toBe("watching");
    const all = prog([11, 12, 13, 21, 22]);
    expect(
      seriesStatus({ ...base, progress: all, lastViewingAt: T0, lastMarkedAt: T0, manual: null }),
    ).toBe("up_to_date");
    expect(
      seriesStatus({
        ...base,
        showState: "ended",
        progress: all,
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: null,
      }),
    ).toBe("completed");
    expect(
      seriesStatus({
        ...base,
        showState: "cancelled",
        progress: all,
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: null,
      }),
    ).toBe("completed");
  });

  test("want to watch ends with the first viewing, even one marked in the same moment", () => {
    const want = { status: "want" as const, at: T0 };
    expect(
      seriesStatus({
        ...base,
        progress: prog([11]),
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: want,
      }),
    ).toBe("watching");
    expect(
      seriesStatus({
        ...base,
        progress: prog([11]),
        lastViewingAt: null,
        lastMarkedAt: T0,
        manual: want,
      }),
    ).toBe("watching");
  });

  test("a manual status set in the same moment as a viewing does not hide that viewing", () => {
    const paused = { status: "paused" as const, at: T0 };
    expect(
      seriesStatus({
        ...base,
        progress: prog([11]),
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: paused,
      }),
    ).toBe("watching");
  });

  test("a new season after a long break is not 'stopped': idle time counts from its air date", () => {
    const eps = [
      { id: 11, season: 1, number: 1, airDate: "2025-01-01" },
      { id: 21, season: 2, number: 1, airDate: "2026-10-10" },
    ];
    const p = progress(eps, new Set([11]), { today: TODAY });
    const last = Date.UTC(2025, 0, 2);
    const now = Date.UTC(2026, 9, 16);
    expect(
      seriesStatus({
        ...base,
        now,
        progress: p,
        lastViewingAt: last,
        lastMarkedAt: last,
        manual: null,
      }),
    ).toBe("watching");
  });

  test("a catch-up dated in the past still ends a status set before it was entered", () => {
    const paused = { status: "paused" as const, at: T0 + DAY };
    // Marked after pausing, dated long before: the mark's creation time decides.
    expect(
      seriesStatus({
        ...base,
        progress: prog([11, 12]),
        lastViewingAt: T0 - 300 * DAY,
        lastMarkedAt: T0 + 2 * DAY,
        manual: paused,
      }),
    ).toBe("watching");
    // Only undated marks: the same.
    expect(
      seriesStatus({
        ...base,
        progress: prog([11]),
        lastViewingAt: null,
        lastMarkedAt: T0 + 2 * DAY,
        manual: paused,
      }),
    ).toBe("watching");
  });

  test("watching becomes stopped after the set number of months without viewing", () => {
    const long = T0 + 200 * DAY;
    expect(
      seriesStatus({
        ...base,
        now: long,
        progress: prog([11]),
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: null,
      }),
    ).toBe("stopped");
    expect(
      seriesStatus({
        ...base,
        now: long,
        stoppedAfterMonths: 0,
        progress: prog([11]),
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: null,
      }),
    ).toBe("watching");
  });

  test("a manual status set after the last viewing wins; a newer viewing takes over again", () => {
    const paused = { status: "paused" as const, at: T0 + DAY };
    expect(
      seriesStatus({
        ...base,
        progress: prog([11]),
        lastViewingAt: T0,
        lastMarkedAt: T0,
        manual: paused,
      }),
    ).toBe("paused");
    expect(
      seriesStatus({
        ...base,
        progress: prog([11, 12]),
        lastViewingAt: T0 + 2 * DAY,
        lastMarkedAt: T0 + 2 * DAY,
        manual: paused,
      }),
    ).toBe("watching");
  });
});

describe("film status", () => {
  test("want, watched, or not tracked", () => {
    expect(filmStatus({ viewings: 0, manual: null })).toBeNull();
    expect(filmStatus({ viewings: 0, manual: { status: "want", at: T0 } })).toBe("want");
    expect(filmStatus({ viewings: 1, manual: { status: "want", at: T0 } })).toBe("watched");
  });
});

describe("marking expands into one item per episode", () => {
  const watched = new Set([11]);

  test("one episode: always, even when watched before (that is a rewatch)", () => {
    expect(expandMark({ kind: "episode", episodeId: 11 }, EPISODES, watched, TODAY)).toEqual([11]);
  });

  test("a season: its aired episodes not yet watched", () => {
    expect(expandMark({ kind: "season", season: 1 }, EPISODES, watched, TODAY)).toEqual([12, 13]);
    expect(expandMark({ kind: "season", season: 2 }, EPISODES, watched, TODAY)).toEqual([21, 22]);
  });

  test("the whole series: aired, unwatched, specials only when switched on", () => {
    expect(expandMark({ kind: "series" }, EPISODES, watched, TODAY)).toEqual([12, 13, 21, 22]);
    expect(
      expandMark({ kind: "series" }, EPISODES, watched, TODAY, { includeSpecials: true }),
    ).toEqual([1, 12, 13, 21, 22]);
  });

  test("up to here: everything aired before it and the episode itself, skipping watched ones", () => {
    expect(expandMark({ kind: "upTo", episodeId: 21 }, EPISODES, watched, TODAY)).toEqual([
      12, 13, 21,
    ]);
  });

  test("an unknown episode expands to nothing", () => {
    expect(expandMark({ kind: "episode", episodeId: 999 }, EPISODES, watched, TODAY)).toEqual([]);
    expect(expandMark({ kind: "upTo", episodeId: 999 }, EPISODES, watched, TODAY)).toEqual([]);
  });
});

describe("catch-up dating", () => {
  const eps = EPISODES.filter((e) => e.season === 1);

  test("unknown", () => {
    expect(catchUp(eps, { mode: "unknown" })).toEqual([
      { episodeId: 11, watchedAt: null, precision: "unknown" },
      { episodeId: 12, watchedAt: null, precision: "unknown" },
      { episodeId: 13, watchedAt: null, precision: "unknown" },
    ]);
  });

  test("air dates, at noon UTC with day precision; no air date means unknown", () => {
    const r = catchUp([...eps, { id: 14, season: 1, number: 4, airDate: null }], {
      mode: "airDates",
    });
    expect(r[0]).toEqual({ episodeId: 11, watchedAt: Date.UTC(2021, 0, 1, 12), precision: "day" });
    expect(r[3]).toEqual({ episodeId: 14, watchedAt: null, precision: "unknown" });
  });

  test("spread evenly over a period, in order, first and last on the ends", () => {
    const from = Date.UTC(2026, 0, 1, 12);
    const to = Date.UTC(2026, 0, 31, 12);
    const r = catchUp(eps, { mode: "spread", from, to });
    expect(r.map((x) => x.watchedAt)).toEqual([from, from + 15 * DAY, to]);
    expect(new Set(r.map((x) => x.precision))).toEqual(new Set(["day"]));
    expect(catchUp(eps.slice(0, 1), { mode: "spread", from, to })[0]?.watchedAt).toBe(to);
  });
});

describe("Up Next", () => {
  test("series being watched with an aired next episode, most recent activity first", () => {
    const list = upNext([
      { titleKey: "tv:1", status: "watching", next: { id: 13 }, lastViewingAt: T0 },
      { titleKey: "tv:2", status: "watching", next: { id: 31 }, lastViewingAt: T0 + DAY },
      { titleKey: "tv:3", status: "up_to_date", next: null, lastViewingAt: T0 + 2 * DAY },
      { titleKey: "tv:4", status: "paused", next: { id: 41 }, lastViewingAt: T0 + 3 * DAY },
      { titleKey: "tv:5", status: "want", next: { id: 51 }, lastViewingAt: null },
      { titleKey: "tv:6", status: "stopped", next: { id: 61 }, lastViewingAt: T0 },
    ]);
    expect(list.map((x) => x.titleKey)).toEqual(["tv:2", "tv:1"]);
  });

  test("an up-to-date series comes back when a new episode airs", () => {
    const list = upNext([
      { titleKey: "tv:3", status: "up_to_date", next: { id: 24 }, lastViewingAt: T0 },
    ]);
    expect(list).toHaveLength(1);
  });
});
