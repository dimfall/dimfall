---

title: Netflix
description: Import your Netflix viewing activity into Dimfall.
sidebar:
order: 4
---

## Get the file

Either of the two files Netflix gives works:

| File                        | How to get it                                                                                          | What is in it                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `NetflixViewingHistory.csv` | On netflix.com: **Account**, pick a profile, **Viewing activity**, then **Download all** at the bottom | One profile: each title once per day, the date in your account's local format |
| `ViewingActivity.csv`       | Part of the **Get my info** download of your whole account                                             | Every session of every profile, with start time and duration                  |

## Import it

In **Settings → Import → Bring your history from another app → Netflix**, pick the file. When it is
`ViewingActivity.csv`, Dimfall asks **Which profile?** and lists them, most active first; only that
profile is read. Trailers and sessions shorter than five minutes are left out.

## What comes along

Netflix names episodes instead of numbering them: "Show: Season 2: Episode name", sometimes with
"(Episode 4)" at the end. Dimfall splits that into the series and the episode and finds the episode
on TMDB; a title without a season part is read as a film. A few episodes may not be found, and the
result lists them.

Only the first viewing of each episode or film is kept: Netflix does not say when you watched
something twice.

## Keeping Netflix up to date

Dimfall cannot see what you watch on Netflix by itself. Download the viewing activity again now and
then, say once a month, and import it: what was already there is skipped, so only the new viewings
are added. A browser extension that marks as you watch is planned for later.
