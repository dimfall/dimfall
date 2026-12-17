---

title: Plex and Tautulli
description: Connect Plex, link people with their Plex account or as managed Home users, and add Tautulli for the complete history.
sidebar:
order: 3
---

## 1. Connect the server (admin)

1. Find the server owner's **X-Plex-Token**: Plex's support article "Finding an authentication
   token / X-Plex-Token" shows where.
2. In Dimfall: **Settings → Manage → Media servers**, choose Plex, enter its address on your
   network (for example `http://192.168.1.20:32400`) and the token, and connect.

## 2. Link people

| Who                                                 | How                                                                                                                                                                                                         | What comes in                                                                                                                                                       |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone with a Plex account                         | They choose **Link my Plex account** in **Settings → Import** (Bring your history), sign in at Plex in the new tab and allow access; the page notices by itself. Their Plex password never comes to Dimfall | Their view counts and history, new plays every five minutes, Now playing, Pick up where you left off, and write back if they turn it on                             |
| A managed Home user (no Plex password of their own) | The admin picks that user's name next to the person in Manage → Media servers                                                                                                                               | Their plays from the server's own play history, each with its date; Now playing. No Pick up where you left off and no write back: those need their own Plex sign-in |

A Plex account can only link when the server is shared with it. If the owner stops sharing, the
link shows that the server no longer opens for this account.

## What comes in

- **History:** from Plex's view counts and the server's play history.
- **New viewings:** every five minutes, or within seconds with a webhook (needs Plex Pass, see
  [Webhooks](/integrations/webhooks/)).
- **Write back:** each person with their own Plex sign-in can turn on **Also mark on (server
  name)** in Settings. Plex dates a mark itself, so it shows the day it was written, not the date
  you gave.
- Unmatched titles wait in the queue in Manage, as for
  [Jellyfin](/integrations/jellyfin-emby/#what-comes-in).

## Tautulli: the complete, dated history

Plex only remembers how often something was played and when last. Tautulli keeps every play since
it was installed, each with its date. When it is set up, a person's history gets those plays and
dates on top of Plex's play counts. New viewings still come from Plex every five minutes.

Tautulli is marked **Beta** in Manage: it is tested against a stand-in for Tautulli, not yet against
a real one.

1. In Tautulli: **Settings → Web Interface**, turn on the API, and copy the API key.
2. In Dimfall: **Manage → Media servers →** the Plex server **→ Tautulli**: its address and the API
   key, **Connect**. **Test** checks that it answers.

Dimfall refuses a wrong key, and a Tautulli that watches a different Plex server, with the reason.

People who were linked before Tautulli was set up: choose **Import history from Tautulli again**.
Viewings already there are not added twice, and viewings without a date get Tautulli's. When
Tautulli is down, the history comes from Plex alone and the Tautulli status says why.

## Importing again

After an update changes how a history is read, viewings already imported stay as they were. On
your server card in Settings choose **Import my history again** (an admin can do it for anyone in
Manage, **Import again**). The whole history is read again with the current rules: missing viewings
are added and the rest stays. Viewings the server no longer shows as watched are kept, because
a replaced file can make an item look unplayed. To clean up an earlier import, tick **Also remove
what the server no longer shows as watched** first, and those are removed too. Viewings
you added yourself, from files or from another server stay, and one you deleted stays deleted. The
unmatched queue for that person is rebuilt. With Tautulli set up, plays are added and dated but nothing is removed. Running it twice changes nothing the second time.

The design is in
[ADR 0008](https://github.com/dimfall/dimfall/blob/main/docs/adr/0008-plex-integration.md).
