---

title: Seerr, Sonarr and Radarr
description: Request titles through Seerr from Dimfall, and see what is on your server or downloading.
sidebar:
order: 5
---

With Seerr connected, people request a film or chosen seasons from the title page, see where their
requests stand, and report a problem with something on the server. Sonarr and Radarr add whether a
title is on the server or downloading; Dimfall only reads from them.

## Connect (admin)

In **Settings → Manage → Seerr, Sonarr and Radarr**, enter for each one its address on your
network and its API key (**Settings → General** in Seerr, Sonarr or Radarr), then **Connect**.

## Who requests as whom

Each person's request goes to Seerr as **their own Seerr account**: the one with the same
**confirmed** e-mail address as their Dimfall account, or else the one Seerr has for the Jellyfin,
Emby or Plex account they linked in Dimfall (Jellyseerr and Overseerr usually import their users
from the media server, often without an e-mail address). Seerr's own rules then apply to them, such as
whether a request needs approval and whether they may report problems.

**Requests without an own Seerr account** decides what happens to everyone else:

- **Off** (the default): only people with a matching Seerr account can request.
- **On:** everyone else requests as the account of the API key, which is often the Seerr admin, so
  their requests are approved at once.

## What people see

| Where                   | What                                                                                                                                                                                                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A title page            | **Request** (a film) or **Request seasons** (a series: pick the missing seasons; seasons on the server or already asked for are greyed with the reason). For something on the server, **Report a problem**: what is wrong, a message, and for a series the season and episode |
| Posters and title pages | A label when a title is on the server or downloading, from Sonarr and Radarr                                                                                                                                                                                                  |
| **Settings → Requests** | Their own requests, also those made in Seerr itself, each with its state                                                                                                                                                                                                      |
| Notifications           | When a request is available on the server                                                                                                                                                                                                                                     |

Admins also get a list of requests waiting for approval in **Manage → Seerr, Sonarr and Radarr**, with **Approve** and
**Decline**.

Seerr is the successor of Overseerr and Jellyseerr.
