import { describe, expect, test } from "vitest";
import { parseShare } from "./share.ts";
import { UUID_V7, uuidv7, uuidv7Time } from "./tracking/uuid.ts";

describe("parseShare", () => {
  test("TMDB links open the title", () => {
    expect(parseShare({ url: "https://www.themoviedb.org/tv/1399-game-of-thrones" })).toEqual({
      type: "title",
      key: "tv:1399",
    });
    expect(
      parseShare({ url: "https://www.themoviedb.org/movie/603-the-matrix?language=nl" }),
    ).toEqual({ type: "title", key: "movie:603" });
  });

  test("IMDb links (desktop and mobile) give the IMDb ID", () => {
    expect(parseShare({ url: "https://www.imdb.com/title/tt0133093/" })).toEqual({
      type: "imdb",
      imdbId: "tt0133093",
    });
    expect(parseShare({ url: "https://m.imdb.com/title/tt0944947/?ref_=x" })).toEqual({
      type: "imdb",
      imdbId: "tt0944947",
    });
  });

  test("Letterboxd, Trakt and JustWatch become a search with kind and year where known", () => {
    expect(parseShare({ url: "https://letterboxd.com/film/the-matrix/" })).toEqual({
      type: "search",
      query: "the matrix",
      kind: "movie",
    });
    expect(parseShare({ url: "https://trakt.tv/shows/the-lantern-keepers-2021" })).toEqual({
      type: "search",
      query: "the lantern keepers",
      kind: "tv",
      year: 2021,
    });
    expect(parseShare({ url: "https://trakt.tv/movies/northbound-2019/summary" })).toEqual({
      type: "search",
      query: "northbound",
      kind: "movie",
      year: 2019,
    });
    expect(parseShare({ url: "https://www.justwatch.com/be/serie/the-lantern-keepers" })).toEqual({
      type: "search",
      query: "the lantern keepers",
      kind: "tv",
    });
    expect(parseShare({ url: "https://www.justwatch.com/us/movie/northbound" })).toEqual({
      type: "search",
      query: "northbound",
      kind: "movie",
    });
  });

  test("titles that start with a number or contain 'trailer' survive", () => {
    expect(parseShare({ url: "https://trakt.tv/movies/1917-2019" })).toEqual({
      type: "search",
      query: "1917",
      kind: "movie",
      year: 2019,
    });
    expect(parseShare({ url: "https://letterboxd.com/film/2001-a-space-odyssey/" })).toEqual({
      type: "search",
      query: "2001 a space odyssey",
      kind: "movie",
    });
    expect(parseShare({ url: "https://letterboxd.com/film/dune-2021/" })).toEqual({
      type: "search",
      query: "dune",
      kind: "movie",
      year: 2021,
    });
    expect(parseShare({ title: "Trailer Park Boys" })).toEqual({
      type: "search",
      query: "Trailer Park Boys",
    });
    expect(parseShare({ title: "Northbound Official Teaser" })).toEqual({
      type: "search",
      query: "Northbound",
    });
    expect(parseShare({ url: "https://letterboxd.com/film/%E0%A4%A/" })).toMatchObject({
      type: "search",
    });
  });

  test("a link inside shared text is found", () => {
    expect(
      parseShare({ text: "Kijk dit eens! https://www.imdb.com/title/tt0133093/ echt goed" }),
    ).toEqual({ type: "imdb", imdbId: "tt0133093" });
  });

  test("Netflix and YouTube fall back to the shared title, cleaned", () => {
    expect(
      parseShare({
        url: "https://www.netflix.com/title/80057281",
        title: "Stranger Things | Netflix Official Site",
      }),
    ).toEqual({
      type: "search",
      query: "Stranger Things",
    });
    expect(
      parseShare({ url: "https://youtu.be/abc", title: "Northbound - Official Trailer (2019)" }),
    ).toEqual({ type: "search", query: "Northbound" });
  });

  test("a hostile shared title stays fast", () => {
    const started = performance.now();
    parseShare({ title: `${" ".repeat(50_000)}x` });
    parseShare({ title: `${"-imdb".repeat(20_000)}\nx` });
    parseShare({ title: `a${" ".repeat(50_000)}official` });
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("plain text is a search; nothing usable is none", () => {
    expect(parseShare({ text: "The Lantern Keepers" })).toEqual({
      type: "search",
      query: "The Lantern Keepers",
    });
    expect(parseShare({})).toEqual({ type: "none" });
    expect(parseShare({ url: "not a url" })).toEqual({ type: "none" });
  });
});

describe("uuidv7", () => {
  test("format, embedded time, and order", () => {
    const a = uuidv7(1_760_000_000_000);
    const b = uuidv7(1_760_000_000_001);
    expect(a).toMatch(UUID_V7);
    expect(uuidv7Time(a)).toBe(1_760_000_000_000);
    expect(a < b).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => uuidv7())).size).toBe(1000);
  });
});
