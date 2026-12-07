import { describe, expect, test } from "vitest";
import { episodeAnswerKey } from "../import/matched.ts";
import {
  type MediaItem,
  type MediaSeries,
  mediaParts,
  partOutcome,
  partsPending,
} from "./server.ts";

const T = Date.UTC(2026, 9, 1, 20);

const film = (o: Partial<MediaItem> = {}): MediaItem => ({
  id: "f1",
  type: "Movie",
  name: "Northbound",
  year: 2019,
  providerIds: { Tmdb: "7001", Imdb: "tt7000001" },
  seriesId: null,
  seriesName: null,
  season: null,
  number: null,
  playCount: 1,
  lastPlayedAt: T,
  played: true,
  ...o,
});
const episode = (o: Partial<MediaItem> = {}): MediaItem => ({
  ...film(),
  id: "e1",
  type: "Episode",
  name: "Pilot",
  providerIds: {},
  seriesId: "s1",
  seriesName: "The Lantern Keepers",
  season: 1,
  number: 1,
  ...o,
});
const series = new Map<string, MediaSeries>([
  ["s1", { id: "s1", name: "The Lantern Keepers", year: 2021, providerIds: { Tvdb: "390001" } }],
]);
const opts = { source: "jellyfin", serverId: "srv", userId: "ann" };

describe("the history import", () => {
  test("one viewing on the last played day, the rest of the play count without a date", () => {
    const [p] = mediaParts([film({ playCount: 3 })], series, opts);
    expect(p?.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      [new Date(T).toISOString(), "day"],
      [null, "unknown"],
      [null, "unknown"],
    ]);
    expect(p?.lookup).toEqual({
      ref: "media:srv:item:f1",
      kind: "movie",
      tmdb: 7001,
      imdb: "tt7000001",
      title: "Northbound",
      year: 2019,
    });
    // The same import twice gives the same IDs; another person gets their own.
    const ids = (userId: string) =>
      mediaParts([film({ playCount: 3 })], series, { ...opts, userId })[0]?.events.map((e) => e.id);
    expect(ids("ann")).toEqual(p?.events.map((e) => e.id));
    expect(ids("bob")?.some((id) => ids("ann")?.includes(id))).toBe(false);
  });

  test("episodes ask for their series by its IDs and name, and for season and number", () => {
    const parts = mediaParts([episode(), episode({ id: "e2", number: 2 })], series, opts);
    const pending = partsPending(parts);
    expect(pending.lookups).toEqual([
      {
        ref: "media:srv:series:s1",
        kind: "tv",
        tvdb: 390001,
        title: "The Lantern Keepers",
        year: 2021,
      },
    ]);
    expect(pending.events.map((e) => e.episode)).toEqual([
      { season: 1, number: 1 },
      { season: 1, number: 2 },
    ]);
    expect(parts.map((p) => p.label)).toEqual([
      "The Lantern Keepers · S1E1",
      "The Lantern Keepers · S1E2",
    ]);
  });

  test("unplayed items give nothing; episodes without a series or numbers wait with a reason", () => {
    const parts = mediaParts(
      [
        film({ playCount: 0, played: false }),
        episode({ seriesId: "unknown" }),
        episode({ id: "e3", season: null }),
      ],
      series,
      opts,
    );
    expect(parts.map((p) => [p.itemId, p.missing])).toEqual([
      ["e1", "title"],
      ["e3", "episode"],
    ]);
    expect(partsPending(parts).events).toEqual([]);
  });

  test("played by hand without a date is one viewing without a date", () => {
    const [p] = mediaParts([film({ lastPlayedAt: null })], series, opts);
    expect(p?.events.map((e) => e.precision)).toEqual(["unknown"]);
  });
});

describe("what real servers showed", () => {
  test("a file with several episodes gives a viewing for each, same date, stable IDs", () => {
    const double = episode({ id: "e18", season: 3, number: 18, numberEnd: 21, playCount: 2 });
    const [p] = mediaParts([double], series, opts);
    const at = new Date(T).toISOString();
    expect(p?.events.map((e) => [e.episode?.number, e.watchedAt, e.precision])).toEqual([
      [18, at, "day"],
      [19, at, "day"],
      [20, at, "day"],
      [21, at, "day"],
      [18, null, "unknown"],
      [19, null, "unknown"],
      [20, null, "unknown"],
      [21, null, "unknown"],
    ]);
    // The first episode's slots keep the IDs a file without an end had, so nothing is made twice.
    const plain = mediaParts([{ ...double, numberEnd: null }], series, opts)[0];
    expect(p?.events.filter((e) => e.episode?.number === 18).map((e) => e.id)).toEqual(
      plain?.events.map((e) => e.id),
    );
    expect(new Set(p?.events.map((e) => e.id)).size).toBe(8);
    expect(p?.episode).toEqual({ season: 3, number: 18 });
    // The poll's viewing covers the range too.
    const poll = mediaParts([double], series, { ...opts, known: new Map() })[0];
    expect(poll?.events.map((e) => e.episode?.number)).toEqual([18, 19, 20, 21]);
    // An end before the start is ignored.
    expect(mediaParts([episode({ numberEnd: 0 })], series, opts)[0]?.events).toHaveLength(1);
  });

  test("a play count of 5 beside 2 sessions in the log is 2 viewings; with no log it stays 5", () => {
    const plays = new Map([["f1", [T, T - 86_400_000]]]);
    const withLog = mediaParts([film({ playCount: 5 })], series, { ...opts, plays });
    expect(withLog[0]?.events).toHaveLength(2);
    expect(mediaParts([film({ playCount: 5 })], series, opts)[0]?.events).toHaveLength(5);
    // An item the log does not cover keeps its undated extras, whatever else the log has.
    const other = new Map([["z", [T]]]);
    const elsewhere = mediaParts([film({ playCount: 5 })], series, { ...opts, plays: other });
    expect(elsewhere[0]?.events).toHaveLength(5);
  });

  test("played with a play count of 0 is one play", () => {
    const [p] = mediaParts([film({ playCount: 0, played: true })], series, opts);
    expect(p?.events).toHaveLength(1);
  });
});

describe("the history import with a playback log", () => {
  const D = 86_400_000;
  const idsOf = (p: ReturnType<typeof mediaParts>[number] | undefined) =>
    p?.events.map((e) => e.id);

  test("the log's viewings are the viewings, newest first; the play count adds no undated extras", () => {
    // The newest logged play started two hours before the server saved its last play: the same one.
    const plays = new Map([["f1", [T - 2 * 3_600_000, T - 5 * D]]]);
    const [p] = mediaParts([film({ playCount: 4 })], series, { ...opts, plays });
    expect(p?.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      [new Date(T - 2 * 3_600_000).toISOString(), "exact"],
      [new Date(T - 5 * D).toISOString(), "exact"],
    ]);
  });

  test("a slot has the same ID with or without the log, so the two never count a viewing twice", () => {
    // The log covers the item, so the slots it does not explain are not made at all.
    const plays = new Map([["f1", [T - D, T - 5 * D]]]);
    const without = mediaParts([film({ playCount: 4 })], series, opts)[0];
    const withLog = mediaParts([film({ playCount: 4 })], series, { ...opts, plays })[0];
    expect(idsOf(withLog)).toEqual(idsOf(without)?.slice(0, 3));
    // And twice with the log is the same too.
    expect(idsOf(mediaParts([film({ playCount: 4 })], series, { ...opts, plays })[0])).toEqual(
      idsOf(withLog),
    );
  });

  test("a log that knows more plays than the server's count adds viewings", () => {
    const plays = new Map([["f1", [T, T - D, T - 2 * D]]]);
    const [p] = mediaParts([film({ playCount: 1 })], series, { ...opts, plays });
    expect(p?.events).toHaveLength(3);
    expect(p?.events.every((e) => e.precision === "exact")).toBe(true);
    expect(new Set(idsOf(p)).size).toBe(3);
  });

  test("a last play the log missed keeps the server's date in slot 0; the log dates the slots after it", () => {
    // The film is two hours. The server's last play is a day after the newest logged one: a play
    // finished the next day, or skipped ahead, which the counting rule did not take as a viewing.
    const f = film({ playCount: 3, runtimeMs: 2 * 3_600_000, lastPlayedAt: T });
    const plays = new Map([["f1", [T - D, T - 5 * D]]]);
    const [p] = mediaParts([f], series, { ...opts, plays });
    expect(p?.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      [new Date(T).toISOString(), "day"],
      [new Date(T - D).toISOString(), "exact"],
      [new Date(T - 5 * D).toISOString(), "exact"],
    ]);
    // Slot 0 is the one without the log, so it never counts twice.
    expect(p?.events[0]?.id).toBe(idsOf(mediaParts([f], series, opts)[0])?.[0]);
  });

  test("a last play that the newest logged viewing explains stays with the log", () => {
    const f = film({ playCount: 2, runtimeMs: 2 * 3_600_000, lastPlayedAt: T });
    // Started two hours before the server saved it: the same play.
    const plays = new Map([["f1", [T - 2 * 3_600_000, T - 5 * D]]]);
    const [p] = mediaParts([f], series, { ...opts, plays });
    expect(p?.events.map((e) => e.precision)).toEqual(["exact", "exact"]);
  });

  test("an item the log does not know, or one marked played by hand, is as without a log", () => {
    const plays = new Map([["other", [T]]]);
    expect(idsOf(mediaParts([film({ playCount: 2 })], series, { ...opts, plays })[0])).toEqual(
      idsOf(mediaParts([film({ playCount: 2 })], series, opts)[0]),
    );
    const byHand = film({ playCount: 0, lastPlayedAt: null });
    const [p] = mediaParts([byHand], series, { ...opts, plays: new Map([["f1", [T]]]) });
    expect(p?.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      [new Date(T).toISOString(), "exact"],
    ]);
  });

  test("episodes keep their episode, and the poll ignores the log", () => {
    const plays = new Map([["e1", [T]]]);
    const [p] = mediaParts([episode()], series, { ...opts, plays });
    expect(p?.events[0]?.episode).toEqual({ season: 1, number: 1 });
    const more = new Map([["f1", [T, T - D, T - 2 * D]]]);
    const polled = mediaParts([film()], series, { ...opts, plays: more, known: new Map() });
    expect(polled[0]?.events.map((e) => e.watchedAt)).toEqual([new Date(T).toISOString()]);
  });
});

describe("the poll", () => {
  test("a newer last-played moment is a new viewing at that moment; the same one is not", () => {
    const known = new Map([["f1", { playCount: 1, lastPlayedAt: T }]]);
    expect(mediaParts([film()], series, { ...opts, known })).toEqual([]);
    const later = T + 86_400_000;
    const [p] = mediaParts([film({ playCount: 2, lastPlayedAt: later })], series, {
      ...opts,
      known,
    });
    expect(p?.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      [new Date(later).toISOString(), "exact"],
    ]);
  });

  test("an item seen for the first time counts once, dated or not", () => {
    const known = new Map();
    expect(mediaParts([film()], series, { ...opts, known })[0]?.events).toHaveLength(1);
    expect(
      mediaParts([film({ lastPlayedAt: null })], series, { ...opts, known })[0]?.events,
    ).toHaveLength(1);
  });
});

describe("outcomes", () => {
  test("found, not found, of the wrong kind, or the episode missing", () => {
    const [f] = mediaParts([film()], series, opts);
    const [e] = mediaParts([episode()], series, opts);
    if (!f || !e) throw new Error("no parts");
    const none = new Map<string, number | null>();
    expect(partOutcome(f, new Map([["media:srv:item:f1", "movie:7001"]]), none)).toBeNull();
    expect(partOutcome(f, new Map([["media:srv:item:f1", null]]), none)).toBe("title");
    expect(partOutcome(f, new Map([["media:srv:item:f1", "tv:9"]]), none)).toBe("title");
    const series1 = new Map([["media:srv:series:s1", "tv:9001"]]);
    expect(partOutcome(e, series1, none)).toBe("episode");
    const found = new Map([[episodeAnswerKey("tv:9001", { season: 1, number: 1 }), 555]]);
    expect(partOutcome(e, series1, found)).toBeNull();
    expect(partOutcome(e, new Map([["media:srv:series:s1", "movie:1"]]), found)).toBe("title");
  });
});

describe("bulk marks are not viewing dates", () => {
  test("a bulk-marked item keeps its viewing but loses the date, play count slots stay undated", () => {
    const [p] = mediaParts([film({ playCount: 2 })], series, { ...opts, bulk: new Set(["f1"]) });
    expect(p?.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      [null, "unknown"],
      [null, "unknown"],
    ]);
  });

  test("the same viewing every time, and not the dated one's ID", () => {
    const a = mediaParts([film()], series, { ...opts, bulk: new Set(["f1"]) });
    const b = mediaParts([film()], series, { ...opts, bulk: new Set(["f1"]) });
    const dated = mediaParts([film()], series, opts);
    expect(a[0]?.events[0]?.id).toBe(b[0]?.events[0]?.id);
    expect(a[0]?.events[0]?.id).not.toBe(dated[0]?.events[0]?.id);
  });

  test("a season marked played after it was watched: the mark is no viewing, the log dates the play", () => {
    // Watched in January (logged); marked played with the rest of the season in March, which
    // raised the count to 2 and moved the last date.
    const jan = T - 60 * 86_400_000;
    const e = episode({ playCount: 2, lastPlayedAt: T, runtimeMs: 1_900_000 });
    const [p] = mediaParts([e], series, {
      ...opts,
      bulk: new Set(["e1"]),
      plays: new Map([["e1", [jan]]]),
      sessions: new Map([["e1", 1]]),
    });
    expect(p?.events.map((x) => [x.watchedAt, x.precision])).toEqual([
      [new Date(jan).toISOString(), "exact"],
    ]);
    // Slot 0's ID, so the viewing stored before the log was read is the one that gets the date.
    expect(p?.events[0]?.id).toBe(mediaParts([e], series, opts)[0]?.events[0]?.id);
  });

  test("dates from the log win over a bulk mark", () => {
    const [p] = mediaParts([film()], series, {
      ...opts,
      bulk: new Set(["f1"]),
      plays: new Map([["f1", [T - 3_600_000]]]),
    });
    expect(p?.events.map((e) => e.precision)).toEqual(["exact"]);
  });

  test("the poll records a bulk-marked play without a date, a single fresh play exact", () => {
    const known = new Map([["f1", { playCount: 1, lastPlayedAt: T - 1000 }]]);
    const bulk = mediaParts([film()], series, { ...opts, known, bulk: new Set(["f1"]) });
    expect(bulk[0]?.events.map((e) => [e.watchedAt, e.precision])).toEqual([[null, "unknown"]]);
    const single = mediaParts([film()], series, { ...opts, known });
    expect(single[0]?.events[0]?.precision).toBe("exact");
  });
});

describe("plays from before the log began", () => {
  const D = 86_400_000;
  const idsOf = (p: ReturnType<typeof mediaParts>[number] | undefined) =>
    p?.events.map((e) => e.id);

  test("3 plays and 1 session: the 2 the log cannot explain stay, undated", () => {
    const f = film({ playCount: 3, lastPlayedAt: T - D + 3_600_000 });
    const plays = new Map([["f1", [T - D]]]);
    const sessions = new Map([["f1", 1]]);
    const [p] = mediaParts([f], series, {
      ...opts,
      plays,
      sessions,
    });
    expect(p?.events.map((e) => e.precision)).toEqual(["exact", "unknown", "unknown"]);
    expect(p?.events[0]?.watchedAt).toBe(new Date(T - D).toISOString());
    // The same IDs as the slots without any log, so nothing is counted twice.
    const without = mediaParts([f], series, opts)[0];
    expect(idsOf(p)).toEqual(idsOf(without));
  });

  test("13 plays and 11 viewings in 13 sessions: the restarts are not plays", () => {
    const plays = new Map([["f1", Array.from({ length: 11 }, (_, i) => T - i * D)]]);
    const sessions = new Map([["f1", 13]]);
    const [p] = mediaParts([film({ playCount: 13 })], series, { ...opts, plays, sessions });
    expect(p?.events).toHaveLength(11);
    expect(p?.events.every((e) => e.precision === "exact")).toBe(true);
  });

  test("an item whose every play the sessions explain uses the log alone", () => {
    const plays = new Map([["f1", [T, T - D]]]);
    const [p] = mediaParts([film({ playCount: 2 })], series, {
      ...opts,
      plays,
      sessions: new Map([["f1", 2]]),
    });
    expect(p?.events).toHaveLength(2);
  });
});
