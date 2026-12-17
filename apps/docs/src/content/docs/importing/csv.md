---

title: Any CSV
description: Import any CSV file into Dimfall by saying which column holds what.
sidebar:
order: 9
---

For an app without its own importer, or your own spreadsheet. Serializd has no export yet;
JustWatch sends one when you ask its support.

## Import it

1. Export a CSV file from the other app, or save your spreadsheet as CSV.
2. In **Settings → Import → Bring your history from another app → Other (CSV)**, pick it.
3. **Which column holds what?** Dimfall guesses from the column names and shows the first row under
   each choice. Change what it got wrong; a column you do not need is **Not used**.

| Field           | What it is                                   | Recognised column names (a few)      |
| --------------- | -------------------------------------------- | ------------------------------------ |
| Title           | The film's or series' name                   | `Title`, `Name`, `Movie`, `Show`     |
| Year            | Release year; a full date works too          | `Year`, `Release Date`               |
| Film or series  | A column that says which                     | `Type`, `Media Type`, `Title Type`   |
| IMDb ID         | Such as `tt0111161`                          | `IMDb ID`, `Const`, `tconst`         |
| TMDB ID         | TMDB's number                                | `TMDB ID`, `tmdb_id`                 |
| Season, Episode | Numbers; together they make a row an episode | `Season`, `Episode`, `S`, `E`        |
| Date watched    | When you watched it                          | `Date`, `Watched At`, `Date Watched` |
| Rating          | Your rating                                  | `Rating`, `My Rating`, `Score`       |

Only a title is needed, or an IMDb or TMDB ID instead. An ID makes the match exact; a title is
matched with the year when there is one.

Then three choices:

- **The rows are:** **Things I watched** (viewings) or **My watchlist** (want to watch).
- **Titles without a type are:** **Films (episodes when there is a season)**, **Films**, or
  **Series**. Only used when there is no type column.
- **Ratings are out of:** 5, 10 or 100. Ratings become half stars on a five-star scale.

## What comes along

- A row with a season and an episode becomes a viewing of that episode.
- Other rows are films, or series when you say so. A series row without an episode is not a
  viewing, but its rating still counts.
- The same title and date twice in the file counts once.
