---

title: Docker Compose
description: Run Dimfall with Docker Compose on any machine with Docker.
sidebar:
order: 1
---

Dimfall is one container with one volume. The image is built for amd64 and arm64, so it runs on a
regular server, a NAS and a Raspberry Pi 4 or newer. On Unraid, Synology or TrueNAS, see
[Unraid, Synology and TrueNAS](/install/nas/).

## What you need

- Docker with the Compose plugin.
- Little memory: the app caps its own heap at 192 MB. A few GB of disk for the poster cache and the
  backups.
- A free [TMDB](https://www.themoviedb.org/settings/api) key. Titles, posters and air dates come
  from TMDB; you can add the key in the app after the setup.

## Install

```bash
mkdir dimfall && cd dimfall
curl -O https://raw.githubusercontent.com/dimfall/dimfall/main/deploy/compose.yml
docker compose up -d
docker compose logs | grep "Setup code"
```

The file you downloaded is short. Until 1.0 every release is a beta, so it uses the `beta` tag;
from 1.0 on it uses `latest`:

```yaml title="compose.yml"
services:
  app:
    image: ghcr.io/dimfall/dimfall:beta
    restart: unless-stopped
    ports:
      - "8080:8080"
    volumes:
      - app-data:/data
    environment:
      # TMDB_API_KEY: your free key from themoviedb.org (titles, posters, air dates)
      # PUBLIC_URL: https://tv.example.com
      # TRUSTED_PROXIES: 172.18.0.0/16
      LOG_LEVEL: info

volumes:
  app-data:
```

Then open `http://<your-server>:8080` and follow the [setup wizard](/first-steps/setup-wizard/).
The log line with the setup code looks like `Setup code: K7QM-2XRA-9PTD`. A restart before you
finish the wizard prints a new code; the newest one is valid.

## What lives where

Everything is in the volume, mounted at `/data`:

| Path               | What it is                                                             |
| ------------------ | ---------------------------------------------------------------------- |
| `/data/app.db`     | Accounts and everything people track                                   |
| `/data/catalog.db` | Titles, episodes and air dates from TMDB and TVmaze, and the job queue |
| `/data/secret.key` | The key that encrypts stored integration passwords and API keys        |
| `/data/backups/`   | The automatic backups ([Backups](/backup/backups/))                    |
| `/data/images/`    | The poster and backdrop cache, fetched again when it is gone           |
| `/data/avatars/`   | Profile photos people uploaded                                         |

The image runs as the unprivileged `node` user and has a health check on
`/api/health/ready`, so `docker ps` shows when it is ready.

## Settings in the compose file

Most settings live in the app: the wizard and **Settings → Manage**. Environment variables are for
what must be known at start-up, or to pin a value from the compose file. Uncomment the lines you
need, or add others from the [configuration reference](/reference/configuration/), then run
`docker compose up -d` again.

To keep secrets out of `compose.yml`, put them in a `.env` file next to it and refer to them, for
example `TMDB_API_KEY: ${TMDB_API_KEY}`. Give that file `chmod 600`.

## Next

1. [Put HTTPS in front of it](/reverse-proxy/overview/). Everything works over plain HTTP on a
   home network, but installing the app, offline use, push notifications and passkeys need HTTPS.
2. [Invite the people](/first-steps/inviting-people/) who will use it.
3. [Bring your history](/importing/overview/) from the tracker you used before.

Updating is one command: see [Updating](/install/updating/).

:::note[Running a public instance]
To open the server to anyone with open sign-up rather than a private group, set `MODE=public`
(see the [configuration reference](/reference/configuration/)) and put it behind
[a reverse proxy with HTTPS](/reverse-proxy/overview/). A public instance also needs outgoing
e-mail for the sign-up confirmation and a plan for backups.
:::
