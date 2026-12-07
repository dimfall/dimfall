import { describe, expect, test } from "vitest";
import { parseCsv } from "./csv.ts";
import { parseImdb } from "./imdb.ts";
import { parseLetterboxd } from "./letterboxd.ts";
import { applyMatches } from "./matched.ts";

describe("CSV", () => {
  test("headers become keys; quotes, commas and line breaks inside quotes, CRLF, a BOM", () => {
    const text =
      '﻿Name,Year,Note\r\n"Hello, World",1999,"He said ""hi""\nthen left"\r\nPlain,2000,\r\n';
    expect(parseCsv(text)).toEqual([
      { Name: "Hello, World", Year: "1999", Note: 'He said "hi"\nthen left' },
      { Name: "Plain", Year: "2000", Note: "" },
    ]);
  });

  test("empty input, a header only, and blank lines", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("A,B\n")).toEqual([]);
    expect(parseCsv("A,B\n\n1,2\n\n")).toEqual([{ A: "1", B: "2" }]);
  });
});

const lb = (name: string, text: string) => ({ name, text });

describe("Letterboxd", () => {
  const diary = lb(
    "letterboxd-export/diary.csv",
    [
      "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date",
      "2021-03-01,The Matrix,1999,https://boxd.it/aaa,4.5,,,2021-02-27",
      "2022-05-01,The Matrix,1999,https://boxd.it/bbb,5,Yes,,2022-05-01",
    ].join("\n"),
  );
  const watched = lb(
    "watched.csv",
    [
      "Date,Name,Year,Letterboxd URI",
      "2020-01-01,The Matrix,1999,https://boxd.it/m",
      "2020-01-02,Alien,1979,https://boxd.it/n",
    ].join("\n"),
  );

  test("each diary entry is a viewing on its watched day; a rewatch is another", () => {
    const r = parseLetterboxd([diary]);
    expect(r.events.map((e) => e.watchedAt)).toEqual([
      "2021-02-27T12:00:00.000Z",
      "2022-05-01T12:00:00.000Z",
    ]);
    expect(r.lookups).toEqual([
      { ref: "lb:the matrix:1999", title: "The Matrix", year: 1999, kind: "movie" },
    ]);
    expect(new Set(r.events.map((e) => e.id)).size).toBe(2);
  });

  test("watched.csv fills in what the diary does not have, with the day it was logged", () => {
    const r = parseLetterboxd([diary, watched]);
    // The Matrix is in the diary, so watched.csv adds only Alien.
    expect(r.events).toHaveLength(3);
    expect(r.events.at(-1)).toMatchObject({
      ref: "lb:alien:1979",
      watchedAt: "2020-01-02T12:00:00.000Z",
    });
    expect(r.lookups.map((l) => l.title)).toEqual(["The Matrix", "Alien"]);
  });

  test("ratings in half stars, and the watchlist", () => {
    const r = parseLetterboxd([
      lb(
        "ratings.csv",
        "Date,Name,Year,Letterboxd URI,Rating\n2021-01-01,Alien,1979,u,3.5\n2021-01-02,Bad,2000,u,6\n2021-01-03,Odd,2000,u,3.3",
      ),
      lb("watchlist.csv", "Date,Name,Year,Letterboxd URI\n2021-06-01,Heat,1995,u"),
    ]);
    expect(r.ratings).toEqual([
      { ref: "lb:alien:1979", rating: 3.5, at: "2021-01-01T12:00:00.000Z" },
    ]);
    expect(r.watchlist).toEqual([{ ref: "lb:heat:1995", at: "2021-06-01T12:00:00.000Z" }]);
  });

  test("two films with the same name and different years are two lookups", () => {
    const r = parseLetterboxd([
      lb(
        "watched.csv",
        "Date,Name,Year,Letterboxd URI\n2020-01-01,Crash,1996,a\n2020-01-02,Crash,2004,b",
      ),
    ]);
    expect(r.lookups.map((l) => l.year)).toEqual([1996, 2004]);
  });

  test("an entry without a day is counted; files are found by name in a folder; nothing is an empty result", () => {
    const r = parseLetterboxd([lb("x/diary.csv", "Date,Name,Year,Letterboxd URI\n,Alien,1979,a")]);
    expect(r.events).toEqual([]);
    expect(r.skipped.badDate).toBe(1);
    expect(parseLetterboxd([]).lookups).toEqual([]);
  });
});

describe("IMDb", () => {
  const ratings = lb(
    "ratings.csv",
    [
      "Const,Your Rating,Date Rated,Title,URL,Title Type,IMDb Rating,Runtime (mins),Year",
      "tt0133093,9,2021-03-01,The Matrix,u,Movie,8.7,136,1999",
      "tt0944947,10,2021-04-01,Game of Thrones,u,TV Series,9.2,57,2011",
      "tt1480055,8,2021-04-02,Winter Is Coming,u,TV Episode,9,62,2011",
      "tt0000001,7,2021-05-01,Short thing,u,Short,6,5,1894",
    ].join("\n"),
  );

  test("a rated film is seen on the day it was rated; a series is only rated; episodes are left out", () => {
    const r = parseImdb([ratings]);
    expect(r.lookups).toEqual([
      { ref: "tt0133093", imdb: "tt0133093", kind: "movie" },
      { ref: "tt0944947", imdb: "tt0944947", kind: "tv" },
      { ref: "tt0000001", imdb: "tt0000001", kind: "movie" },
    ]);
    expect(r.ratings.map((x) => [x.ref, x.rating])).toEqual([
      ["tt0133093", 4.5],
      ["tt0944947", 5],
      ["tt0000001", 3.5],
    ]);
    expect(r.events.map((e) => e.ref)).toEqual(["tt0133093", "tt0000001"]);
    expect(r.events[0]).toMatchObject({
      watchedAt: "2021-03-01T12:00:00.000Z",
      precision: "day",
    });
    expect(r.skipped.unknownKind).toBe(1);
  });

  test("a watchlist export: titles to want, no viewings", () => {
    const r = parseImdb([
      lb(
        "watchlist.csv",
        "Position,Const,Created,Modified,Description,Title,URL,Title Type,Year\n1,tt0133093,2021-02-02,x,,The Matrix,u,Movie,1999\n2,tt0944947,2021-02-03,x,,GoT,u,TV Series,2011",
      ),
    ]);
    expect(r.events).toEqual([]);
    expect(r.watchlist.map((w) => w.ref)).toEqual(["tt0133093", "tt0944947"]);
  });

  test("rows without an IMDb ID are counted; files that are not IMDb exports are ignored", () => {
    const r = parseImdb([
      lb("ratings.csv", "Const,Your Rating,Date Rated,Title Type\nnope,5,2021-01-01,Movie"),
      lb("other.csv", "A,B\n1,2"),
    ]);
    expect(r.skipped.noId).toBe(1);
    expect(r.lookups).toEqual([]);
  });
});

describe("applying the matches", () => {
  test("what was found is recorded under its title; what was not is counted", () => {
    const pending = parseLetterboxd([
      lb(
        "diary.csv",
        "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2021-03-01,The Matrix,1999,a,4,,,2021-03-01\n2021-03-02,Nothing Real,2001,b,3,,,2021-03-02",
      ),
      lb("ratings.csv", "Date,Name,Year,Letterboxd URI,Rating\n2021-03-01,The Matrix,1999,a,4"),
    ]);
    const matches = new Map<string, string | null>([
      ["lb:the matrix:1999", "movie:603"],
      ["lb:nothing real:2001", null],
    ]);
    const r = applyMatches(pending, matches);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ titleKey: "movie:603", episodeId: null });
    expect(r.ratings).toEqual([
      { target: "movie:603", titleKey: "movie:603", rating: 4, at: "2021-03-01T12:00:00.000Z" },
    ]);
    expect(r.unmatched).toBe(1);
  });
});
