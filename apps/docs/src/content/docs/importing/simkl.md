---

title: Simkl
description: Import your Simkl backup, anime included, into Dimfall.
sidebar:
order: 7
---

## Get the backup

On simkl.com, open the **Export** page and choose **Download backup**. Simkl gives one ZIP file with
a JSON file inside.

:::caution[Use the JSON backup]
Simkl also offers a CSV backup, but it holds only the last episode of each series. Use the JSON
backup.
:::

## Import it

In **Settings → Import → Bring your history from another app → Simkl**, pick that ZIP, or the JSON
file from inside it.

## What comes along

| In the backup                               | Becomes                                            |
| ------------------------------------------- | -------------------------------------------------- |
| Watched episodes of series and anime        | Viewings, with the date Simkl has where it has one |
| Completed films, or films with a watch date | Viewings                                           |
| Plan to watch                               | Want to watch                                      |
| Your rating (1 to 10)                       | A rating in half stars                             |

- A title is matched by its TMDB ID, else its IMDb ID, else its TVDB ID, else its name and year.
  Anime often only has MyAnimeList or AniDB IDs, which TMDB does not use, so it is matched by name.
- Anime episodes use Simkl's own mapping to TVDB seasons where it is there. An episode with no
  season to put it in is counted as unusable rather than guessed.
- Dropped and on-hold titles come along only as the episodes you watched.
- Memos do not come along.

This importer is **Beta**, as the import screen shows: Simkl does not publish a sample of its
backup, so the reader follows the shape of Simkl's
documented API and is tolerant of differences. If your backup does not import well, please report
it; the details are in
[ADR 0023](https://github.com/dimfall/dimfall/blob/main/docs/adr/0023-simkl-serializd-justwatch-imports.md).
