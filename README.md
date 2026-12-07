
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

[![Node.js](https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Hono](https://img.shields.io/badge/Hono-4-E36002?logo=hono&logoColor=white)](https://hono.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)](docs/engineering.md#11-pwa-and-caching)

[Quick start](#quick-start) ·
[Features](#features) ·
[Documentation](https://dimfall.github.io/dimfall/) ·
[Architecture](#architecture) ·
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
  episodes stay behind a spoiler shield. Motion is designed with the product, kept short, and
  follows your reduced-motion setting.
- **Works on its own.** Every feature works without an integration. Media servers and imports
  only fill in what you could also enter by hand.
- **Self-hosted, one app.** The same code can also run as a public instance with open sign-up
  (`MODE=public`). The export of one server imports into another, so your viewings, ratings and
  watchlist move with you.
- **Nothing to sell.** No ads, no paywall, no analytics. Your server asks TMDB and TVmaze for film
  and series data on your behalf, so they never see you.
- **Your data stays yours.** Download everything you tracked as one file at any time; delete your
  account whenever you want.
- **Light to run.** One Node process and two SQLite files: no database server, no Redis, no
  native modules. The Proxmox installer gives it 512 MB of memory.
- **Offline and installable.** Install it on your phone or computer from the browser. Marks made
  without a connection are queued and synced later.

## Features

### Every day

- **Up Next:** the next episode of every series you watch, marked in one tap, with Start
  watching, New episodes and, with a media server, Now playing and Pick up where you left off.
- **Marking every way:** an episode, a season, a film, a whole series, or "watched up to here".
  Pick the date (now, the air date, a day you choose, or "I don't remember"). Rewatches count as
  their own viewing.
- **Calendar:** what airs in your time zone, as a list or by month, with a private iCal link for
  your own calendar app.
- **Discover and search:** trending, popular and upcoming, filters on genre, year, rating and
  streaming service, "only what I can watch" on your services, and recommendations based on what
  you rated highest. Where to watch comes from JustWatch; IMDb, Rotten Tomatoes, Metacritic and
  Letterboxd scores from MDBList (optional key).
- **Share to add:** share or paste a TMDB, IMDb, Letterboxd, Trakt or JustWatch link and the
  title opens.
- **Notifications:** new episodes and seasons, a series back from its break, new work by people
  you follow, a request that reached your server, and friends who watched something with you. In
  the app, by web push, ntfy, e-mail or a JSON webhook (Home Assistant, your own scripts, or a
  bridge to Discord or Gotify);
  instantly, at a time you pick, or as a daily digest.

### Your diary and statistics

- **Watched:** a month-by-month diary as a poster grid, list or table, with bulk edit.
- **Ratings, reactions and reviews:** five stars with halves and a review on films, series,
  seasons and episodes, and a reaction from a set of eight on films and episodes. A review is
  private, for friends or behind a public link.
- **Library:** everything you track by status (want to watch, watching, up to date, completed,
  paused, stopped), custom lists, favourites, and franchise progress ("8 of 11 seen").
- **Statistics:** hours watched, episodes and films, a heatmap and streaks, top series, genres,
  people and networks, and how you rate.
- **Year in review and monthly recap** as story cards (9:16) to share, or as a page.

### Together

- **Friends**, each with their own account and history. On a public instance you add
  someone by exact username, e-mail address (when they allow it) or an invite link; on your own server
  everyone is connected by default.
- **Watched together:** add friends when you mark something; it lands in their history only after
  they approve.
- **Shared lists** to view or edit, reviews for friends, comments on an episode or film behind the
  spoiler veil, and a vote for the character of the episode.
- **Public links** to a profile, a list or a review, and a profile showcase of four films and four
  series.
- **Quick user switching** on a shared tablet or TV, with an optional PIN.

### Bring your history

| From | What you upload | What comes along |
| --- | --- | --- |
| Trakt | The export ZIP (Settings, Data) | Series, films, ratings, watchlist |
| TV Time | The GDPR export ZIP | Series and films |
| Netflix | Viewing activity CSV, per profile or the full account | What you watched |
| Letterboxd | The export ZIP | Films, diary, ratings |
| IMDb | Ratings or list CSVs | Ratings and lists |
| Simkl | The JSON backup | Series, films, anime, ratings, plan to watch |
| Dimfall | The export of another instance | Viewings, ratings, reactions, reviews, statuses, lists |
| Anything else | Any CSV, mapped column by column | Episodes, films and series |

Titles are matched on TMDB by their IDs where the file has them, otherwise by name. Importing the
same file twice adds nothing.

### Media servers and requests

Self-hosted, an admin connects the servers once, and each person links their own account. All of
it is optional.

| Service | Import history | Live tracking | Write back | Also |
| --- | --- | --- | --- | --- |
| Jellyfin | Yes, each viewing dated with the Playback Reporting plugin or Jellystat | Every five minutes, or at once with a webhook | Yes, for each person who turns it on | Now playing, Pick up where you left off |
| Emby | Yes | Every five minutes, or at once with a webhook | Yes, for each person who turns it on | Now playing, Pick up where you left off |
| Plex | Yes, from view counts and the server's play history | Every five minutes, or at once with a webhook (Plex Pass) | Yes, for each person who turns it on | Now playing, Pick up where you left off, managed Home users |
| Tautulli | Plex's complete, dated history | | | Merged into each person's Plex import |
| Seerr | | | | Request a film or chosen seasons, see where a request stands, approve or decline as admin, report a problem as a Seerr issue |
| Sonarr, Radarr | | | | Whether a title is in your library or downloading (read only) |

The poll asks your server what changed; no plugin is required. Unrecognised titles wait in a
queue where an admin picks the right one once, for everyone on that server. Media servers live
on your own network, so a public instance does not offer them.

To make Jellyfin itself look like it belongs with Dimfall, there is the
[Dimfall theme for Jellyfin](https://github.com/dimfall/dimfall-jellyfin-theme): one line of custom
CSS in Jellyfin's dashboard, MIT licensed, not affiliated with Jellyfin
([`themes/jellyfin`](themes/jellyfin/README.md)).

For anything else there is a REST API with an OpenAPI description (`/api/v1/openapi.json`) that
takes bearer tokens as well as the app's own session.

## Quick start

### Docker Compose

```bash
mkdir dimfall && cd dimfall
curl -O https://raw.githubusercontent.com/dimfall/dimfall/main/deploy/compose.yml
docker compose up -d
docker compose logs | grep "Setup code"
```

1. Open `http://<your-server>:8080` and enter the one-time **setup code** from the log. The wizard
   creates the admin account and asks for the address people will use.
2. Add a free [TMDB API key](https://www.themoviedb.org/settings/api) in the wizard's Titles step,
   later under **Manage, Titles (TMDB)**, or set `TMDB_API_KEY` in `compose.yml`. Titles, posters and air dates come from TMDB.
3. For **HTTPS**, put your reverse proxy or a tunnel in front of port 8080. Everything works over
   plain HTTP on a home network, but installing the app, offline use, push notifications and
   passkeys need HTTPS.

Everything lives in one volume, `/data`: the two databases, the image cache, profile photos, the
backups and the secret key that encrypts integration passwords.

### Proxmox VE

On the Proxmox host, this creates a Debian 13 container (1 core, 512 MB, 4 GB), installs Node 24
and the latest release, and prints the setup code:

```bash
bash -c "$(curl -fsSL https://github.com/dimfall/dimfall/releases/latest/download/proxmox.sh)"
```

The installer comes from the same release as the app it installs. To read it first, download it
with `curl -fsSLO` and run `bash proxmox.sh`. `CTID`, `STORAGE`, `RAM`, `DISK` and `NET` change
the defaults, for example `RAM=1024 bash proxmox.sh`.

To update later, run `bash /root/proxmox.sh update` inside the container. It fetches the latest
release, keeps the previous one and rolls back when the new one does not start.

### Unraid, Synology and TrueNAS

The same image in the NAS's own container manager; Unraid has a template in
[`deploy/unraid/dimfall.xml`](deploy/unraid/dimfall.xml). The steps, and the folder permissions,
are on the docs site: [Unraid, Synology and TrueNAS](https://dimfall.github.io/dimfall/install/nas/).

### A public instance

Want to open Dimfall to people outside your household? Set `MODE=public`: sign-up with e-mail
confirmation, a cap on the number of accounts, an operator page and legal pages. The
[configuration reference](https://dimfall.github.io/dimfall/reference/configuration/) lists the settings.

### From source

Node 24 and pnpm: see [`docs/running-locally.md`](docs/running-locally.md).

<details>
<summary><b>Configuration</b></summary>

<br>

Most settings live in the app (the wizard and **Manage**). Environment variables are for what must
be known at start-up, or to pin a value from a compose file. The most used ones:

| Variable | Default | What it does |
| --- | --- | --- |
| `TMDB_API_KEY` | none | TMDB key; a key entered in Manage wins over it |
| `PUBLIC_URL` | set in the wizard | The address people use; needed for links, invites and passkeys |
| `TRUSTED_PROXIES` | none | Addresses of your reverse proxy, allowed to set forwarded headers |
| `PORT` | `8080` | Plain-HTTP port |
| `DATA_DIR` | `/data` (Proxmox: `/var/lib/dimfall`) | Databases, images, backups and the secret key |
| `SMTP_URL`, `MAIL_FROM` | none | E-mail for password resets and notifications |
| `MDBLIST_API_KEY` | none | Scores from IMDb, Rotten Tomatoes, Metacritic and Letterboxd |
| `ALLOW_LOOPBACK_URLS` | `false` | Let integrations reach services on the same host |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

The full list, and how stored settings and variables combine, is in
[engineering §1](docs/engineering.md#1-configuration).

</details>

<details>
<summary><b>Behind a reverse proxy</b></summary>

<br>

Dimfall listens on plain HTTP and leaves certificates to your proxy
([ADR 0012](docs/adr/0012-https-through-the-users-proxy.md)). Set the public address in the wizard
(or `PUBLIC_URL`) and your proxy's address as a trusted proxy.

Caddy:

```caddy
tv.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8080
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name tv.example.com;
    # ssl_certificate ...;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Tailscale, without opening a port: `tailscale serve --bg 8080`.

</details>

<details>
<summary><b>Backups and updates</b></summary>

<br>

- Every night the app backs up both databases and the secret key to `/data/backups` (the last 7
  nightly and 4 weekly), and again before every update that changes the database. Copy that
  folder off the machine, and keep it as safe as a password: it holds the key to your
  integration credentials. The backups hold the profile photos too. To restore one, stop the app
  and run `node server.mjs restore latest` (or a backup's name); it keeps the current state as a
  backup first. Docker: `docker compose run --rm --no-deps app node server.mjs restore latest`.
  Proxmox: `bash /root/proxmox.sh restore latest` in the container.
- Docker: `docker compose pull && docker compose up -d`. Proxmox: `bash /root/proxmox.sh update`
  in the container. Both follow the latest stable release. For a beta, use the `beta` image tag,
  or run the update with `RELEASE_URL` set to that release's `dimfall.tar.gz`.
  The release notes say when a release changes the database. Switch on the update check (in the
  setup wizard or in Manage, under Updates, for stable releases or betas too) and Manage shows
  when a new version is out, with its notes: once a day the server asks GitHub for the latest release and sends no data about your
  instance.
- Every release carries checksums (`SHA256SUMS`) and build provenance for the tarball and the
  image: `gh attestation verify dimfall.tar.gz --repo dimfall/dimfall`.
- Each person can download their own data from their account at any time.

More in [engineering §2](docs/engineering.md#2-backup-and-restore).


</details>

## Architecture

One Node process serves the API and the web app and runs the background jobs, on two SQLite files.
No database server and no native modules, so the same release runs wherever Node 24 runs
([ADR 0003](docs/adr/0003-sqlite-single-process.md)).

```mermaid
flowchart LR
  user["Phone, tablet, desktop<br/>installable web app"]
  proxy["Your reverse proxy<br/>or tunnel (HTTPS)"]

  subgraph app ["Dimfall: one Node 24 process"]
    direction TB
    api["Hono API<br/>/api/v1, OpenAPI"]
    web["Web app<br/>React PWA"]
    jobs["Job loop<br/>metadata, imports, polling,<br/>notifications, backups"]
    db[("SQLite<br/>catalog.db, app.db")]
    api --> db
    jobs --> db
  end

  user --> proxy --> app
  jobs -- "titles, images, air times" --> meta["TMDB, TVmaze"]
  jobs <-->|"history, live plays, write back"| media["Jellyfin, Emby, Plex<br/>(and Tautulli)"]
  api -- "requests, status" --> arr["Seerr, Sonarr, Radarr"]
  jobs -- "push, ntfy, e-mail, webhook" --> notify["Your devices and services"]
```

A public instance runs the same image with `MODE=public`; only a short, listed set of screens
differs between the two modes.

| Layer | Choice |
| --- | --- |
| Runtime | Node 24, one process, no native modules ([ADR 0003](docs/adr/0003-sqlite-single-process.md)) |
| API | Hono with zod and OpenAPI; a typed client generated from the spec ([ADR 0014](docs/adr/0014-api-conventions.md)) |
| Database | SQLite through `node:sqlite`, Drizzle ORM; history stored as watch events ([ADR 0004](docs/adr/0004-event-based-watch-history.md)) |
| Accounts | Better Auth: sessions, bearer tokens, passkeys ([ADR 0009](docs/adr/0009-auth.md)) |
| Domain logic | Pure functions and zod schemas in `packages/core`, shared by server and app ([ADR 0010](docs/adr/0010-pwa-first-capacitor-later.md)) |
| Web app | React 19, Vite, TanStack Query and Router, Tailwind CSS 4, React Aria, Motion ([ADR 0016](docs/adr/0016-ui-foundation.md)), visx for charts |
| Languages | Every string through Paraglide; English first, more welcome |
| Offline and push | Own service worker, offline write queue, web push without a relay ([ADR 0018](docs/adr/0018-notifications-and-web-push.md)) |
| Metadata | TMDB, with TVmaze for air times ([ADR 0005](docs/adr/0005-metadata-tmdb-tvmaze.md)) |
| Distribution | Docker image, Proxmox LXC installer, release tarball ([ADR 0011](docs/adr/0011-distribution-docker-and-proxmox.md)) |
| Tooling | pnpm workspaces, Biome, Vitest, Playwright with axe, dependency-cruiser |

| Folder | What is in it |
| --- | --- |
| `apps/server` | The API, the job loop, integrations and importers |
| `apps/web` | The web app (PWA) |
| `packages/core` | Domain types and logic: Up Next, progress, statistics |
| `packages/api-client` | The client generated from the OpenAPI spec |
| `design/` | Design tokens and brand |
| `deploy/`, `installer/` | Docker Compose files and the Proxmox installer |
| `docs/` | Product document, architecture decisions, engineering conventions |
| `e2e/` | Playwright journeys |
| `themes/jellyfin` | The Dimfall theme for Jellyfin (MIT), also published in its own repository |

## Documentation

| Document | For |
| --- | --- |
| [`apps/docs/`](apps/docs/) | The user documentation: install, HTTPS, using the app day to day, imports, integrations, backups, configuration and API reference. Published as a site with each release: [dimfall.github.io/dimfall](https://dimfall.github.io/dimfall/) |
| [`docs/running-locally.md`](docs/running-locally.md) | Running, trying and testing it on your own machine |
| [`docs/engineering.md`](docs/engineering.md) | Configuration, backups, offline sync, testing, security, releases, the Jellyfin theme |
| [`docs/adr/`](docs/adr/README.md) | Architecture decisions, one file each |

The full index is [`docs/README.md`](docs/README.md).

## Status

Dimfall is in beta, heading for its 1.0 release. The tracker, daily use, imports, statistics,
friends, the public-instance mode and the Jellyfin, Emby and Plex integrations are built. CI tests the
integrations against simulated servers, and Jellyfin and Emby also against the real servers in
their official images; Plex and Tautulli are not yet tested against real servers, so reports
through the integration form are especially welcome. Native apps for iOS and Android are planned on top
of the same code ([ADR 0010](docs/adr/0010-pwa-first-capacitor-later.md)); until then, install the
web app from your browser.

Dimfall is built with extensive help from AI coding tools. The maintainers review and test every
change, and CI runs the full test suite on each one.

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
