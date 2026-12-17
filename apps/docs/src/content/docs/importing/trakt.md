---

title: Trakt
description: Import your Trakt history, ratings and watchlist into Dimfall.
sidebar:
order: 2
---

## Get the export

1. On trakt.tv, open **Settings → Data**.
2. Choose **Export now**. Trakt makes one ZIP file.

## Import it

In **Settings → Import → Bring your history from another app → Trakt**, pick that ZIP. You can also
pick the JSON files from inside it. Each file is recognised by what is in it, not by its name, and
anything unknown is skipped.

## What comes along

| From the export              | Becomes                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| History (films and episodes) | Viewings, each with the date and time Trakt has; every play is its own viewing, so rewatches count |
| Ratings (1 to 10)            | Ratings in half stars (8 becomes 4 stars)                                                          |
| Watchlist                    | Want to watch                                                                                      |

Trakt's export carries TMDB IDs, so nothing is matched by name: a film or episode without a TMDB
ID is counted as unusable. Followers, comments and likes are not in Trakt's export, so they do not
come along.
