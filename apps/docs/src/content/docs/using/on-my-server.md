---
title: On my server
description: Choose what to watch from the films and series on your own Jellyfin, Emby or Plex server.
sidebar:
  order: 4
---

**Discover** shows what exists. Its tab **On my server** shows only what is on your own media server
and what you have not finished, so whatever you pick can start right away.

The tab appears once an admin has connected a [Jellyfin or Emby](/integrations/jellyfin-emby/) or
[Plex](/integrations/plex/) server and you have linked your own account in **Settings → My media
servers**. You only see titles your own account on that server may see. A Plex Home user whom the admin
linked does not get the tab: it needs your own Plex sign-in.

## Tonight, maybe

At the top is one suggestion, with the reason next to it: you started it, it is on your
watchlist, you gave something like it 4 stars or more, it is new on your server, it fits the time you
have, or it is one of the best rated titles there that you have not seen. **Another one** picks again.

**Open in Jellyfin** (or Emby, or Plex) opens the title on your server, in a new tab. The bookmark on
the poster puts it on your watchlist.

## Opening a title on your server

The same button is on the page of every title your server has, and in
[Up Next](/using/up-next/), where it opens the next episode. With more than one server it asks which.

If there is only a label **On your server** and no button, Dimfall does not know an address that your
browser can open. An admin fills it in under
[Address for people](/integrations/jellyfin-emby/#address-for-people).

## Hearing what is new

In **Settings → Notifications → My server**:

- **From my watchlist, on my server** tells you when something you want to watch arrives there. It is
  on by default. Each title is announced once: not again when its file is replaced by a better one,
  and not for what was there already when you linked your account.
- **New on my server, every Friday** sends one overview of the week, in the afternoon. It is off by
  default, and a week with nothing new sends nothing.

## Finding something

Below it are rows such as **Top rated on your server**, **On your watchlist, and here**, **Started,
not finished** and **New on your server**. **Everything on your server** opens all of it as one grid.

| Control | Choices |
| --- | --- |
| **Type** | **All**, **Series** or **Films** |
| **In the mood for** | **Anything**, or for example **Funny**, **Tense**, **Touching** or **For the family** |
| **Length** | **Any length**, up to 1 h 35 min or up to 2 h (for a series, per episode) |
| **Sort by** (everything) | **Top rated**, **New here**, **Shortest**, **A to Z** |

Scores come from TMDB. A title with only a few votes does not reach the top, however high its
score. Moods follow from the genres of a title.

## How fresh it is

Dimfall looks for new titles every half hour and reads the whole list once a day. The first look
starts when you link your account; on a large library it takes a while, and the page fills by itself.

If your server does not answer, the tab shows what it had last. Posters elsewhere in Dimfall carry a
small label when the title is on your server.
