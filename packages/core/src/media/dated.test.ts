import { describe, expect, test } from "vitest";
import { importId } from "../import/ids.ts";
import { viewings } from "../tracking/tracking.ts";
import {
  DATED_SOURCE,
  type DatedPlay,
  datedParts,
  fillInIds,
  reconcileDated,
  type StoredViewing,
} from "./dated.ts";
import { type MediaItem, type MediaSeries, mediaParts } from "./server.ts";

const H = 3_600_000;
const T = Date.UTC(2026, 9, 1, 20);
const film = (o: Partial<MediaItem> = {}): MediaItem => ({
  id: "10",
  type: "Movie",
  name: "Northbound",
  year: 2019,
  providerIds: { tmdb: "7001" },
  seriesId: null,
  seriesName: null,
  season: null,
  number: null,
  playCount: 1,
  lastPlayedAt: T,
  played: true,
  ...o,
});
const series = new Map<string, MediaSeries>();
const at = (iso: string | null) => (iso === null ? null : Date.parse(iso));

describe("dated plays (Tautulli)", () => {
  test("one exact viewing per play, newest first, with IDs that do not change", () => {
    const plays = new Map([["10", [T - 48 * H, T, T]]]);
    const [p] = datedParts([film()], series, { serverId: "srv", userId: "ann", plays });
    expect(p?.events.map((e) => [at(e.watchedAt), e.precision])).toEqual([
      [T, "exact"],
      [T - 48 * H, "exact"],
    ]);
    const again = datedParts([film()], series, { serverId: "srv", userId: "ann", plays });
    expect(again[0]?.events.map((e) => e.id)).toEqual(p?.events.map((e) => e.id));
    expect(p?.events[0]?.id).toBe(importId(DATED_SOURCE, "srv:ann:10", T));
  });

  test("an item without plays has no part", () => {
    expect(datedParts([film()], series, { serverId: "s", userId: "u", plays: new Map() })).toEqual(
      [],
    );
  });

  test("the fill-in IDs are exactly the undated slots of a play-count import", () => {
    const parts = mediaParts([film({ playCount: 3, lastPlayedAt: null })], series, {
      source: "plex",
      serverId: "srv",
      userId: "ann",
    });
    const ids = new Set(
      fillInIds("plex", { serverId: "srv", userId: "ann", itemId: "10", slots: 3 }),
    );
    for (const e of parts[0]?.events ?? []) expect(ids.has(e.id)).toBe(true);
  });
});

describe("merging a dated history into what is there", () => {
  const play = (id: string, t: number): DatedPlay => ({ id, item: "movie:7001", at: t });
  const stored = (id: string, t: number | null, o: Partial<StoredViewing> = {}): StoredViewing => ({
    id,
    item: "movie:7001",
    watchedAt: t,
    precision: t === null ? "unknown" : "day",
    deleted: false,
    ...o,
  });

  test("after a view-count import: the undated slots get the plays' dates, nothing is doubled", () => {
    // Three plays in Plex: one dated on the last day, two without a date.
    const before = [stored("s0", T), stored("s1", null), stored("s2", null)];
    const plays = [play("p0", T + 20 * 60_000), play("p1", T - 100 * H), play("p2", T - 300 * H)];
    const r = reconcileDated(plays, before, new Set(["s1", "s2"]));
    expect(r.date).toEqual([
      { id: "s1", at: T - 300 * H },
      { id: "s2", at: T - 100 * H },
    ]);
    // The newest is the same viewing as the dated slot: added, and the fold makes it exact.
    expect(r.add).toEqual(["p0"]);
    const after = [
      { id: "s0", itemId: "i", watchedAt: T, precision: "day" as const, deletedAt: null },
      {
        id: "s1",
        itemId: "i",
        watchedAt: T - 300 * H,
        precision: "exact" as const,
        deletedAt: null,
      },
      {
        id: "s2",
        itemId: "i",
        watchedAt: T - 100 * H,
        precision: "exact" as const,
        deletedAt: null,
      },
      {
        id: "p0",
        itemId: "i",
        watchedAt: T + 20 * 60_000,
        precision: "exact" as const,
        deletedAt: null,
      },
    ];
    const v = viewings(after).get("i") ?? [];
    expect(v).toHaveLength(3);
    expect(v.every((x) => x.precision === "exact")).toBe(true);
  });

  test("running it again changes nothing", () => {
    const plays = [play("p0", T), play("p1", T - 100 * H)];
    const first = reconcileDated(plays, [stored("s1", null)], new Set(["s1"]));
    expect(first).toEqual({ add: ["p0"], date: [{ id: "s1", at: T - 100 * H }] });
    const now = [
      stored("s1", T - 100 * H, { precision: "exact" }),
      stored("p0", T, { precision: "exact" }),
    ];
    expect(reconcileDated(plays, now, new Set(["s1"]))).toEqual({ add: [], date: [] });
  });

  test("only this link's fill-ins are dated; undated viewings from elsewhere stay as they are", () => {
    const r = reconcileDated([play("p1", T)], [stored("tvtime", null)], new Set(["s1"]));
    expect(r).toEqual({ add: ["p1"], date: [] });
  });

  test("a viewing the person deleted is not brought back", () => {
    const r = reconcileDated(
      [play("p1", T + H), play("p2", T - 100 * H)],
      [stored("s0", T, { deleted: true }), stored("s1", null, { deleted: true })],
      new Set(["s1"]),
    );
    // p1 is near the deleted dated one; p2 stands for the deleted fill-in.
    expect(r).toEqual({ add: [], date: [] });
  });

  test("a live fill-in is dated before a deleted one stands in for a play", () => {
    const plays = [play("p1", T - 200 * H), play("p2", T - 100 * H), play("p3", T)];
    const before = [stored("s1", null), stored("s2", null, { deleted: true })];
    const r = reconcileDated(plays, before, new Set(["s1", "s2"]));
    expect(r).toEqual({ add: ["p3"], date: [{ id: "s1", at: T - 200 * H }] });
    // Again, with s1 dated: the same outcome, nothing new.
    const after = [stored("s1", T - 200 * H, { precision: "exact" }), before[1] as StoredViewing];
    expect(
      reconcileDated(
        plays,
        [...after, stored("p3", T, { precision: "exact" })],
        new Set(["s1", "s2"]),
      ),
    ).toEqual({ add: [], date: [] });
  });

  test("a play already stored by its ID is left alone, deleted or not", () => {
    const r = reconcileDated(
      [play("p1", T), play("p2", T - 100 * H)],
      [stored("p1", T, { deleted: true }), stored("p2", T - 100 * H, { precision: "exact" })],
      new Set(),
    );
    expect(r).toEqual({ add: [], date: [] });
  });

  test("more plays than fill-ins: the rest are added", () => {
    const r = reconcileDated(
      [play("p1", T - 200 * H), play("p2", T - 100 * H), play("p3", T)],
      [stored("s1", null)],
      new Set(["s1"]),
    );
    expect(r).toEqual({ add: ["p2", "p3"], date: [{ id: "s1", at: T - 200 * H }] });
  });

  test("plays of another item never touch this one's viewings", () => {
    const r = reconcileDated(
      [{ id: "e1", item: "episode:5", at: T }],
      [stored("s1", null)],
      new Set(["s1"]),
    );
    expect(r).toEqual({ add: ["e1"], date: [] });
  });
});
