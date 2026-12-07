import { describe, expect, test } from "vitest";
import {
  type MediaItem,
  type MediaSeries,
  mediaParts,
  mergeSameTarget,
  partsPending,
} from "../index.ts";

const T = Date.UTC(2026, 9, 1, 20);
const episode = (o: Partial<MediaItem>): MediaItem => ({
  id: "e1",
  type: "Episode",
  name: "Pilot",
  year: 2019,
  providerIds: {},
  seriesId: "s1",
  seriesName: "The Lantern Keepers",
  season: 1,
  number: 1,
  playCount: 1,
  lastPlayedAt: T,
  played: true,
  ...o,
});
const series = new Map<string, MediaSeries>([
  ["s1", { id: "s1", name: "The Lantern Keepers", year: 2021, providerIds: { Tmdb: "9001" } }],
]);
const o = { source: "jellyfin", serverId: "srv", userId: "ann" };
// Every item is an episode of the same show for TMDB, under its own season and number.
const target = (_p: unknown, e: { episode?: { season: number; number?: number | undefined } }) =>
  e.episode ? `tv:9001|${e.episode.season}x${e.episode.number}` : null;

describe("the same episode twice on one server", () => {
  test("one set of viewings: the later play wins, the higher play count counts", () => {
    const a = episode({ id: "a", playCount: 2, lastPlayedAt: T });
    const b = episode({ id: "b", playCount: 3, lastPlayedAt: T + 86_400_000 });
    const events = partsPending(mergeSameTarget(mediaParts([a, b], series, o), target, o)).events;
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.watchedAt)).toEqual([
      new Date(T + 86_400_000).toISOString(),
      null,
      null,
    ]);
    // The other way round gives the same IDs.
    const again = partsPending(mergeSameTarget(mediaParts([b, a], series, o), target, o)).events;
    expect(again.map((e) => e.id)).toEqual(events.map((e) => e.id));
    // The winner's own slots keep the IDs a plain import of it gives.
    expect(events.map((e) => e.id)).toEqual(mediaParts([b], series, o)[0]?.events.map((e) => e.id));
  });

  test("other episodes are left alone; an episode inside a file's range is merged by episode", () => {
    const a = episode({ id: "a", number: 1 });
    const b = episode({ id: "b", number: 2 });
    const two = partsPending(mergeSameTarget(mediaParts([a, b], series, o), target, o)).events;
    expect(two).toHaveLength(2);
    // A file of E1-E2 and a file of E2: E2 once.
    const range = episode({ id: "r", number: 1, numberEnd: 2 });
    const three = partsPending(mergeSameTarget(mediaParts([range, b], series, o), target, o));
    expect(three.events.map((e) => e.episode?.number).sort()).toEqual([1, 2]);
  });
});
