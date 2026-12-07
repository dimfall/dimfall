import { describe, expect, test } from "vitest";
import { applyMatches, episodeAnswerKey, episodeAsks, knownMatches } from "./matched.ts";
import { isSimklExport, parseSimkl } from "./simkl.ts";

/**
 * The fixture is reconstructed from the documented shape of Simkl's `GET /sync/all-items`
 * (api.simkl.org, with `extended=full&episode_watched_at=yes`); Simkl publishes no sample of its
 * backup file. Titles and IDs are the examples of that documentation, the rest is made up.
 */
const backup = {
  shows: [
    {
      added_to_watchlist_at: "2021-02-01T10:00:00Z",
      last_watched_at: "2021-03-02T20:00:00Z",
      user_rated_at: "2021-03-03T08:00:00Z",
      user_rating: 9,
      status: "watching",
      last_watched: "S01E02",
      next_to_watch: "S01E03",
      watched_episodes_count: 2,
      total_episodes_count: 3,
      not_aired_episodes_count: 0,
      show: {
        title: "The Walking Dead",
        year: 2010,
        ids: {
          simkl: 2090,
          slug: "the-walking-dead",
          imdb: "tt1520211",
          tvdb: "153021",
          tmdb: "1402",
        },
      },
      seasons: [
        {
          number: 1,
          episodes: [
            { number: 1, watched_at: "2021-03-01T20:00:00Z" },
            { number: 2, watched_at: "2021-03-02T20:00:00Z" },
          ],
        },
      ],
    },
    {
      added_to_watchlist_at: "2018-02-24T23:55:13Z",
      last_watched_at: null,
      user_rated_at: null,
      user_rating: null,
      status: "plantowatch",
      show: { title: "Charmed", year: 1998, ids: { simkl: 297, imdb: "tt0158552", tvdb: "70626" } },
    },
    {
      status: "dropped",
      user_rating: null,
      show: { title: "Dropped Show", year: 2015, ids: { simkl: 5, tvdb: "5" } },
    },
  ],
  anime: [
    {
      status: "completed",
      user_rating: 10,
      user_rated_at: "2022-01-01T00:00:00Z",
      anime_type: "tv",
      show: { title: "Cowboy Bebop", year: 1998, ids: { simkl: 37089, mal: "1", anidb: "23" } },
      seasons: [
        {
          number: 1,
          episodes: [
            { number: 1, watched_at: "2022-01-01T00:00:00Z", tvdb: { season: 1, episode: 1 } },
          ],
        },
        // No season to put it in: counted, not guessed.
        { episodes: [{ number: 3, watched_at: "2022-01-03T00:00:00Z" }] },
      ],
    },
    {
      status: "completed",
      anime_type: "movie",
      last_watched_at: "2020-05-05T12:00:00Z",
      show: { title: "Cowboy Bebop: The Movie", year: 2001, ids: { simkl: 37090, mal: "5" } },
    },
  ],
  movies: [
    {
      status: "completed",
      last_watched_at: "2020-01-02T21:30:00Z",
      user_rating: 7,
      user_rated_at: "2020-01-02T22:00:00Z",
      movie: {
        title: "Pulp Fiction",
        year: 1994,
        ids: { simkl: 54130, imdb: "tt0110912", tmdb: "680" },
      },
    },
    {
      status: "completed",
      last_watched_at: null,
      movie: { title: "Undated Film", year: 2001, ids: { simkl: 1, imdb: "tt0000001" } },
    },
    {
      status: "plantowatch",
      added_to_watchlist_at: "2023-04-01T00:00:00Z",
      movie: { title: "Heat", year: 1995, ids: { simkl: 2 } },
    },
    { status: "dropped", movie: { title: "Skipped", year: 2000, ids: { simkl: 3 } } },
    { status: "completed", movie: { ids: {} } },
  ],
};
const file = (json: unknown) => [{ name: "simkl-backup.json", json }];

describe("Simkl backup", () => {
  test("recognises the lists at the top or one level down, and nothing else", () => {
    expect(isSimklExport(backup)).toBe(true);
    expect(isSimklExport({ data: backup })).toBe(true);
    expect(isSimklExport([{ shows: [] }])).toBe(false);
    expect(isSimklExport({ user: { name: "x" } })).toBe(false);
    expect(isSimklExport(null)).toBe(false);
    expect(parseSimkl(file({ user: { name: "x" } })).lookups).toEqual([]);
  });

  test("episodes are viewings on their day, anime use Simkl's TVDB mapping", () => {
    const r = parseSimkl(file(backup));
    const walking = r.events.filter((e) => e.ref === "simkl:2090");
    expect(walking.map((e) => [e.episode, e.watchedAt, e.precision])).toEqual([
      [{ season: 1, number: 1 }, "2021-03-01T20:00:00.000Z", "exact"],
      [{ season: 1, number: 2 }, "2021-03-02T20:00:00.000Z", "exact"],
    ]);
    // Bebop: episode 1 by the mapping; episode 3 sits in a season without a number.
    const bebop = r.events.filter((e) => e.ref === "simkl:37089");
    expect(bebop.map((e) => e.episode)).toEqual([{ season: 1, number: 1 }]);
    expect(r.skipped.unknownKind).toBe(1);
  });

  test("films: dated, undated, and anime films as films; dropped and unnamed are left out", () => {
    const r = parseSimkl(file(backup));
    const films = r.events.filter((e) => !e.episode);
    expect(films.map((e) => [e.ref, e.watchedAt, e.precision])).toEqual([
      ["simkl:54130", "2020-01-02T21:30:00.000Z", "exact"],
      ["simkl:1", null, "unknown"],
      ["simkl:37090", "2020-05-05T12:00:00.000Z", "exact"],
    ]);
    expect(r.lookups.find((l) => l.ref === "simkl:37090")).toMatchObject({ kind: "movie" });
    expect(r.lookups.some((l) => l.title === "Skipped" || l.title === "Dropped Show")).toBe(false);
    expect(r.skipped.noId).toBe(1);
  });

  test("ratings 1 to 10 become half stars, with the day they were given", () => {
    const r = parseSimkl(file(backup));
    expect(r.ratings).toEqual([
      { ref: "simkl:2090", rating: 4.5, at: "2021-03-03T08:00:00.000Z" },
      { ref: "simkl:54130", rating: 3.5, at: "2020-01-02T22:00:00.000Z" },
      { ref: "simkl:37089", rating: 5, at: "2022-01-01T00:00:00.000Z" },
    ]);
    const bad = parseSimkl(
      file({
        movies: [
          { user_rating: 0, movie: { title: "A", ids: {} } },
          { user_rating: 11, movie: { title: "B", ids: {} } },
          { user_rating: 5.5, movie: { title: "C", ids: {} } },
        ],
      }),
    );
    expect(bad.ratings).toEqual([]);
  });

  test("plan to watch is the watchlist, dated by when it was added", () => {
    const r = parseSimkl(file(backup));
    expect(r.watchlist).toEqual([
      { ref: "simkl:297", at: "2018-02-24T23:55:13.000Z" },
      { ref: "simkl:2", at: "2023-04-01T00:00:00.000Z" },
    ]);
  });

  test("lookups carry every ID the file has; a TMDB ID needs no search", () => {
    const r = parseSimkl(file(backup));
    expect(r.lookups.find((l) => l.ref === "simkl:2090")).toEqual({
      ref: "simkl:2090",
      kind: "tv",
      tmdb: 1402,
      imdb: "tt1520211",
      tvdb: 153021,
      title: "The Walking Dead",
      year: 2010,
    });
    expect(r.lookups.find((l) => l.ref === "simkl:37089")).toEqual({
      ref: "simkl:37089",
      kind: "tv",
      title: "Cowboy Bebop",
      year: 1998,
    });
    expect([...knownMatches(r.lookups)]).toEqual([
      ["simkl:2090", "tv:1402"],
      ["simkl:54130", "movie:680"],
    ]);
  });

  test("applied to matches it gives the same result as a Trakt export", () => {
    const r = parseSimkl(file(backup));
    const matches = new Map<string, string | null>([
      ["simkl:2090", "tv:1402"],
      ["simkl:54130", "movie:680"],
      ["simkl:37089", "tv:30991"],
    ]);
    const asks = episodeAsks(r, matches);
    expect([...asks.keys()].sort()).toEqual(["tv:1402", "tv:30991"]);
    const answers = new Map<string, number | null>([
      [episodeAnswerKey("tv:1402", { season: 1, number: 1 }), 11],
      [episodeAnswerKey("tv:1402", { season: 1, number: 2 }), 12],
      [episodeAnswerKey("tv:30991", { season: 1, number: 1 }), null],
    ]);
    const a = applyMatches(r, matches, answers);
    expect(a.events.map((e) => [e.titleKey, e.episodeId])).toEqual([
      ["tv:1402", 11],
      ["tv:1402", 12],
      ["movie:680", null],
    ]);
    expect(a.unmatchedEpisodes).toBe(1);
    expect(a.ratings.map((x) => x.target)).toEqual(["tv:1402", "movie:680", "tv:30991"]);
    // Everything without a match is counted, not recorded.
    expect(a.unmatched).toBe(r.lookups.length - 3);
  });

  test("the same file twice makes the same IDs, and rewatch sessions are not extra viewings", () => {
    const a = parseSimkl(file(backup));
    const b = parseSimkl([...file(backup), ...file(backup)]);
    expect(b.events.map((e) => e.id)).toEqual(a.events.map((e) => e.id));
    const withRewatch = parseSimkl(
      file({
        shows: [
          ...backup.shows,
          { ...backup.shows[0], is_rewatch: true, rewatch_id: 1, rewatch_status: "active" },
        ],
      }),
    );
    expect(withRewatch.events).toHaveLength(2);
  });

  test("malformed and partial files: bad entries are counted, the rest goes on", () => {
    const r = parseSimkl(
      file({
        shows: [
          "nonsense",
          42,
          {
            status: "watching",
            show: { title: "Odd Dates", ids: { simkl: 9 } },
            seasons: [
              {
                number: 1,
                episodes: [{ number: 1, watched_at: "soon" }, { number: 2 }, { number: "x" }],
              },
            ],
          },
        ],
        movies: [
          {
            status: "completed",
            last_watched_at: "yesterday",
            movie: { title: "M", ids: { simkl: 10 } },
          },
        ],
      }),
    );
    expect(r.skipped.unknownKind).toBe(3);
    expect(r.skipped.badDate).toBe(2);
    // The undated episode and the film (completed, date unreadable) come in undated.
    expect(r.events.map((e) => [e.ref, e.watchedAt])).toEqual([
      ["simkl:9", null],
      ["simkl:10", null],
    ]);
  });

  test("a title with only a name is matched by name and year", () => {
    const r = parseSimkl(
      file({ movies: [{ status: "completed", movie: { title: "Alien", year: 1979, ids: {} } }] }),
    );
    expect(r.lookups).toEqual([
      { ref: "simkl:alien:1979:movie", kind: "movie", title: "Alien", year: 1979 },
    ]);
  });
});
