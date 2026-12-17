---

title: Finding titles
description: Search, Discover and share to add in Dimfall.
sidebar:
order: 3
---

Search and Discover need a TMDB key on the server. If there is none, both say so; on a server you
run, the message points you to **Manage**, otherwise ask whoever runs it
([the TMDB key](/first-steps/setup-wizard/#the-tmdb-key)).

## Search

Open **Search** (the magnifier on a phone, the field at the top on a larger screen). On a computer,
**Ctrl+K** (**Cmd+K** on a Mac) or **/** jumps to it, and **?** lists all the shortcuts: **g** then
**u**, **c**, **d**, **l**, **p** or **s** goes to Up Next, Calendar, Discover, Library, Profile or
Settings.

- Type a name. Films and series come as a grid of posters, with a **People** row for actors and crew.
- Paste a link. A TMDB link opens the title at once. A Letterboxd, Trakt or JustWatch link turns
  into a search for the title it names. An IMDb link has no name in it, so Search cannot use it; it works
  through [share to add](#share-to-add).
- With nothing typed, **Recently opened** lists the titles you last opened from search. **Clear**
  forgets them.

Each poster has a plus button to add the title to your watchlist (**Add to my titles**); once it
is there, the same place takes it off again. The title page has the rest.

## Discover

Discover is the front page for browsing. From the top:

- A **Trending now** banner.
- **On my services**, when you chose your country and your streaming services in
  **Settings → Viewing and region** (**My streaming services**).
- **Top 10 series this week**, rails of **Because you watched …**, **Trending**, **Popular series**,
  **Popular films**, **Upcoming**, **Anticipated** and **Top rated**, and tiles for **Browse by
  genre** and **Networks and studios**.

**See all** on a rail, or a tile, opens a grid you can filter:

| Filter                                                 | Choices                                                                 |
| ------------------------------------------------------ | ----------------------------------------------------------------------- |
| **List**                                               | **Trending**, **Popular**, **Upcoming**, **Anticipated**, **Top rated** |
| **Type**                                               | **All**, **Series**, **Films**                                          |
| **Genre**, **Year**, **Rating**, **Original language** | Any, or one                                                             |
| **Where to watch**                                     | **Anywhere**, **On my services**, or one service                        |
| **Hide what I've seen**                                | Leaves out what you watched                                             |

The filters are in the address, so Back from a title returns to the same grid. **Trending** cannot
be filtered; choosing a service, year, rating, language or network moves you to **Popular**.

Where to watch comes from TMDB (JustWatch data). Dimfall's own server (Jellyfin, Emby, Plex) is
not a streaming service and is not in the list.

## Share to add

Once Dimfall is [installed](/using/the-app-on-your-phone/), it registers as a target of Android's
share sheet. Share a link or a title from another app and Dimfall opens it:

| What you share                                                | What happens                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A TMDB link                                                   | The title opens                                                                       |
| An IMDb link                                                  | Dimfall looks the title up through TMDB and opens it                                  |
| A Letterboxd, Trakt or JustWatch link                         | A search for the title the link names                                                 |
| Other text, or a title from an app such as Netflix or YouTube | A search for the name (a trailer's "Official Trailer" and the app's name are dropped) |

If nothing can be made of it, you get **Nothing to add**, **Title not found** or **Could not look
it up**, and a **Search** button. Where the share sheet does not offer Dimfall, paste a TMDB, Letterboxd,
Trakt or JustWatch link into Search instead.
