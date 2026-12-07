import { describe, expect, test } from "vitest";
import {
  byName,
  type EpisodeHint,
  inRevival,
  inRevivalByName,
  rematchEpisode,
  settledName,
  settleName,
  splitDouble,
  type TmdbEpisode,
} from "../index.ts";

const ep = (season: number, number: number, airDate: string | null, names: string[] = []) =>
  ({ id: season * 100 + number, season, number, airDate, names }) satisfies TmdbEpisode;
const hint = (o: Partial<EpisodeHint> = {}): EpisodeHint => ({
  name: "Episode",
  airDate: null,
  seriesId: "s1",
  seasonCount: null,
  ...o,
});

// TMDB has 23 episodes in season 4, a special and a season 5; the server has 24 in season 4.
const season4 = Array.from({ length: 23 }, (_, i) => ep(4, i + 1, `1997-10-${10 + i}`));
const tmdb = [...season4, ep(0, 1, "1999-12-24", ["The Holiday Special!"]), ep(5, 1, "1998-09-24")];

describe("a double episode the server split", () => {
  test("the last one past TMDB's season maps to TMDB's last", () => {
    const hit = rematchEpisode({ season: 4, number: 24 }, hint({ seasonCount: 24 }), tmdb);
    expect(hit?.number).toBe(23);
  });

  test("a name that says it is the second half does too, without the count", () => {
    const ask = { season: 4, number: 24 };
    expect(splitDouble(ask, hint({ name: "The Wedding (2)" }), tmdb)?.number).toBe(23);
    expect(splitDouble(ask, hint({ name: "Home Part 3" }), tmdb)?.number).toBe(23);
    expect(splitDouble(ask, hint({ name: "Aflevering Deel 2" }), tmdb)?.number).toBe(23);
  });

  test("not when the server has more episodes than that, or the name says nothing", () => {
    expect(splitDouble({ season: 4, number: 24 }, hint({ seasonCount: 26 }), tmdb)).toBeNull();
    expect(splitDouble({ season: 4, number: 24 }, hint(), tmdb)).toBeNull();
    // Further past the end than one.
    expect(splitDouble({ season: 4, number: 26 }, hint({ name: "X (2)" }), tmdb)).toBeNull();
  });

  test("an episode TMDB has is never remapped", () => {
    expect(rematchEpisode({ season: 4, number: 5 }, hint({ seasonCount: 24 }), tmdb)).toBeNull();
  });
});

describe("specials", () => {
  test("by the day it aired, else by its name", () => {
    const byDay = rematchEpisode({ season: 9, number: 1 }, hint({ airDate: "1999-12-24" }), tmdb);
    expect(byDay).toMatchObject({ season: 0, number: 1 });
    const byName = rematchEpisode(
      { season: 6, number: 3 },
      hint({ name: "The holiday special" }),
      tmdb,
    );
    expect(byName).toMatchObject({ season: 0, number: 1 });
    expect(rematchEpisode({ season: 6, number: 3 }, hint({ name: "Another" }), tmdb)).toBeNull();
  });
});

describe("a revival under another show", () => {
  test("matched by air day, only on one clear hit", () => {
    const two = [ep(1, 1, "2019-09-13"), ep(1, 2, "2019-09-13")];
    expect(inRevival(hint({ airDate: "2019-09-13" }), two)).toBeNull();
    expect(inRevival(hint({ airDate: "2019-09-14" }), two)).toBeNull();
    expect(inRevival(hint({ airDate: "2019-09-13" }), [ep(1, 1, "2019-09-13")])?.number).toBe(1);
    // Specials are not episodes of the revival.
    expect(inRevival(hint({ airDate: "1999-12-24" }), tmdb)).toBeNull();
  });
});

describe("episode names settle numbering", () => {
  const friends = [
    ep(6, 22, null, ["The One with the Ring"]),
    ep(6, 23, null, ["The One with the Proposal"]),
    ep(6, 24, null, ["The One with the Wedding"]),
  ];

  test("the settled name drops a part marker, accents and punctuation", () => {
    expect(settleName("The One with the Proposal (1)")).toBe("the one with the proposal");
    expect(settleName("Café: Part 2")).toBe("cafe");
    expect(settleName("Pt. 2")).toBeNull();
    expect(settleName("Aflevering 3")).toBeNull();
    expect(settleName("s22e01")).toBeNull();
    expect(settleName("")).toBeNull();
  });

  test("part markers are read as numbers, in digits, words and Roman numerals", () => {
    for (const [name, part] of [
      ["Pilot (1)", 1],
      ["Pilot (Part Two)", 2],
      ["Pilot Part 2", 2],
      ["Pilot, Pt. 2", 2],
      ["Pilot Deel 2", 2],
      ["Pilot (II)", 2],
      ["Pilot Part III", 3],
      ["Pilot", null],
    ] as const) {
      expect(settledName(name)).toEqual({ base: "pilot", part });
    }
  });

  test("a part never moves to a sibling with another part number", () => {
    const pilot = [ep(1, 1, null, ["Pilot (1)"]), ep(1, 2, null, ["Pilot (Part Two)"])];
    // The server's Pilot (2) is at TMDB's number of the first part: it moves to the second.
    expect(byName({ season: 1, number: 1 }, hint({ name: "Pilot (2)" }), pilot)?.number).toBe(2);
    // Its own number holds the same part: it stays.
    expect(byName({ season: 1, number: 2 }, hint({ name: "Pilot (2)" }), pilot)).toBeNull();
    // Only the first part exists in TMDB: the second has nowhere to go.
    expect(
      byName({ season: 1, number: 5 }, hint({ name: "Pilot (2)" }), [pilot[0] as never]),
    ).toBeNull();
  });

  test("two server parts of one TMDB episode both map to it", () => {
    const eps = [friends[0], friends[1]] as TmdbEpisode[];
    for (const [n, name] of [
      [24, "The One with the Proposal (1)"],
      [25, "The One with the Proposal (2)"],
    ] as const) {
      expect(byName({ season: 6, number: n }, hint({ name }), eps)?.number).toBe(23);
    }
  });

  test("a number whose name differs moves to the one episode with that name", () => {
    const hit = byName(
      { season: 6, number: 22 },
      hint({ name: "The One with the Wedding" }),
      friends,
    );
    expect(hit?.number).toBe(24);
  });

  test("a number match whose name agrees, or a missing or generic name, stays", () => {
    expect(
      byName({ season: 6, number: 23 }, hint({ name: "The One with the Proposal" }), friends),
    ).toBeNull();
    expect(byName({ season: 6, number: 23 }, hint({ name: "Episode 24" }), friends)).toBeNull();
    expect(byName({ season: 6, number: 23 }, hint({ name: "" }), friends)).toBeNull();
    // TMDB has no name there: nothing to disagree with.
    expect(
      byName({ season: 6, number: 5 }, hint({ name: "Unknown" }), [ep(6, 5, null)]),
    ).toBeNull();
  });

  test("a season TMDB does not have, or two episodes with the name, settle nothing", () => {
    expect(
      byName({ season: 9, number: 1 }, hint({ name: "The One with the Ring" }), friends),
    ).toBeNull();
    const twice = [...friends, ep(6, 25, null, ["The One with the Ring"])];
    expect(
      byName({ season: 6, number: 30 }, hint({ name: "The One with the Ring" }), twice),
    ).toBeNull();
  });

  test("a revival's episode by name when every air day is the same", () => {
    const sameDay = (n: number, name: string) => ep(3, n, "2024-06-23", [name]);
    const show = [sameDay(1, "Bruk Up"), sameDay(2, "Mango"), sameDay(3, "Bruk Up Again")];
    const h = hint({ name: "Bruk Up", airDate: "2024-06-23" });
    expect(inRevival(h, show)).toBeNull();
    expect(inRevivalByName(h, show)?.number).toBe(1);
    expect(inRevivalByName(hint({ name: "Episode 2" }), show)).toBeNull();
    expect(inRevivalByName(h, [...show, ep(4, 1, "2024-06-23", ["Bruk Up"])])).toBeNull();
  });
});
