
<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/brand/dimfall-mark.svg">
  <img src="design/brand/dimfall-mark-light.svg" alt="Dimfall logo" width="96" height="96">
</picture>

# Dimfall

**Every film and series you watch, in one calm place.**

Up Next, an airing calendar, a diary, ratings and statistics.<br>
Run it on your own server.

[![CI](https://github.com/dimfall/dimfall/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dimfall/dimfall/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dimfall/dimfall?sort=semver&display_name=tag)](https://github.com/dimfall/dimfall/releases)
[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE)
[![Docker](https://img.shields.io/badge/docker-ghcr.io-2496ED?logo=docker&logoColor=white)](deploy/compose.yml)

[Quick start](#quick-start) ·
[Features](#features) ·
[Documentation](https://dimfall.github.io/dimfall/) ·
[Contributing](CONTRIBUTING.md) ·
[Discussions](https://github.com/dimfall/dimfall/discussions)

</div>

<p align="center">
  <img src="docs/images/hero.png" alt="Dimfall's Up Next on a phone and on a desktop" width="900">
</p>

Dimfall keeps track of what you watch: the next episode of every series, what airs this week,
what you watched when, and what you thought of it. Mark an episode in one tap and undo it just as
fast, bring your history from the tracker you used before, and let your own Jellyfin, Emby or Plex
server fill in what you watched by itself. Free, without ads, without tracking, with nothing behind
a paywall.

<p align="center">
  <img src="docs/images/demo.gif" alt="Marking an episode on Up Next, the next one moving up, and undo" width="360">
</p>

## Why Dimfall

- **Calm to use every day.** One tap marks an episode and every mark can be undone. Unwatched
  episodes stay behind a spoiler shield, and motion follows your reduced-motion setting.
- **Works on its own.** Every feature works without an integration. Media servers and imports
  only fill in what you could also enter by hand.
- **Nothing to sell.** No ads, no paywall, no analytics. Your server asks TMDB and TVmaze for film
  and series data on your behalf, so they never see you.
- **Your data stays yours.** Download everything you tracked as one file at any time.
- **Light to run.** One Node process and two SQLite files: no database server, no Redis. The
  Proxmox installer gives it 512 MB of memory.

## Features

- **Up Next** with the next episode of every series, a **calendar** of what airs (with an iCal
  link), **Discover** and search with where to watch, and share-to-add from TMDB, IMDb,
  Letterboxd, Trakt and JustWatch links.
- **A diary** of everything you watched, **ratings, reactions and reviews**, a **library** with
  statuses and custom lists, **statistics**, and a **year in review** as story cards to share.
- **Friends**, each with their own account: **watched together**, shared lists, comments behind
  the spoiler veil, public links, and quick user switching on a shared screen.
- **Imports** from Trakt, TV Time, Netflix, Letterboxd, IMDb, Simkl, another Dimfall, or any CSV.
- **On my server** helps you choose tonight's film or series from what is on your own media server:
  one suggestion with its reason, the best rated titles you have not seen, filters for mood and length.
  Open a title there with one tap, and hear when something from your watchlist arrives.
- **Jellyfin, Emby and Plex** (with Tautulli) fill in what you watched by themselves, and can get
  your marks written back. **Seerr, Sonarr and Radarr** for requests and their status.
- **Notifications** in the app, by web push, ntfy, e-mail or a webhook.
- **Installable and offline:** add it to your phone's home screen; marks made offline sync later.
- A **REST API** with an OpenAPI description. For Jellyfin there are a
  [plugin](https://github.com/dimfall/dimfall-jellyfin-plugin), which reports what you watch
  within seconds, and a [theme](https://github.com/dimfall/dimfall-jellyfin-theme).

All of it, with screenshots, is on the [docs site](https://dimfall.github.io/dimfall/about/).

## Quick start

With Docker Compose:

```bash
mkdir dimfall && cd dimfall
curl -O https://raw.githubusercontent.com/dimfall/dimfall/main/deploy/compose.yml
docker compose up -d
docker compose logs | grep "Setup code"
```

Open `http://<your-server>:8080`, enter the one-time setup code from the log, and the wizard does
the rest. You need a free [TMDB API key](https://www.themoviedb.org/settings/api) for titles,
posters and air dates. For HTTPS, put your reverse proxy or a tunnel in front of port 8080.

On Proxmox VE, one command on the host creates a container and installs the latest release:

```bash
bash -c "$(curl -fsSL https://github.com/dimfall/dimfall/releases/download/v1.0.0-beta.14/proxmox.sh)"
```

The installer comes from the release itself, listed in its `SHA256SUMS` and signed with a build
attestation; the [Proxmox page](https://dimfall.github.io/dimfall/install/proxmox/) shows how to check it
first. Until 1.0 every release is a beta: `compose.yml` uses the `beta` image tag, and the
installer takes the newest beta.

The docs site covers the rest: [Unraid, Synology and TrueNAS](https://dimfall.github.io/dimfall/install/nas/),
[HTTPS and reverse proxies](https://dimfall.github.io/dimfall/reverse-proxy/overview/),
[configuration](https://dimfall.github.io/dimfall/reference/configuration/),
[backups](https://dimfall.github.io/dimfall/backup/backups/) and
[updating](https://dimfall.github.io/dimfall/install/updating/). To run it from source, see
[`docs/running-locally.md`](docs/running-locally.md).

## Documentation

- **[The docs site](https://dimfall.github.io/dimfall/):** install, using Dimfall, imports,
  integrations, backups, configuration and the API reference.
- **[`docs/engineering.md`](docs/engineering.md)** and the
  **[architecture decisions](docs/adr/README.md):** how Dimfall is built and why. In short: one
  Node 24 process (Hono, Drizzle on `node:sqlite`, Better Auth) serves a React PWA, with the
  domain logic in `packages/core`.

## Status

Dimfall is in beta, heading for its 1.0 release. The tracker, daily use, imports, statistics,
friends, the public-instance mode and the Jellyfin, Emby and Plex integrations are built. CI tests the
integrations against simulated servers, and Jellyfin and Emby also against the real servers in
their official images; Plex and Tautulli are not yet tested against real servers, so reports
through the integration form are especially welcome. Native apps for iOS and Android are planned on top
of the same code ([ADR 0010](docs/adr/0010-pwa-first-capacitor-later.md)); until then, install the
web app from your browser.

Most of Dimfall's code, tests and documentation is written and reviewed with AI coding tools. The
maintainer decides what it does and how it should feel, and tests it by hand on their own server. CI
runs the full test suite on every change.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) first:
it covers the setup, the checks CI runs, the few things that are settled on purpose, and the
sign-off every commit needs ([Developer Certificate of Origin](https://developercertificate.org/)).
For a larger change, open an issue or a discussion before you start.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Security

Please report vulnerabilities privately, not in an issue: see [`SECURITY.md`](SECURITY.md).

## Support

Questions and ideas go to [Discussions](https://github.com/dimfall/dimfall/discussions), bugs to the
[issues](https://github.com/dimfall/dimfall/issues). [`SUPPORT.md`](SUPPORT.md) says where to go
for what.

Dimfall is free and stays free: paying never unlocks anything. If it is worth a coffee to you:
[buy one here](https://buymeacoffee.com/dimfallappm).

## License

[GNU Affero General Public License v3.0 or later](LICENSE), with an
[additional permission](LICENSE-EXCEPTION.md) for distributing the apps through app stores. Use
it, host it and change it; if you offer a changed version as a service, publish your changes. The
name and logo are not part of the license.
The Jellyfin theme in [`themes/jellyfin`](themes/jellyfin/) is under the [MIT license](themes/jellyfin/LICENSE).

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB. Where to watch is
provided by JustWatch. Air times come from TVmaze, and scores through MDBList.
