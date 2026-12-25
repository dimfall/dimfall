import { describe, expect, test } from "vitest";
import {
  coveredBy,
  eventAge,
  inSession,
  isEcho,
  isSlip,
  olderThan,
  overlapsSession,
  sessionCounts,
  sessionPart,
  sessionViewingIds,
  stillPlaying,
  withoutSessionPlays,
} from "./plugin.ts";
import type { MediaItem, MediaPart } from "./server.ts";

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;
const T = Date.UTC(2026, 9, 16, 20);
const span = { startedAt: T, endedAt: T + 2 * H };

describe("does a session count", () => {
  const s = { runtimeSeconds: 1000, playedPercentage: 90, playedSeconds: 900 };

  test("only past the server's own played percentage", () => {
    expect(sessionCounts({ ...s, positionSeconds: 901 })).toBe(true);
    expect(sessionCounts({ ...s, positionSeconds: 900 })).toBe(false);
    expect(sessionCounts({ ...s, positionSeconds: 850 })).toBe(false);
  });

  test("the very end counts, also at 100 percent", () => {
    expect(sessionCounts({ ...s, playedPercentage: 100, positionSeconds: 1000 })).toBe(true);
  });

  test("without a real position it does not", () => {
    expect(sessionCounts({ ...s, positionSeconds: null })).toBe(false);
  });

  test("without a runtime, twenty minutes played", () => {
    const x = { runtimeSeconds: null, playedPercentage: 90, positionSeconds: null };
    expect(sessionCounts({ ...x, playedSeconds: 1200 })).toBe(true);
    expect(sessionCounts({ ...x, playedSeconds: 1199 })).toBe(false);
  });
});

describe("inside a session", () => {
  test("from start to end, with two minutes of slack on both sides", () => {
    expect(inSession(T - 2 * MIN, span)).toBe(true);
    expect(inSession(T + 2 * H + 2 * MIN, span)).toBe(true);
    expect(inSession(T - 2 * MIN - 1, span)).toBe(false);
    expect(inSession(T + 2 * H + 2 * MIN + 1, span)).toBe(false);
    expect(inSession(null, span)).toBe(false);
    expect(coveredBy(T + H, [{ startedAt: 0, endedAt: 1 }, span])).toBe(true);
    expect(coveredBy(T + H, [])).toBe(false);
  });

  test("another log's session is the same one when they overlap, whatever the ends say", () => {
    expect(overlapsSession(T - H, T + MIN, span)).toBe(true);
    expect(overlapsSession(T + H, T + 9 * H, span)).toBe(true);
    expect(overlapsSession(T + 3 * H, T + 4 * H, span)).toBe(false);
    expect(overlapsSession(T - 4 * H, T - 3 * H, span)).toBe(false);
  });
});

test("still playing: a recent status, and at most a day", () => {
  expect(stillPlaying(T, T + H, T + H + 15 * MIN)).toBe(true);
  expect(stillPlaying(T, T + H, T + H + 15 * MIN + 1)).toBe(false);
  expect(stillPlaying(T, null, T)).toBe(false);
  expect(stillPlaying(T, T + 24 * H, T + 24 * H)).toBe(true);
  expect(stillPlaying(T, T + 24 * H + 1, T + 24 * H + 1)).toBe(false);
});

test("too old and in the future", () => {
  expect(eventAge(T - 30 * D, T)).toBeNull();
  expect(eventAge(T - 30 * D - 1, T)).toBe("too_old");
  expect(eventAge(T + 5 * MIN, T)).toBeNull();
  expect(eventAge(T + 5 * MIN + 1, T)).toBe("in_future");
});

test("the echo of write back is the same direction, close to when it was written", () => {
  const w = { at: T, played: true };
  expect(isEcho(true, T + MIN, w)).toBe(true);
  expect(isEcho(false, T + MIN, w)).toBe(false);
  expect(isEcho(true, T + 6 * MIN, w)).toBe(false);
  expect(isEcho(true, T, null)).toBe(false);
});

test("a slip is unmarked within a day of the mark", () => {
  expect(isSlip(T, T + D)).toBe(true);
  expect(isSlip(T, T + D + 1)).toBe(false);
  expect(isSlip(T, T - H)).toBe(false);
});

test("versions compare by their numbers", () => {
  expect(olderThan("0.0.9", "0.1.0")).toBe(true);
  expect(olderThan("0.1.0", "0.1.0")).toBe(false);
  expect(olderThan("0.10.0", "0.2.0")).toBe(false);
  expect(olderThan("1.0.0.0", "0.1.0")).toBe(false);
});

const episode: MediaItem = {
  id: "e1",
  type: "Episode",
  name: "Episode 1",
  year: null,
  providerIds: {},
  seriesId: "s1",
  seriesName: "Show",
  season: 1,
  number: 1,
  numberEnd: 2,
  playCount: 1,
  lastPlayedAt: null,
  played: true,
};
const who = { source: "jellyfin", serverId: "srv", userId: "u" };

describe("a session's viewing", () => {
  test("is dated by the start, with an ID made of server, person and event", () => {
    const series = new Map([["s1", { id: "s1", name: "Show", year: 2021, providerIds: {} }]]);
    const p = sessionPart(episode, series, { ...who, eventId: "ev", startedAt: T });
    expect(p.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      [new Date(T).toISOString(), "exact"],
      [new Date(T).toISOString(), "exact"],
    ]);
    const ids = sessionViewingIds({ ...who, eventId: "ev", startedAt: T });
    expect(p.events.map((e) => e.id)).toEqual(ids.slice(0, 2));
    expect(ids[0]).not.toBe(sessionViewingIds({ ...who, eventId: "other", startedAt: T })[0]);
  });
});

describe("an import next to kept sessions", () => {
  const ev = (id: string, at: number | null) => ({
    id,
    ref: "r",
    watchedAt: at === null ? null : new Date(at).toISOString(),
    precision: at === null ? ("unknown" as const) : ("day" as const),
  });
  const part = (events: ReturnType<typeof ev>[]): MediaPart => ({
    itemId: "f1",
    kind: "movie",
    label: "Film",
    lookup: null,
    episode: null,
    missing: null,
    events,
  });
  const run = (events: ReturnType<typeof ev>[], spans = [span], stored: string[] = []) =>
    withoutSessionPlays([part(events)], new Map([["f1", spans]]), new Set(stored))[0]?.events.map(
      (e) => e.id,
    );

  test("the server's date inside a session is that session, and its play is not counted again", () => {
    expect(run([ev("a", T + H)])).toEqual([]);
    expect(run([ev("a", T + H), ev("b", null), ev("c", null)])).toEqual(["b", "c"]);
  });

  test("every start raised the play count: an undated one goes for each other session", () => {
    const monday = { startedAt: T - D, endedAt: T - D + H };
    expect(run([ev("a", T + H), ev("b", null)], [monday, span])).toEqual([]);
  });

  test("what is stored already stays", () => {
    expect(run([ev("a", T + H), ev("b", null)], [span], ["a", "b"])).toEqual(["a", "b"]);
  });

  test("dates outside every session stay", () => {
    expect(run([ev("a", T + 5 * D), ev("b", null)])).toEqual(["a"]);
  });
});
