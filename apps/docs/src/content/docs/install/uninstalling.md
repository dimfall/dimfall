---
title: Uninstalling
description: Remove Dimfall from Docker or Proxmox, and keep your data first if you want it.
sidebar:
  order: 5
---

:::caution
Removing the data folder deletes every account and everything tracked on the server. Keep what you
want first.
:::

## Keep what you want first

- **Each person:** download your own data in **Settings → Account → Your data → Download my
  data**. That file imports into any other Dimfall, public or self-hosted
  ([Dimfall export](/importing/dimfall/)).
- **The whole server:** copy the newest folder in `backups/` (or the whole data folder) somewhere
  safe. See [Moving to a new server](/backup/moving/).

## Docker

In the folder with `compose.yml`:

```bash
docker compose down        # stops and removes the container, keeps the data volume
docker compose down -v     # also deletes the data volume: everything is gone
docker image rm ghcr.io/dimfall/dimfall:latest
```

## Proxmox

The app lives alone in its container, so removing the container removes everything. On the
Proxmox host:

```bash
pct stop <ctid>
pct destroy <ctid>
```

## Anything else to tidy up

- Your reverse proxy's entry for Dimfall, and its DNS record.
- Webhooks you added in Jellyfin, Emby or Plex for Dimfall: they will fail once the server is gone.
- The private calendar link in your calendar app.
