---

title: Letterboxd
description: Import your Letterboxd diary, ratings and watchlist into Dimfall.
sidebar:
order: 5
---

## Get the export

1. On letterboxd.com, open **Settings → Import & Export**.
2. Choose **Export your data**. Letterboxd makes one ZIP file.

## Import it

In **Settings → Import → Bring your history from another app → Letterboxd**, pick that ZIP.

## What comes along

| File in the ZIP | Becomes                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------- |
| `diary.csv`     | A viewing for every diary entry, on the day you watched it; rewatches are extra viewings |
| `watched.csv`   | A viewing for every other film you marked as watched, on the day you logged it           |
| `ratings.csv`   | Ratings, in the same half stars                                                          |
| `watchlist.csv` | Want to watch                                                                            |

Where a film is in both the diary and `watched.csv`, the diary wins. Letterboxd's export has a
film's name and year but no TMDB ID, so films are matched on TMDB by name and year; what cannot be
found is listed in the result.

Letterboxd lists films only. Reviews and lists do not come along.
