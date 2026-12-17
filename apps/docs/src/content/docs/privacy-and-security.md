---

title: Privacy and security
description: What leaves a Dimfall server, what admins can see, how secrets are kept, and how to report a vulnerability.
---

## No telemetry

Dimfall has no analytics, no ads and no tracking, in the app and on this site. Nothing about you or
your server is sent to the project. This documentation site loads no outside fonts or scripts, and
its search runs in your browser.

## What leaves your server

Your server talks to other services only for these reasons:

| To                                                   | Why                                                                                       | What is sent                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| TMDB (`api.themoviedb.org`, `image.tmdb.org`)        | Titles, posters, episodes, where to watch                                                 | Title IDs and searches, with the server's key. Never who asks  |
| TVmaze                                               | Exact air times                                                                           | Title IDs                                                      |
| MDBList                                              | Scores from IMDb, Rotten Tomatoes, Metacritic and Letterboxd, only with `MDBLIST_API_KEY` | Title IDs                                                      |
| Your media servers, Tautulli, Seerr, Sonarr, Radarr  | The integrations an admin connects                                                        | What each integration needs, to the address the admin entered  |
| `plex.tv`                                            | Only when someone links their Plex account                                                | The Plex sign-in and the list of servers that account can open |
| Push services, your mail server, ntfy, your webhooks | Notifications people switch on                                                            | The notification                                               |
| GitHub (`api.github.com`)                            | The update check, only when an admin switches it on                                       | Nothing about your server: it asks for the latest release      |

Your browser only talks to your own server. Posters come from the server's own cache, so TMDB does
not see your visitors either.

## Inside the server

- **Every person's data is their own.** Every query is scoped to the signed-in person. An admin
  manages accounts and settings, but cannot see other people's private data in the app.
- **Integration credentials** (media server keys, Seerr, Sonarr and Radarr keys, Tautulli, ntfy
  tokens, webhook secrets, the TMDB key) are stored encrypted with AES-256-GCM, using `secret.key`
  in the data folder. They are never written to the log.
- **Media server passwords** that people type to link their own Jellyfin or Emby user go to that
  server once and are never stored.
- **Logs** are JSON lines without passwords, tokens, keys or e-mail addresses.
- **Backups** contain everyone's data and the secret key: keep them as safe as a password
  ([Backups](/backup/backups/)).
- **Files:** the data folder is readable only by the server's user (0700), and so are the
  databases and backups.
- **Better Auth's own admin endpoints** are closed over HTTP; account management goes only through
  Dimfall's own routes, which keep the last admin in place.

## Accounts

- Passwords of at least 10 characters, and **passkeys**, which need HTTPS and the public address.
- On your own server, optionally [Sign in with Jellyfin or OIDC](/first-steps/sign-in-with-jellyfin-or-oidc/):
  the Jellyfin password is checked by your Jellyfin server and never stored, an OIDC client secret
  is stored encrypted, and an account is joined by e-mail only when both sides verified the address.
- Sign-in, password checks and the setup code are limited per address; that is why
  [trusted proxies](/reverse-proxy/overview/#the-two-settings) matter. Passwords are also limited
  per account: after 10 wrong tries from one address in 15 minutes, signing in to that account
  from that address waits until the window ends, and after 100 from anywhere in an hour, from
  every address. The answer is the same for names that do not exist. Someone typing wrong
  passwords elsewhere does not lock you out. A switch PIN is
  limited per account too, and changing or removing it asks for the current PIN or the password.
- On a public instance, sign-up and password reset give the same answer whether or not an e-mail
  address has an account, and friends find each other only by exact username, e-mail (when the
  person allows it) or an invite link.

## The web app

A strict Content Security Policy (only the server's own scripts, styles and images), no framing by
other sites, `nosniff`, and `Referrer-Policy: same-origin`. Cookie sessions are `SameSite=Lax`, and
every request that changes something must come from the app's own address. Cookies are `Secure`
when the app is reached over HTTPS, also through a trusted proxy; **Manage → System** warns when
forwarded headers arrive from a proxy that is not trusted. A request body larger than 2 MB is
refused. HSTS is your proxy's job ([nginx example](/reverse-proxy/nginx/)).

## Outgoing requests to addresses people enter

Addresses that admins and people enter (integrations, ntfy, webhooks) could be abused to reach
places inside your network. So only `http` and `https` are allowed, every request has a timeout,
and redirects are followed only to the same host. On your own server, LAN addresses work for
admins, but the machine itself and link-local addresses (including cloud metadata) are refused
unless you set `ALLOW_LOOPBACK_URLS`. Members' ntfy and webhook addresses must be public unless an
admin allows local ones ([Notifications](/integrations/notifications/#addresses-on-your-own-network)),
and a failed test send never says more than the HTTP status or that the address could not be
reached. Poster images are fetched without redirects, must be images, and at most 5 MB. On a public instance, private and local addresses are always refused,
checked after the name is resolved.

## Your data, your choice

- **Export:** **Settings → Account → Your data → Download my data** gives one JSON file with
  everything you tracked, rated and set. Never passwords, tokens or device keys.
- **Delete:** **Settings → Account → Delete account**, with your password. On your own server the
  account is erased at once. On a public instance you are signed out everywhere and the account is
  erased after 14 days; signing in again within that time cancels it. Copies in the operator's
  backups disappear as those age out.

## Reporting a vulnerability

Please report it privately through GitHub's private vulnerability reporting, not in an issue: see
[`SECURITY.md`](https://github.com/dimfall/dimfall/blob/main/SECURITY.md). You get an answer within 7
days; fixes go into the latest release.

The full threat model is in
[engineering §7](https://github.com/dimfall/dimfall/blob/main/docs/engineering.md#7-security).
