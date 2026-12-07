import { describe, expect, test } from "vitest";
import { parseCsv } from "./csv.ts";
import { parseGeneric } from "./generic.ts";
import { parseImdb } from "./imdb.ts";
import { dayOrder, parseDay, parseMoment } from "./when.ts";

const day = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString().slice(0, 10));

describe("what spreadsheets and exports write", () => {
  test("a CSV saved by Excel in Dutch or German: semicolons, or tabs", () => {
    expect(parseCsv('Title;Year\n"Up; again";2009\n')).toEqual([
      { Title: "Up; again", Year: "2009" },
    ]);
    expect(parseCsv("Title\tYear\nUp\t2009\n")).toEqual([{ Title: "Up", Year: "2009" }]);
    // A comma file with a semicolon in a title stays a comma file.
    expect(parseCsv('Title,Year\n"A;B",2009\n')).toEqual([{ Title: "A;B", Year: "2009" }]);
  });

  test("days with a time, slashes, month names, and a compact day", () => {
    expect(day(parseDay("2026/11/05"))).toBe("2026-11-05");
    expect(day(parseDay("2026-1-5"))).toBe("2026-01-05");
    // A bare year is no day, and no time stamp from 1970 either.
    expect(parseMoment("2026")).toBeNull();
    expect(parseDay("2026")).toBeNull();
    expect(day(parseDay("5 Nov 2026"))).toBe("2026-11-05");
    expect(day(parseDay("05-Nov-2026"))).toBe("2026-11-05");
    expect(day(parseDay("5 mei 2026"))).toBe("2026-05-05");
    expect(day(parseDay("November 5, 2026"))).toBe("2026-11-05");
    expect(day(parseDay("05/11/2026 22:00", "dmy"))).toBe("2026-11-05");
    expect(day(parseDay("11/5/2026 10:00 PM", "mdy"))).toBe("2026-11-05");
    expect(day(parseMoment("2026-11-05 22:00:00 UTC"))).toBe("2026-11-05");
    expect(day(parseMoment("20261105"))).toBe("2026-11-05");
    expect(parseDay("31/02/2020", "dmy")).toBeNull();
  });

  test("a column that does not tell its day order follows the person's locale", () => {
    expect(dayOrder(["03/04/2026", "05/06/2026"])).toBe("mdy");
    expect(dayOrder(["03/04/2026", "05/06/2026"], "dmy")).toBe("dmy");
    expect(dayOrder(["13/04/2026"], "mdy")).toBe("dmy");
  });

  test("a date that cannot be read is counted, not imported without one", () => {
    const r = parseGeneric("Title,Date\nUp,someday\nHeat,2020-01-01\n", {
      columns: { title: "Title", date: "Date" },
      rows: "watched",
      kind: "movie",
      ratingScale: 10,
    });
    expect(r.skipped.badDate).toBe(1);
    expect(r.events).toHaveLength(1);
  });

  test("IMDb's machine-style title types are films and series too", () => {
    const text =
      "Const,Your Rating,Date Rated,Title,Title Type\n" +
      "tt0000001,8,2024-01-02,A,tvSeries\n" +
      "tt0000002,7,2024-01-02,B,tvMiniSeries\n" +
      "tt0000003,6,2024-01-02,C,tvMovie\n" +
      "tt0000004,5,2024-01-02,D,tvEpisode\n";
    const r = parseImdb([{ name: "ratings.csv", text }]);
    expect(r.ratings).toHaveLength(3);
    expect(r.lookups.map((l) => l.kind).sort()).toEqual(["movie", "tv", "tv"]);
  });
});
