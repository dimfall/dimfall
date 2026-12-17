---

title: IMDb
description: Import your IMDb ratings and lists into Dimfall.
sidebar:
order: 6
---

## Get the files

1. On imdb.com, open **Your Ratings**, or a list such as your **Watchlist**, and choose **Export**.
2. IMDb downloads one CSV file for each list. Do it for each one you want.

## Import it

In **Settings → Import → Bring your history from another app → IMDb**, pick the CSV files, all at
once or one by one.

## What comes along

Every row carries an IMDb ID (`Const`, such as `tt0111161`), which is how titles are matched on
TMDB.

| File                                  | Becomes                                                                                                                                                                                                                |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your Ratings                          | A rating for each title, from 1 to 10 into half stars (7 becomes 3.5 stars). A rated **film** also counts as seen, on the day you rated it. A rated **series** is only rated: IMDb does not say which episodes you saw |
| Any other list, such as the Watchlist | Want to watch                                                                                                                                                                                                          |

Episodes and other kinds of title (video games, for example) are counted as unusable and left out.
