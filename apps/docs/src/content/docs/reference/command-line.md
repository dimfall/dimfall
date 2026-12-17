---

title: Command line
description: The commands of the Dimfall server and the Proxmox installer, and the health endpoints.
sidebar:
order: 2
---

## The server

The server is `server.mjs` in the release folder. Without a command it starts the app. Run a command
with the same environment and data folder as the app, while the app is stopped.

| Command                                  | What it does                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node server.mjs`                        | Start the app                                                                                                                                                                                                                                                    |
| `node server.mjs rebuild-derived`        | Recompute every person's statuses and progress from their viewings. Safe to run at any time; only needed when told to in a release note or an issue                                                                                                              |
| `node server.mjs reset-admin [username]` | Print a one-time link that sets a new password for an admin, valid for 24 hours. The username is only needed when there is more than one admin. Without a public address set, it prints the path: open it on the address you use for the app                     |
| `node server.mjs restore`                | List the backups. With `latest`, a backup's name or `--from <folder>`: check that backup, keep the current state as a `…-before-restore` backup, and put the backup in place. Asks first, or `--yes`. Refuses while the app runs ([Restoring](/backup/restore/)) |

How to run it:

```bash
# Docker, in the folder with compose.yml
docker compose stop app
docker compose run --rm --no-deps app node server.mjs rebuild-derived
docker compose start app

# Proxmox, inside the container
systemctl stop dimfall
cd /opt/dimfall && runuser -u dimfall -- env DATA_DIR=/var/lib/dimfall node server.mjs rebuild-derived
systemctl start dimfall
```

For `reset-admin`, run it the same way with `reset-admin` (and the username, if needed) in place
of `rebuild-derived`.
Treat the link like a password: it signs in as the admin once a new password is set.

## The Proxmox installer

| Command                                                    | Where                | What it does                                                                                                                                                                     |
| ---------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bash proxmox.sh`                                          | On the Proxmox host  | Create a new container and install the latest release ([Proxmox VE](/install/proxmox/))                                                                                          |
| `bash /root/proxmox.sh update`                             | Inside the container | Install the latest release, keeping the previous one, and roll back when it does not start ([Updating](/install/updating/))                                                      |
| `bash /root/proxmox.sh restore [latest\|<backup>] [--yes]` | Inside the container | Without a name, list the backups. With one: stop the service, run `restore` as the `dimfall` user, and start the service again if it was running ([Restoring](/backup/restore/)) |

## Health

| Address                 | Answers 200 when                    |
| ----------------------- | ----------------------------------- |
| `GET /api/health`       | The process is up                   |
| `GET /api/health/ready` | The databases are open and migrated |

The Docker image's health check uses `/api/health/ready`; point an uptime monitor at it too.
