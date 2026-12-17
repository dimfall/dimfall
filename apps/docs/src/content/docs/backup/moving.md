---

title: Moving to a new server
description: Move a whole Dimfall server, or only your own history, to another machine or install type.
sidebar:
order: 3
---

## The whole server

Everything that matters is in the data folder, and the same data works with Docker and with
Proxmox. Use the same version (or a newer one) on the new machine.

1. **Install Dimfall on the new machine**, but do not run the setup wizard. With Docker, start and
   stop it once so the volume exists: `docker compose up -d && docker compose stop`. On Proxmox, run
   the installer and then `systemctl stop dimfall` in the container.
2. **On the old machine, stop the app** and copy a backup folder off it: make one first with
   **Run backup now** in **Settings → Manage → Backups**, then take the newest folder from
   `backups/` (it holds `app.db`, `catalog.db`, `secret.key` and `avatars`). Stop the app after
   the backup, so nothing changes after it was made.
3. **On the new machine, restore that folder** with `restore --from`, which checks it and puts it
   in place of the fresh databases ([Restoring](/backup/restore/)):

   ```bash
   # Docker: put the folder next to compose.yml, readable by uid 1000 (the image's node user), then
   docker compose run --rm --no-deps -v "$PWD/<backup>:/import:ro" app \
     node server.mjs restore --from /import

   # Proxmox: copy the folder into the container, for example to /tmp/<backup>, then
   chown -R dimfall:dimfall /tmp/<backup>
   cd /opt/dimfall && runuser -u dimfall -- env DATA_DIR=/var/lib/dimfall \
     node server.mjs restore --from /tmp/<backup>
   ```

4. **Start the app** and sign in with your usual account.
5. **Point your reverse proxy and DNS** at the new machine. If the address changed, update the
   public address in **Settings → Manage → Server**: invitation links, the calendar links people
   added to their calendar apps and media server webhooks all use it.

The copied `secret.key` is what lets the new server read the stored media server and integration
keys, so nobody has to enter them again.

| From    | To               | Data folder                                                                                 |
| ------- | ---------------- | ------------------------------------------------------------------------------------------- |
| Docker  | Docker           | The `app-data` volume, mounted at `/data`                                                   |
| Proxmox | Proxmox          | `/var/lib/dimfall` in the container (or back up and restore the whole container in Proxmox) |
| Docker  | Proxmox, or back | The same files; on Proxmox owned by `dimfall`, in Docker by the `node` user (uid 1000)      |

## Only your own history

To move from a public instance to your own server or back, or to start fresh on a server someone
else runs, take your own export: [Another Dimfall](/importing/dimfall/). Friends, comments and
anything shared with them do not come along that way.
