# 11. One arch-independent tarball → Docker image and Proxmox LXC installer

- Status: accepted
- Date: 2026-10-07 (revised the same day: simpler after ADR 0003; revised 2026-10-09:
  community-scripts submission path; revised 2026-11-27: the release assets and their stable names,
  the image built from the same release directory, and the one-line install from the release;
  revised 2026-11-27 again: the update check built, and the installer tested in a Debian 13
  container on every pull request; revised 2026-11-27 once more: admins are notified of a new
  release)

## Context

Many target users run Proxmox and expect a one-line helper script like the community-scripts
collection. Those scripts install apps natively in an LXC rather than running Docker inside the
container. Everyone else expects Docker Compose. After ADR 0003, the app is one Node process with
SQLite and no native modules.

## Decision

- Every release produces **one tarball**: the bundled server (one JS file plus migrations) and the
  built web app. It is architecture-independent and needs only Node 24. It is attached to the
  GitHub release twice, as `dimfall.tar.gz` (a stable name, so
  `releases/latest/download/dimfall.tar.gz` is always the latest stable release) and as
  `dimfall-<version>.tar.gz`, next to the installer `proxmox.sh` and a `SHA256SUMS` file
  ([engineering §9](../engineering.md#9-releases)).
- **Docker:** a multi-arch image (amd64, arm64) on GHCR. It contains Node 24 and the release
  directory, with `/data` as the one volume. The release workflow builds the release directory
  once and every architecture's image copies it as it is (a named build context replaces the
  Dockerfile's build stage), so the tarball and the images hold the same files.
  `deploy/compose.yml` is one service.
- **Proxmox:** `installer/proxmox.sh`, run with one command on the Proxmox host, straight from the
  latest release:
  `bash -c "$(curl -fsSL https://github.com/dimfall/dimfall/releases/latest/download/proxmox.sh)"`.
  Inside the container it puts a copy of itself for `update`: the file when it was run from one,
  otherwise rebuilt from its own loaded functions (piped in, there is no file to copy). It:
  1. asks a few questions, or uses defaults: CT ID, storage, 512 MB RAM, 4 GB disk, DHCP or a
     static IP, domain yes/no;
  2. creates an unprivileged Debian 13 LXC;
  3. installs Node 24 and unpacks the tarball into `/opt/<app>`, with data in `/var/lib/<app>`;
  4. creates **one** systemd unit;
  5. prints the URL of the setup wizard and the matching reverse-proxy snippet.
- Running the script inside the LXC (`update`) fetches the latest stable release
  (`dimfall.tar.gz` from GitHub's latest release, the same release the in-app update check
  reads) and restarts. `RELEASE_URL` picks another release, such as a beta's tarball. The app
  itself takes the pre-update backup of the databases, the key and the profile photos on start-up when migrations
  are pending. If the new release does not start, the script puts the previous release back;
  restoring the databases from that backup is `bash /root/proxmox.sh restore <backup>`, which
  stops the service, runs the server's `restore` command as the app user and starts it again
  ([engineering §2](../engineering.md#2-backup-and-restore)); the System page in Manage lists
  the backups.
- The script follows community-scripts conventions, so at v1.0 it can be split into their pair
  (`ct/<app>.sh` creates the container, `install/<app>-install.sh` installs inside it) and
  submitted to their DevScripts testing repository.
- The in-app **update check is opt-in**. It is an outgoing call to GitHub, and the privacy promise
  is "no calls except metadata and your integrations". It exists only on self-hosted servers (the
  operator deploys a public instance); the admin switches it on in the setup wizard or in Manage,
  under Updates, and picks a channel: stable, or beta too. When it is on, the server asks GitHub's
  API for the latest release (`/repos/<owner>/<repo>/releases/latest`; for beta the first page of
  `/releases`) at most about once a day (an hourly job asks when the last answer is 23 hours old),
  and when the admin presses Check now (answered from the cache within a minute). The request
  carries nothing about the instance: no version, no ID, a generic User-Agent, and the ETag of the
  previous answer, so an unchanged one is a 304 that GitHub does not count against its rate limit;
  a rate limit is waited out until GitHub's reset. It goes through the outgoing-request policy
  ([engineering §7.2](../engineering.md#72-outgoing-requests-to-user-supplied-urls-ssrf)), runs as a
  job, and never holds up start-up or a request. Manage then shows the running version, the newest
  release with its notes as plain text, a warning when the notes say it migrates the database, and
  how to update. A development build (`0.0.0`), or a build whose repository is still the
  placeholder, asks nothing. Every admin gets one `update_available` notification per version
  (the newest version announced is kept in the instance setting `updateAnnounced`; a beta only on
  the beta channel), through the normal notification channels (engineering §9).

## Consequences

- CI runs the LXC install script inside a Debian 13 container on every pull request and on
  `main`, and a release is only built from a commit whose CI passed
  ([ADR 0015](0015-branching-and-ci.md)). `installer/test-lxc.sh` runs the in-container part
  (`--in-container`) in `debian:trixie` with systemd as PID 1 (a privileged Docker container on
  the host's network), from this commit's release tarball served locally: it checks the service,
  the system user, the folders and the unit, updates to a second tarball, and updates to a broken
  one, which must roll back. The host step (`pct`, templates) is covered by
  `installer/test-proxmox.sh` with fake Proxmox tools (the copy pushed into the container, run
  from a file and piped in); what only a real Proxmox host shows (an unprivileged LXC's limits) is
  checked by hand before a release. The image built from a prebuilt release directory is started
  like the one built from source.
- There is no database server to install, tune or upgrade.
- Unraid and TrueNAS templates come later and use the Docker image.
