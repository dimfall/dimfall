---
title: Unraid, Synology and TrueNAS
description: Run Dimfall on a NAS with its own container manager.
sidebar:
  order: 3
---

Dimfall is the same container everywhere: the image `ghcr.io/dimfall/dimfall:beta`, port 8080 and one
folder for its data, mounted at `/data`. The image runs as uid 1000 (the `node` user), so that
folder must be writable by uid 1000. After the start, read the setup code from the container's log
and follow the [setup wizard](/first-steps/setup-wizard/).

## Unraid

Add the template from the repository: in **Docker → Add Container**, paste
`https://raw.githubusercontent.com/dimfall/dimfall/main/deploy/unraid/dimfall.xml` as the template URL,
or save that file to `/boot/config/plugins/dockerMan/templates-user/` and pick **Dimfall** from the
list. The data goes to `/mnt/user/appdata/dimfall`. Before the first start, give that folder to
uid 1000:

```bash
mkdir -p /mnt/user/appdata/dimfall && chown 1000:1000 /mnt/user/appdata/dimfall
```

The setup code is in the container's log (the log icon next to it on the Docker page).

## Synology (Container Manager)

1. In File Station, make a folder for the data, for example `docker/dimfall`.
2. In **Container Manager → Project → Create**, choose that folder, and paste the
   [compose file](/install/docker/#install) with the volume changed to the folder:
   `- /volume1/docker/dimfall:/data`.
3. The folder must be writable by uid 1000. Over SSH:
   `sudo chown 1000:1000 /volume1/docker/dimfall`.
4. Build and start the project; the setup code is in the container's log.

Behind a reverse proxy, note what we measured on a Synology with Container Manager: a visitor on
the local network reached a published container port as the Docker network's gateway address, not
as their own. A proxy that runs in a container then sees every visitor as that gateway, so
Dimfall's per-address limits cannot tell people apart. A proxy that runs on the NAS itself, outside
Docker, receives the connection directly and sees the real address. Either way, trust the
project's own network range as described in [Reverse proxy](/reverse-proxy/overview/).

## TrueNAS SCALE

Use **Apps → Discover Apps → Custom App** (or install the compose file with **Install via YAML**):
image `ghcr.io/dimfall/dimfall`, tag `latest`, port 8080, and a host path for `/data` on a dataset
whose owner you set to uid 1000 in its permissions. The setup code is in the app's logs.

## Updating

Pull the new image and recreate the container, the way the NAS does it for any container: on
Unraid **Check for Updates** on the Docker page, on Synology **Project → Action → Build** after
pulling, on TrueNAS the app's **Update**. The server makes a backup before it migrates the
database ([Updating](/install/updating/)).
