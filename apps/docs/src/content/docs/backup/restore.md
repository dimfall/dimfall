---

title: Restoring
description: Restore Dimfall from a backup, and roll back an update that went wrong.
sidebar:
order: 2
---

The server's `restore` command puts a backup back in the data folder while the app is stopped.
There is no restore button in the app on purpose: a broken database may not start the app.
**Settings → Manage → Backups** lists the backups with their date and kind, which helps to pick
one; the command lists them too.

Before it replaces anything, the command:

1. refuses while the app is running on the same data folder;
2. checks the backup: both databases and `secret.key` are there, the databases pass SQLite's
   integrity check, and the backup was not made by a newer version of Dimfall;
3. asks you to confirm, naming what it replaces (or takes `--yes`);
4. keeps the current state as a backup of its own, `…-before-restore`, so the restore can be undone.

Then it puts the databases, `secret.key` and the `avatars` folder of the backup in place. The
last three `…-before-restore` backups are kept.

:::caution
Restoring replaces everything people did since that backup was made. The `…-before-restore` backup
is your way back: `restore <that name>`.
:::

## Docker

In the folder with `compose.yml`. `restore` without a name lists the backups; `latest` is the
newest regular backup, or give a name such as `20261127T030000123Z-nightly`.

```bash
# 1. See the backups (the app may keep running for this)
docker compose run --rm --no-deps app node server.mjs restore

# 2. Stop the app, restore, start it again
docker compose stop app
docker compose run --rm --no-deps app node server.mjs restore latest
docker compose start app
docker compose logs -f app
```

`docker compose run` gives the command a terminal, so it asks before it restores. In a script, add
`--yes`. It runs as the image's `node` user, which owns the data, so file ownership stays right.

## Proxmox

Inside the container, the installer does the stopping and starting for you:

```bash
bash /root/proxmox.sh restore            # list the backups
bash /root/proxmox.sh restore latest     # stop, restore the newest backup, start
```

Or by hand, as the `dimfall` user (as root, the command refuses: the files would belong to root and
the service could not open them):

```bash
systemctl stop dimfall
cd /opt/dimfall && runuser -u dimfall -- env DATA_DIR=/var/lib/dimfall node server.mjs restore latest
systemctl start dimfall
journalctl -u dimfall -f
```

## Options

| Command                   | What it does                                                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `restore`                 | List the backups: name, kind, date, size, and whether a file is missing                                                                |
| `restore latest`          | Restore the newest complete backup that is not a `…-before-restore` one                                                                |
| `restore <name>`          | Restore that backup from the `backups` folder                                                                                          |
| `restore --from <folder>` | Restore a backup folder copied from elsewhere ([Moving to a new server](/backup/moving/))                                              |
| `--yes`                   | Do not ask; needed when there is no terminal                                                                                           |
| `--no-safety-backup`      | Skip the `…-before-restore` backup. Only for when the current data is so damaged that it cannot be backed up, and you accept losing it |

It exits with 0 when it restored (or listed), 1 when it refused or failed, and 2 for a wrong
option. When it refuses, nothing in the data folder has changed.

## When it says the app is running

The app keeps a small `dimfall.lock` in the data folder while it runs and touches it every
10 seconds. Stop the app (`docker compose stop app`, or `systemctl stop dimfall`) and run the
command again. A lock left behind by an app that crashed is ignored by itself: on the same machine
at once, from another container after 30 seconds.

## Check

Open the app and sign in. When the backup was made by an older version, the app migrates it on
start, after making a new pre-update backup. A backup made by a newer version is refused: update
Dimfall first.

## Rolling back an update

An update that changes the database makes a pre-update backup first. Going back to the version you
ran before means both the old version and that backup.

| Install | Steps                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Docker  | In `compose.yml`, change `latest` to the version you ran before, such as `ghcr.io/dimfall/dimfall:1.2.3`. `docker compose stop app`, then restore the newest `…-pre-update` backup with the old image as above (`restore <name>`), then `docker compose up -d`                                                                                                                                                    |
| Proxmox | The installer already rolls back by itself when the new release does not start. When it did start but you want the old one back: `systemctl stop dimfall`, then `rm -rf /opt/dimfall && mv /opt/dimfall.previous /opt/dimfall`, and `bash /root/proxmox.sh restore <name>` with the newest `…-pre-update` backup (it starts the app again only when it was running, so `systemctl start dimfall` afterwards) |

Release notes say at the top when a release changes the database. When it does not, going back is
only the first half: the old version with the data as it is.

## By hand

When the command cannot run at all, the same steps by hand, with the app stopped, in the data
folder: keep the current `app.db*`, `catalog.db*`, `secret.key` and `avatars` aside; remove
`app.db-wal`, `app.db-shm`, `catalog.db-wal`, `catalog.db-shm` and `avatars`; copy `app.db`,
`catalog.db`, `secret.key` and `avatars` from the backup folder in; on Proxmox give them to the
`dimfall` user (`chown -R dimfall:dimfall …` and `chmod 600 secret.key`).

## Only the secret key is missing

When `secret.key` is gone but the databases are there, the app refuses to start and says so: it
will not make a new key that cannot read the stored credentials. Copy `secret.key` from any backup
folder of the same server back into the data folder and start again.
