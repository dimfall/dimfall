---

title: TV Time
description: Import the TV Time GDPR export into Dimfall.
sidebar:
order: 3
---

TV Time closed on 15 July 2026. Before it did, it sent its users their data as `gdpr-data.zip` on
request. That file is what Dimfall reads.

:::caution[Beta]
This importer is built from the export's documented format and sample files; it has not been tried
on a real export, because a new one can no longer be requested. The import screen marks it Beta.
Check the summary before you import, and please report it if something looks wrong.
:::

## Import it

In **Settings → Import → Bring your history from another app → TV Time**, pick `gdpr-data.zip`, or
the CSV files from inside it.

## What Dimfall reads

The file names changed over the years, so files are recognised by their columns:

| File                           | What is used                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `seen_episode*.csv`            | Watched episodes: series name, season, episode and when                                                          |
| `tracking-prod-records-v2.csv` | Watched and rewatched episodes by TVDB series ID, season and episode; followed series and series saved for later |
| `tracking-prod-records.csv`    | Watched and rewatched episodes and films, followed series                                                        |

## What comes along

- **Series** are matched by their TVDB ID where the export has one, otherwise by name ("The Office
  (US)" is read as "The Office", "Doctor Who (2005)" as "Doctor Who" from 2005).
- **Episodes** are found by season and number. Where TMDB numbers a series differently from TVDB, a
  few may be left out; the result lists them.
- **Films** are matched by name and release date.
- The first viewing of an episode is kept once, whichever files list it; rewatches become extra
  viewings.

Votes and comments do not come along.
