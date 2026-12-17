---

title: Proxmox VE
description: Install Dimfall in its own LXC container on Proxmox VE with one command.
sidebar:
order: 2
---

The installer creates a small Debian 13 container, installs Node 24 and the latest release in it,
starts Dimfall as a systemd service and prints the setup code. It works on
`amd64` and `arm64` hosts: it takes the Debian template for your host's architecture. The
container is unprivileged, with nesting on, as Debian 13's systemd needs.

## Install

Run this in a shell **on the Proxmox host** (not in a container):

```bash
bash -c "$(curl -fsSL https://github.com/dimfall/dimfall/releases/download/v1.0.0-beta.7/proxmox.sh)"
```

The command fetches the installer from a release (until 1.0 the newest beta, named in the
command), the same file that release lists in its `SHA256SUMS` and signs with a build attestation. To check it and read it
before you run it:

```bash
curl -fsSLO https://github.com/dimfall/dimfall/releases/download/v1.0.0-beta.7/proxmox.sh
curl -fsSLO https://github.com/dimfall/dimfall/releases/download/v1.0.0-beta.7/SHA256SUMS
sha256sum -c --ignore-missing SHA256SUMS
gh attestation verify proxmox.sh --repo dimfall/dimfall   # optional, needs the GitHub CLI
less proxmox.sh
bash proxmox.sh
```

Before it unpacks anything, the installer checks the download against the release's `SHA256SUMS`
file and stops if they do not match. When it is done it prints the address and the code:

```text
==> Open http://192.0.2.15:8080 and enter this setup code:
Setup code: K7QM-2XRA-9PTD
```

Open that address and follow the [setup wizard](/first-steps/setup-wizard/).

## Choosing the container's settings

Set these in front of the command to change the defaults, for example
`RAM=1024 DISK=8 bash proxmox.sh`:

| Variable      | Default                            | What it sets                                                                                   |
| ------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| `CTID`        | The next free ID                   | The container ID                                                                               |
| `STORAGE`     | `local-lvm`                        | Where the container's disk is created                                                          |
| `RAM`         | `512`                              | Memory in MB                                                                                   |
| `DISK`        | `4`                                | Disk size in GB                                                                                |
| `NET`         | `name=eth0,bridge=vmbr0,ip=dhcp`   | The network line passed to `pct create --net0`                                                 |
| `RELEASE_URL` | The latest stable `dimfall.tar.gz` | A different release, such as a beta's `dimfall.tar.gz`; a `SHA256SUMS` file must sit beside it |

The container is unprivileged, has one core, starts at boot, and is named `dimfall`. The template
is the newest `debian-13-standard`, downloaded to the `local` storage when it is not there yet.

## Inside the container

| Path                                  | What it is                                                                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `/opt/dimfall/`                       | The release: `server.mjs`, the migrations and the web app                                                                                |
| `/opt/dimfall.previous/`              | The release before the last update, kept for a rollback                                                                                  |
| `/var/lib/dimfall/`                   | The data folder (readable only by the `dimfall` user): databases, `secret.key`, `backups/`, the image cache, `avatars/` (profile photos) |
| `/etc/systemd/system/dimfall.service` | The service, running as the `dimfall` user                                                                                               |
| `/root/proxmox.sh`                    | The installer itself, for `update` later                                                                                                 |

Useful commands, run in the container (`pct enter <ctid>` on the host):

```bash
systemctl status dimfall          # running?
journalctl -u dimfall -f          # the log
journalctl -u dimfall | grep "Setup code" | tail -1   # the setup code again
```

To set an environment variable from the [configuration reference](/reference/configuration/), add
it to the service with `systemctl edit dimfall`:

```ini
[Service]
Environment=TMDB_API_KEY=eyJ...
```

Then `systemctl restart dimfall`.

## Next

1. [Put HTTPS in front of it](/reverse-proxy/overview/).
2. [Invite the people](/first-steps/inviting-people/) who will use it.
3. To update later, see [Updating](/install/updating/).
