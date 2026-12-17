---

title: Another Dimfall
description: Move your history between Dimfall servers, or between a public instance and your own.
sidebar:
order: 8
---

The export of one Dimfall imports into any other: from a public instance to your own server, back,
or from one self-hosted server to another.

## Export

In the Dimfall you leave, open **Settings → Account → Your data** and choose **Download my data**.
You get one JSON file with everything you tracked, rated and set. It never contains passwords,
tokens or device keys.

## Import

In the Dimfall you go to, open **Settings → Import → Bring your history from another app →
Dimfall**, and pick that JSON file.

## What comes along

| Comes along                                                    | Does not                               |
| -------------------------------------------------------------- | -------------------------------------- |
| Every viewing, with its date, rewatches included               | Friends, and anything shared with them |
| Ratings, reactions and reviews                                 | Comments                               |
| Want to watch, and statuses you set yourself (paused, stopped) | Public links                           |
| Your own lists, with their titles                              |                                        |

Nothing needs matching: the file uses TMDB's IDs, just as the app does. Viewings keep their
identity, so importing the same file twice adds nothing, and a list is made only when you have no
list by that name yet. A review that had a public link comes back visible to your friends, without
the link.

To move a whole server with every account at once, copy its data instead: see
[Moving to a new server](/backup/moving/).
