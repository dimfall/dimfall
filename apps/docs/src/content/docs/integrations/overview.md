---

title: Integrations
description: What Dimfall connects to, and what each connection adds.
sidebar:
order: 1
label: Overview
---

Every feature of Dimfall works without an integration. Integrations only fill in what a person
could also enter by hand: what they played on a media server, or the state of a request.

| Service                           | What it adds                                                                                          | Where      | Page                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------- |
| Jellyfin, Emby                    | History, new viewings every five minutes, Now playing, Pick up where you left off, marks written back | Own server | [Jellyfin and Emby](/integrations/jellyfin-emby/)              |
| Plex (and Tautulli)               | The same, plus managed Home users; Tautulli adds Plex's complete dated history                        | Own server | [Plex and Tautulli](/integrations/plex/)                       |
| Media server webhooks             | New viewings within seconds instead of five minutes                                                   | Own server | [Webhooks](/integrations/webhooks/)                            |
| Seerr                             | Request a film or chosen seasons, follow a request, approve or decline as admin, report a problem     | Own server | [Seerr, Sonarr and Radarr](/integrations/seerr-sonarr-radarr/) |
| Sonarr, Radarr                    | Whether a title is on the server or downloading (read only)                                           | Own server | [Seerr, Sonarr and Radarr](/integrations/seerr-sonarr-radarr/) |
| Web push, ntfy, e-mail, a webhook | Notifications outside the app                                                                         | Both       | [Notifications](/integrations/notifications/)                  |

Separate from the integrations, the [Dimfall theme for Jellyfin](/integrations/jellyfin-theme/) gives
Jellyfin's own web client Dimfall's look. It connects to nothing.

Media servers live on your own network, so a public instance does not offer them. The request
tools work there only at public addresses, never on a private network. Notifications work on both.

## How Dimfall reaches them

- An admin enters the address and an API key once, in **Settings → Manage**. Keys and passwords
  are stored encrypted with the server's secret key and never written to the log.
- Use the address on your own network, such as `http://192.168.1.20:8096` or
  `http://jellyfin:8096` in the same Compose file.
- Dimfall refuses addresses of this machine itself (`localhost`, `127.0.0.1`) and link-local
  addresses, so a typo cannot turn it into a door into the host. When a service really runs on the
  same machine outside Docker, set [`ALLOW_LOOPBACK_URLS=true`](/reference/configuration/).
  Link-local addresses and cloud metadata stay closed either way.
- Nothing has to be installed on the media server: Dimfall asks it what changed.

The design behind this is in
[ADR 0006](https://github.com/dimfall/dimfall/blob/main/docs/adr/0006-integration-adapters-and-inbox.md)
and the outgoing-request rules in
[engineering §7.2](https://github.com/dimfall/dimfall/blob/main/docs/engineering.md#72-outgoing-requests-to-user-supplied-urls-ssrf).
