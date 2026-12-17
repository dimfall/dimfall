---

title: Backups
description: What Dimfall backs up by itself, where it keeps it, and what you still need to do.
sidebar:
order: 1
---

Dimfall backs up its databases, its secret key and the profile photos by itself. The backups live on the same disk as
the app, so copying them somewhere else is up to you.

## What is made

| Backup              | When                                                                                                     | Kept                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Nightly (scheduled) | Every day at 03:00 in the server's time zone (UTC in Docker unless you set `TZ`), or the hour you choose | The last **7**, plus the newest of each of the **4** weeks before those, so about a month back |
| Manual              | When you press **Run backup now**                                                                        | The last **3**, counted apart from the nightly ones                                            |
| Pre-update          | On the first start of a version that changes the database, before it migrates                            | The last **3**, always                                                                         |
| Before a restore    | When the [restore command](/backup/restore/) replaces the data, of the state it replaces                 | The last **3**, always                                                                         |

## In the app

**Settings → Manage → Backups** shows the last backup and whether it worked, when the next one
runs, and every backup on the server with its date, kind and size.

- **Run backup now** makes a manual backup in the background; the page shows its progress. Only
  one backup runs at a time, so the button waits while another one runs.
- **Daily backup at** sets the hour of the scheduled backup, in the server's time zone (shown
  next to it).
- **Daily backups**, **Weekly backups** and **Manual backups** set how many of each are kept.
  Lowering a number removes the older ones at once. The pre-update and before-restore backups
  are not settings: the last three of each are always kept.

The page has no download button on purpose: a backup holds the secret key, so copies are taken
from the server's disk, as below. A backup that failed shows its error there; a scheduled one
that failed is also listed under the background jobs in **Manage → System**, with **Retry now**.

Each backup is a folder in `backups/` inside the data folder (`/data/backups` in Docker,
`/var/lib/dimfall/backups` on Proxmox), named after the moment it was made, in UTC, and its kind:

```text
backups/
  20261127T030000123Z-nightly/
    app.db
    catalog.db
    secret.key
    avatars/
  20261126T191502004Z-pre-update/
    ...
```

The app keeps running while it backs up: it uses SQLite's online backup. A backup appears under its
name only when it is complete; the leftovers of an interrupted one are removed at the next start.

## What is in it, and what is not

| In every backup                                                        | Not in the backups                                   |
| ---------------------------------------------------------------------- | ---------------------------------------------------- |
| `app.db`: accounts and everything people track                         | `images/`: the poster cache, fetched again by itself |
| `catalog.db`: titles, episodes, air dates                              | Your environment variables and `compose.yml`         |
| `secret.key`: the key to the stored integration passwords and API keys |                                                      |
| `avatars/`: profile photos (empty when nobody has one)                 |                                                      |

:::danger[Keep backups as safe as a password]
Each backup holds everyone's data and the secret key that decrypts the stored integration
credentials (media server keys, Seerr keys, ntfy tokens, the TMDB key). Store copies encrypted, and
do not share them.
:::

## Copy them off the machine

A backup on the same disk does not help when the disk dies. Copy the `backups` folder elsewhere
every day with the tool you already use. With [restic](https://restic.net), which encrypts:

```bash
# Docker: where the volume is on the host (check the name with `docker volume ls`)
DATA=$(docker volume inspect dimfall_app-data -f '{{ .Mountpoint }}')
# Proxmox, inside the container: DATA=/var/lib/dimfall

restic backup "$DATA/backups" && restic forget --keep-daily 7 --keep-weekly 4 --prune
```

On Proxmox, a scheduled backup of the whole container (Datacenter → Backup) works too.

**Test a restore once**, before you need it: see [Restoring](/backup/restore/).

## Each person's own data

Everyone can download their own data at any time, in **Settings → Account → Your data → Download
my data**: one file that imports into any other Dimfall ([Another Dimfall](/importing/dimfall/)).
It is not a backup of the server, but it is a copy that the person holds.

On a public instance the operator is responsible for backups; users see only their own export.

The backup design is in
[engineering §2](https://github.com/dimfall/dimfall/blob/main/docs/engineering.md#2-backup-and-restore).
