import { describe, expect, test } from "vitest";
import { matchEpisodes } from "./episodes.ts";
import { csvPreview, guessMapping, parseGeneric } from "./generic.ts";
import { applyMatches, episodeAnswerKey, episodeAsks, knownMatches } from "./matched.ts";
import { netflixProfiles, parseNetflix, splitNetflixTitle } from "./netflix.ts";
import { parseOwnExport } from "./own.ts";
import { cleanShowName, parseTvTime } from "./tvtime.ts";
import { dayOrder, parseDay, parseMoment } from "./when.ts";

const at = (iso: string) => Date.parse(iso);

describe("dates the way exports write them", () => {
  test("moments: a date and time in UTC, ISO, and epoch seconds, milliseconds or microseconds", () => {
    expect(parseMoment("2021-01-01 18:33:17")).toBe(at("2021-01-01T18:33:17Z"));
    expect(parseMoment("2021-01-01T18:33:17+02:00")).toBe(at("2021-01-01T16:33:17Z"));
    expect(parseMoment("1.615156952e+09")).toBe(1_615_156_952_000);
    expect(parseMoment("1615156952000")).toBe(1_615_156_952_000);
    expect(parseMoment("1.518385944e+15")).toBe(1_518_385_944_000);
    expect(parseMoment("2021-01-01")).toBe(at("2021-01-01T12:00:00Z"));
    expect(parseMoment("51727513-11-13 21:26:40")).toBeNull();
    expect(parseMoment("0")).toBeNull();
    expect(parseMoment("yesterday")).toBeNull();
  });

  test("local days: the order is read from the whole column", () => {
    expect(dayOrder(["1/2/24", "23/01/2024"])).toBe("dmy");
    expect(dayOrder(["1/2/24", "1/23/24"])).toBe("mdy");
    expect(dayOrder(["1/2/24"])).toBe("mdy");
    expect(parseDay("1/23/24", "mdy")).toBe(at("2024-01-23T12:00:00Z"));
    expect(parseDay("23.01.2024", "dmy")).toBe(at("2024-01-23T12:00:00Z"));
    expect(parseDay("31/02/2024", "dmy")).toBeNull();
    expect(parseDay("2024-01-23")).toBe(at("2024-01-23T12:00:00Z"));
  });
});

describe("finding episodes", () => {
  const known = [
    // A special literally named "Episode 1" must not win over episode 1 of the season asked.
    { id: 1, season: 0, number: 1, names: ["Episode 1"] },
    { id: 11, season: 1, number: 1, names: ["Pilot"] },
    { id: 12, season: 1, number: 2, names: ["Cat's in the Bag...", "Le chat est dans le sac"] },
    { id: 21, season: 2, number: 1, names: ["Seven Thirty-Seven"] },
    { id: 22, season: 2, number: 2, names: ["Grilled"] },
  ];

  test("by number, by name in the season or anywhere, and as a numbered name", () => {
    expect(
      matchEpisodes(
        [
          { season: 1, number: 2 },
          { season: 2, name: "grilled" },
          { season: 1, name: "Cats in the bag" },
          { season: 3, name: "Seven Thirty-Seven" },
          { season: 2, name: "Episode 1" },
          { season: 1, number: 9 },
          { season: 1, name: "Something else" },
        ],
        known,
      ),
    ).toEqual([12, 22, 12, 21, 21, null, null]);
  });
});

describe("TV Time", () => {
  const v2 = [
    "key,s_id,series_name,season_number,s_no,episode_number,ep_no,created_at,is_followed,is_for_later",
    "watch-episode-a,82066,Fringe,1,,1,,2020-05-23 10:26:29,,",
    "watch-episode-b,82066,Fringe,,1,,2,2020-05-24 10:00:00,,",
    "rewatch-episode-c,82066,Fringe,1,,1,,2022-01-01 20:00:00,,",
    "user-series-d,82066,Fringe,,,,,,true,false",
    "user-series-e,362250,Y: The Last Man,,,,,,false,true",
    "user-series-f,0,,,,,,,true,false",
  ].join("\n");
  const seen = [
    "updated_at,tv_show_name,episode_season_number,episode_number,episode_id,created_at",
    // The same first viewing as in v2, a day earlier: the earliest wins, and it is one viewing.
    "2020-05-22 10:26:29,Fringe,1,1,110413,2020-05-22 10:26:29",
    "2021-01-01 18:33:17,The Office (US),1,1,110413,2021-01-01 18:33:17",
  ].join("\n");
  const v1 = [
    "type,entity_type,series_name,series_id,season_number,episode_number,watch_date,movie_name,release_date,created_at,updated_at",
    "watch,movie,,,,,1.615156952e+09,Inception,2010-07-16,,",
    "follow,movie,,,,,,Dune,2021-09-15,,",
    "last-episode-watched,episode,Friends,79168,10,18,1.635084051e+09,,,,",
    "watch,episode,Dark,334824,2,2,1.609526000e+09,,,,",
  ].join("\n");

  test("series by TVDB ID or a cleaned-up name, first viewings once, rewatches extra", () => {
    const r = parseTvTime([
      { name: "tracking-prod-records-v2.csv", text: v2 },
      { name: "seen_episode.csv", text: seen },
      { name: "tracking-prod-records.csv", text: v1 },
    ]);
    expect(r.lookups).toEqual(
      expect.arrayContaining([
        { ref: "tvt:tvdb:82066", kind: "tv", tvdb: 82066, title: "Fringe", year: null },
        { ref: "tvt:name:the office us", kind: "tv", title: "The Office", year: null },
        { ref: "tvt:movie:inception:2010", kind: "movie", title: "Inception", year: 2010 },
      ]),
    );
    const fringe = r.events.filter((e) => e.ref === "tvt:tvdb:82066");
    expect(fringe.map((e) => [e.episode, e.watchedAt])).toEqual([
      [{ season: 1, number: 1 }, "2020-05-22T10:26:29.000Z"],
      [{ season: 1, number: 2 }, "2020-05-24T10:00:00.000Z"],
      [{ season: 1, number: 1 }, "2022-01-01T20:00:00.000Z"],
    ]);
    expect(r.events.find((e) => e.ref === "tvt:movie:inception:2010")?.episode).toBeUndefined();
    // "last-episode-watched" is a summary, not a viewing.
    expect(r.events.some((e) => e.ref.includes("79168"))).toBe(false);
    expect(r.watchlist.map((w) => w.ref).sort()).toEqual([
      "tvt:movie:dune:2021",
      "tvt:tvdb:362250",
      "tvt:tvdb:82066",
    ]);
    // The same file twice gives the same IDs.
    const again = parseTvTime([{ name: "tracking-prod-records-v2.csv", text: v2 }]);
    expect(again.events[1]?.id).toBe(parseTvTime([{ name: "x.csv", text: v2 }]).events[1]?.id);
  });

  test("names", () => {
    expect(cleanShowName("Doctor Who (2005)")).toEqual({ title: "Doctor Who", year: 2005 });
    expect(cleanShowName("The Office (US)")).toEqual({ title: "The Office", year: null });
  });
});

describe("Netflix", () => {
  test("titles split into the series and the episode, or a film", () => {
    expect(splitNetflixTitle("Breaking Bad: Season 1: Pilot")).toEqual({
      show: "Breaking Bad",
      episode: { season: 1, name: "Pilot" },
    });
    expect(
      splitNetflixTitle("Stranger Things: Stranger Things 4: Chapter One (Episode 1)"),
    ).toEqual({
      show: "Stranger Things: Stranger Things 4: Chapter One (Episode 1)",
      episode: null,
    });
    expect(splitNetflixTitle("Dark: Season 2: Lost and Found (Episode 2)")).toEqual({
      show: "Dark",
      episode: { season: 2, number: 2, name: "Lost and Found" },
    });
    expect(splitNetflixTitle("Baby Reindeer: Limited Series: Episode 1")).toEqual({
      show: "Baby Reindeer",
      episode: { season: 1, name: "Episode 1" },
    });
    expect(splitNetflixTitle("Mission: Impossible")).toEqual({
      show: "Mission: Impossible",
      episode: null,
    });
  });

  test("the per-profile history: local dates, the first viewing of each", () => {
    const text = [
      "Title,Date",
      '"Breaking Bad: Season 1: Pilot","23/01/2024"',
      '"Breaking Bad: Season 1: Pilot","2/01/2024"',
      '"Glass Onion: A Knives Out Mystery","5/02/2024"',
    ].join("\n");
    const r = parseNetflix([{ name: "NetflixViewingHistory.csv", text }]);
    expect(r.lookups.map((l) => [l.kind, l.title])).toEqual([
      ["tv", "Breaking Bad"],
      ["movie", "Glass Onion: A Knives Out Mystery"],
    ]);
    expect(r.events.map((e) => [e.watchedAt, e.precision])).toEqual([
      ["2024-01-02T12:00:00.000Z", "day"],
      ["2024-02-05T12:00:00.000Z", "day"],
    ]);
  });

  test("the full activity: one profile, no trailers or short sessions", () => {
    const text = [
      "Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type",
      "Rowan,2024-01-23 20:15:00,00:45:12,,Dark: Season 1: Secrets (Episode 1),,TV",
      "Rowan,2024-01-23 20:10:00,00:01:00,,Dark: Season 1: Secrets (Episode 1),TRAILER,TV",
      "Rowan,2024-01-24 20:10:00,00:02:00,,Dark: Season 1: Lies (Episode 2),,TV",
      "Kids,2024-01-23 10:00:00,00:30:00,,Bluey: Season 1: Magic Xylophone (Episode 1),,TV",
    ].join("\n");
    const files = [{ name: "ViewingActivity.csv", text }];
    expect(netflixProfiles(files)).toEqual(["Rowan", "Kids"]);
    const r = parseNetflix(files, { profile: "Rowan" });
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({
      watchedAt: "2024-01-23T20:15:00.000Z",
      precision: "exact",
      episode: { season: 1, number: 1, name: "Secrets" },
    });
  });
});

describe("any CSV", () => {
  const text = [
    "Name,Year,Type,Season,Episode,Watched Date,My Rating,IMDb ID",
    "Dune,2021,movie,,,2024-03-01,8,tt1160419",
    "Severance,2022,tv,1,3,2024-03-02,,",
    "Severance,2022,tv,,,,9,",
    "Unknown thing,,,,,,,",
  ].join("\n");

  test("a guess from the column names, and the rows read with it", () => {
    const { columns } = csvPreview(text);
    const map = guessMapping(columns, text);
    expect(map.columns).toEqual({
      title: "Name",
      year: "Year",
      kind: "Type",
      imdb: "IMDb ID",
      season: "Season",
      episode: "Episode",
      date: "Watched Date",
      rating: "My Rating",
    });
    expect(map.ratingScale).toBe(10);
    const r = parseGeneric(text, map);
    expect(r.lookups.map((l) => l.ref)).toEqual(["csv:imdb:tt1160419", "csv:tv:severance:2022"]);
    expect(r.events.map((e) => [e.ref, e.episode ?? null])).toEqual([
      ["csv:imdb:tt1160419", null],
      ["csv:tv:severance:2022", { season: 1, number: 3 }],
    ]);
    expect(r.ratings.map((x) => [x.ref, x.rating])).toEqual([
      ["csv:imdb:tt1160419", 4],
      ["csv:tv:severance:2022", 4.5],
    ]);
    expect(r.skipped.unknownKind).toBe(1);
  });

  test("a watchlist of films with TMDB IDs needs no lookup", () => {
    const list = "tmdb,title\n603,The Matrix\n";
    const r = parseGeneric(list, {
      columns: { tmdb: "tmdb", title: "title" },
      rows: "watchlist",
      kind: "movie",
      ratingScale: 10,
    });
    expect(knownMatches(r.lookups)).toEqual(new Map([["csv:movie:tmdb:603", "movie:603"]]));
    expect(r.watchlist).toHaveLength(1);
  });
});

describe("matched episodes", () => {
  test("the questions per series, and viewings only where the episode was found", () => {
    const pending = parseTvTime([
      {
        name: "v2.csv",
        text: "key,s_id,series_name,season_number,episode_number,created_at\nwatch-episode-a,1,A,1,1,2020-01-01 10:00:00\nwatch-episode-b,1,A,1,2,2020-01-02 10:00:00\n",
      },
    ]);
    const matches = new Map([["tvt:tvdb:1", "tv:100"]]);
    const asks = episodeAsks(pending, matches);
    expect(asks.get("tv:100")).toEqual([
      { season: 1, number: 1 },
      { season: 1, number: 2 },
    ]);
    const answers = new Map([[episodeAnswerKey("tv:100", { season: 1, number: 1 }), 555]]);
    const r = applyMatches(pending, matches, answers);
    expect(r.events.map((e) => [e.titleKey, e.episodeId])).toEqual([["tv:100", 555]]);
    expect(r.unmatchedEpisodes).toBe(1);
  });
});

describe("our own export", () => {
  test("viewings keep their IDs; deleted ones, other formats and bad keys stay out", () => {
    const file = {
      format: "dimfall-export",
      version: 1,
      watchEvents: [
        {
          id: "0190f0a0-0000-7000-8000-000000000001",
          titleKey: "tv:1399",
          episodeId: 63056,
          watchedAt: 1_700_000_000_000,
          precision: "exact",
          deletedAt: null,
        },
        { id: "x", titleKey: "tv:1399", episodeId: 1, watchedAt: null, deletedAt: 5 },
        { id: "y", titleKey: "nonsense", episodeId: null, watchedAt: null, deletedAt: null },
      ],
      opinions: [{ target: "tv:1399", titleKey: "tv:1399", ratingHalves: 9, ratingAt: 1 }],
      titles: [
        { titleKey: "movie:603", manualStatus: "want", manualStatusAt: 2, deletedAt: null },
        { titleKey: "movie:604", manualStatus: null },
      ],
    };
    const r = parseOwnExport(file);
    expect(r.events).toEqual([
      {
        id: "0190f0a0-0000-7000-8000-000000000001",
        titleKey: "tv:1399",
        episodeId: 63056,
        watchedAt: new Date(1_700_000_000_000).toISOString(),
        precision: "exact",
      },
    ]);
    expect(r.skipped.noId).toBe(1);
    expect(r.ratings).toEqual([
      { target: "tv:1399", titleKey: "tv:1399", rating: 4.5, at: new Date(1).toISOString() },
    ]);
    expect(r.watchlist.map((w) => w.titleKey)).toEqual(["movie:603"]);
    expect(parseOwnExport({ format: "other" }).events).toEqual([]);
  });
});
