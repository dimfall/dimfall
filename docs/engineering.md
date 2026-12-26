# Engineering conventions

First written 2026-10-09 and kept current since. How the app is built, tested, configured, secured and released. The
architecture decisions behind it are in [`adr/`](adr/README.md); this document holds the working
conventions that follow from them. API conventions are in [ADR 0014](adr/0014-api-conventions.md),
branching and CI in [ADR 0015](adr/0015-branching-and-ci.md).

## 1. Configuration

Environment variables are read and validated (zod) in one module at start-up. An invalid value
stops the server with a clear message. Settings that users change at runtime (public URL, trusted
proxies, metadata key, SMTP, auth providers, backup retention and schedule) live in the database
and are edited in the wizard or the admin UI. The environment holds what must be known before the
database opens, plus optional overrides: when `PUBLIC_URL` or `TRUSTED_PROXIES` is set, it is used
instead of the stored value (for setups configured from a compose file), and the admin UI shows
the field as set by the environment. `TMDB_API_KEY` is the exception: a key set in the admin UI
wins over it.

| Variable | Default | Meaning |
| --- | --- | --- |
| `MODE` | `selfhosted` | `selfhosted` or `public`: a public instance has open sign-up with e-mail confirmation, an account cap, an operator page, legal pages and a strict outgoing-URL policy |
| `PUBLIC_URL` | (unset: the wizard stores it) | Optional override of the stored public URL, the URL users reach the app on; needed for links, webhooks and passkeys ([ADR 0012](adr/0012-https-through-the-users-proxy.md)) |
| `PORT` | `8080` | Plain-HTTP port; HTTPS is the proxy's job (ADR 0012) |
| `DATA_DIR` | `/data` | Databases, images, backups and the secret key. The Docker image uses `/data` (one volume); the LXC installer sets `/var/lib/<app>` ([ADR 0011](adr/0011-distribution-docker-and-proxmox.md)) |
| `TRUSTED_PROXIES` | (unset: stored value; none until the admin sets one) | Optional override of the stored list of proxies that may set forwarded headers (ADR 0012) |
| `WORKER` | (unset) | `off` starts the process without the job loop (troubleshooting, tests, the server commands); the System page then says the jobs are paused. No other value: there is no jobs-only process (decided 2026-11-27, [ADR 0003](adr/0003-sqlite-single-process.md)) |
| `WEB_DIR` | `web/` next to the server | Directory of the built web app that the server serves. Release builds, the Docker image and the LXC all use the default |
| `MAX_ACCOUNTS` | no cap | Public instance: how many accounts it takes (the operator is not counted). The operator can change it and close sign-up from the operator page; that stored value wins |
| `MDBLIST_API_KEY` | none | IMDb, Rotten Tomatoes, Metacritic and Letterboxd scores on title pages, through MDBList. Free key at mdblist.com (Preferences, API key); 1,000 requests a day. Scores are cached per title and refreshed weekly by a job, never fetched on a page view |
| `SUPPORT_URL` | the project's Buy Me a Coffee page | The https link for the "Support the project" entry in About and Settings, in both modes; `off` shows no entry |
| `ALLOW_LOOPBACK_URLS` | `false` | Self-hosted: let addresses people enter (ntfy, webhooks, Seerr, Sonarr, Radarr, media servers) reach this machine, for a service on the same host. Link-local and cloud metadata stay closed; ignored on a public instance (§7.2) |
| `SMTP_URL`, `MAIL_FROM` | none | E-mail for verification and password reset: required on a public instance, optional on self-hosted. Override the stored setting, like `PUBLIC_URL` |
| `TMDB_API_BASE`, `TMDB_IMAGE_BASE`, `TVMAZE_API_BASE` | TMDB and TVmaze themselves | For tests and mirrors only: where the TMDB API, its images and TVmaze are fetched from. The end-to-end tests point them at `scripts/fake-tmdb.mjs` |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `IMAGE_CACHE_MAX_MB` | `2048` | LRU limit of the poster and backdrop cache ([ADR 0005](adr/0005-metadata-tmdb-tvmaze.md)) |
| `TMDB_API_KEY` | (unset) | Metadata key. Order: a key set in the admin UI wins, then this variable, then a project key built into the release; releases ship without one for now, so without the first two metadata is unavailable until a key is entered in Settings ([ADR 0005](adr/0005-metadata-tmdb-tvmaze.md)) |

`apps/server/src/config.ts` is the single source of these variables: each carries its description,
and the docs site's configuration reference is generated from it (`pnpm gen:config-docs`, §12); a
server test fails when that page is out of date. `MDBLIST_API_BASE` (for tests) is listed there too.

Variables for the iOS push relay will be added here when it exists.

### 1.1 The secret key

- Generated at install (first start) as `DATA_DIR/secret.key`, readable only by the app user.
- Encrypts integration credentials at rest.
- **Included in every backup** (decided 2026-10-09): a restore on a new server works
  without re-entering integration passwords. The admin UI and the docs say that backups must be
  kept as safely as a password.
- Rotation: a `rotate-key` server command re-encrypts all credentials with a new key and keeps the old one
  until it finishes (planned; the server commands today are `rebuild-derived`, `reset-admin` (§3) and `restore` (§2)).

## 2. Backup and restore

| What | When | Kept (default) |
| --- | --- | --- |
| Nightly (scheduled) backup of `catalog.db`, `app.db`, `secret.key` and the profile photos (`avatars/`) to `DATA_DIR/backups` | Every day at the hour the admin chose (default 03:00 server time) | Last **7** nightly and **4** weekly |
| Pre-update backup | Same contents as the nightly backup, before every migration | Last **3** (fixed) |
| Manual backup ("Run backup now") | On request, same contents | Last **3**, counted apart from the nightly ones |
| Safety backup before a restore (`before-restore`) | Made by the restore command of the state it replaces, same contents | Last **3** (fixed) |
| Personal export (JSON) | On request, per user | Not kept on the server |

The admin sets the schedule and the retention in Settings, on the Backups page, which
also shows the last backup and its result, the next scheduled one, the list of backups (date, kind,
size) and "Run backup now". The settings are one instance setting (`backups` in `app.db`: the hour
0–23 in the server's time zone, 1–30 nightly, 0–12 weekly, 1–10 manual); there are no environment
variables for them, so the stored value is the only source. The pre-update count is fixed at 3
 and not a setting. Fewer to keep takes effect at once; a new hour moves the waiting job.
Only one backup runs at a time: "Run backup now" runs in the background and is refused (409
`backup_running`) while another runs, and the scheduled backup waits for a manual one to finish.
The last result (time, kind, success or the error) is kept in `app.db`. A backup is never
downloaded through the browser: it holds the secret key, and whoever needs a copy has the
server's disk (decided 2026-11-27). On a public instance the backup settings and list
are not shown; the operator copies the same folder off-site.
Weekly backups are the newest nightly backup of each of the 4 weeks before the 7 nightly ones,
so together they reach back about a month. A backup is written to a `.partial` folder and renamed
when complete; leftovers of an interrupted backup are removed at the next start. A periodic job
that fails keeps its error for the System page and tries again at its next run.
Backups use SQLite's online backup API, so the app keeps running. On a public instance the operator
is responsible for off-site backups; users see only the personal export.

**Public instance:** an erased account disappears from the operator's backups when those age out
(off-site retention is documented in the privacy policy).

**Restore** (built 2026-11-28): `node server.mjs restore [<backup>|latest|--from <folder>] [--yes]`
(`node apps/server/src/index.ts restore …` in development) runs while the server is **stopped**
(decided 2026-11-28; the earlier plan had it stop the job loop of a running server, but a
running server holds the database files open). Restoring from the UI is not offered, because a
broken database may not start the UI; the System page says that restoring happens on the server
and points to the docs site's restore page.

- **Without a backup** it lists the backups: name, kind, date, size, and a missing file.
  `latest` is the newest complete backup that is not a `before-restore` one; `--from` takes a
  backup folder copied from elsewhere (moving servers).
- **The lock:** the server writes `DATA_DIR/dimfall.lock` (process ID, host name, kind) at start,
  touches it every 10 s and removes it at a clean stop. The command refuses while the lock is
  live and prints the stop commands for Docker and Proxmox. A lock is stale when its heartbeat is
  older than 30 s, or at once when it was written on the same host by a process that no longer
  exists (or by the current process ID, as a restarted container is PID 1 again). The command
  holds a lock of its own kind while it runs, and the server refuses to start during a live
  restore. A process that starts while a live server lock is there (`reset-admin` or
  `rebuild-derived` beside a running server) leaves that lock alone and never removes it; it
  writes its own only once the other lock has gone stale.
- **Checks before anything changes:** it copies the backup into a staging folder inside the data
  folder (`.restore-<time>`) and checks the copies: `app.db`, `catalog.db` and `secret.key`
  present, `PRAGMA integrity_check` is `ok` on both databases, the key is 32 bytes of hex, and no
  migration recorded in the backup is unknown to this build (otherwise: "made by a newer version,
  update first"). An older backup is fine; the next start migrates it after a pre-update backup
  as usual.
- **Confirmation:** `--yes`, or on a terminal a typed `yes` after it names what is replaced.
  Without a terminal and without `--yes` it refuses.
- **Safety backup:** it keeps the current state as a `<time>-before-restore` backup with the same
  online backup as the others, so a restore can itself be undone (`restore <that name>`). The last
  **3** are kept, counted on their own like the pre-update ones and not a setting. When the
  current data cannot be backed up, it stops; `--no-safety-backup` skips this for damaged data.
  An empty data folder has nothing to keep.
- **The swap:** it removes the `-wal` and `-shm` files of the replaced databases, renames the
  staged `app.db`, `catalog.db` and `secret.key` (mode 600) into place and replaces `avatars/`;
  renames within one folder are as atomic as the filesystem allows. Exit codes: 0 done or listed,
  1 refused or failed (nothing changed when it refused), 2 a wrong option. It prints no secrets.
- **Users:** it must run as the server's user, so the files keep their owner. As root it refuses,
  unless the data folder itself belongs to root. Docker: `docker compose run --rm --no-deps app
  node server.mjs restore …` (the image's `node` user; the image has no entrypoint, so the command
  is given in full). Proxmox: `bash /root/proxmox.sh restore …`, which stops the service, runs the
  command with `runuser -u dimfall` and starts the service again when it was running.

The docs site's restore page (`apps/docs/src/content/docs/backup/restore.md`, §12) has the
commands for Docker and Proxmox, restoring onto a new server, rolling back a failed update
and a short by-hand fallback.

## 3. Account recovery

- **With e-mail configured** (always on a public instance): the usual reset link by e-mail. E-mail goes out
  over SMTP (`SMTP_URL`, `MAIL_FROM`); on a public instance through the operator's own domain with SPF, DKIM
  and DMARC, via a transactional provider (recommended: mail from your own domain reaches the inbox, an own
  mail server mostly lands in spam and needs upkeep) or an own mail server. It is one SMTP setting,
  so the provider can be swapped later.
- **Self-hosted without e-mail:** the admin creates a one-time reset link for a user in user
  management and passes it on. The link expires after 24 hours.
- **The admin's own account:** `node server.mjs reset-admin` on the server (in development `node apps/server/src/index.ts reset-admin`) prints a one-time reset link
  (24 hours, the same kind as above). With several admins, `reset-admin <username>` says
  which one. Whoever can run commands on the server owns it anyway. Another admin can also make
  the link in user management. On a self-hosted server an admin makes someone else admin (or a
  member again) there; the last admin that stays can never be demoted, and the check and the change
  happen in one step. The operator of a public instance is not one of the users, so there is no such action there.

### 3.1 Export and deleting an account

- **Export:** `GET /api/v1/account/export` returns one JSON file with the person's own account,
  preferences, viewings (tombstones included), statuses, opinions, notification settings and list,
  push device names and the calendar link's date, and, once comments exist, the person's comments
  ([ADR 0021](adr/0021-episode-comments-layers-and-erasure.md)). Never passwords, tokens, push keys or hashes.
  Times are milliseconds since 1970 (UTC).
- **Delete:** `POST /api/v1/account/delete` needs the password (five wrong tries per 15 minutes,
  then a pause). Self-hosted erases at once. A public instance signs the person out everywhere, mails them,
  and erases after 14 days; any new session (a sign-in) cancels it. An hourly job erases the due
  accounts, and every user-owned row goes with the account through the foreign-key cascades. A
  test checks that no table with a `user_id` keeps a row. One exception once comments exist: a
  comment that has replies stays as an empty placeholder with no text and no author, so the
  replies keep their context ([ADR 0021](adr/0021-episode-comments-layers-and-erasure.md)); the
  test allows exactly that row shape and nothing with an author.
- The only admin cannot delete themselves (409 `last_admin`): hand over first.
- Copies in the operator's backups age out with their retention.

## 4. Offline sync and conflicts

Builds on [ADR 0004](adr/0004-event-based-watch-history.md).

- **Watch events are never lost.** Every mark made offline is uploaded; duplicates from several
  devices are merged by the dedup rules in ADR 0004.
- **Everything else** (ratings, reactions, statuses, list edits, review text, settings): **the
  most recent change wins**, per field, by the time of the change on the device. Each write also
  carries the device clock at the moment of sending; the server takes that offset out, and never
  stores a change time later than its own clock, so a device that runs ahead cannot hold a field.
  Ratings, reactions and reviews are built this way (`applyOpinionChange` and `changeTime` in
  `packages/core`).
- **Deletes** are tombstones and win over an older edit. A delete of an event the server has not
  seen yet (an undo of a mark that overtook the mark in a queue) is remembered, and the late create is
  refused, so the undo sticks.
- **Undo of a removal** brings the same events back with a new change number, so a tombstone is
  not final: clients apply the latest state of each event ([ADR 0004](adr/0004-event-based-watch-history.md)).
  Restoring also forgets a remembered early delete, so a create still in a queue is accepted.
- **The sync cursor** is a change sequence the server hands out with every write, never a clock
  time, so a server clock that steps back or two writes in one millisecond cannot hide a change.
- **Date-driven state** (an episode airing, a series going quiet) is updated by an hourly sweep,
  since no event triggers it.
- **A device offline longer than the tombstone purge (90 days)** does a full resync: it first
  uploads its pending changes, then replaces its local data with the server's.

## 5. Testing

Tests are written first for domain logic and server behaviour.

| Layer | Tool | Covers | Runs |
| --- | --- | --- | --- |
| Unit | Vitest | `packages/core`: Up Next, statistics, matching, dedup, conversions | Every PR |
| Integration | Vitest + a temporary SQLite file per test file | Server routes through the real API, migrations, jobs, importers and adapters against recorded fixtures (ADR 0006) | Every PR |
| End-to-end | Playwright, phone viewport first | The key flows against a seeded server | Every PR and `main` |
| Accessibility | axe in Playwright on every screen | WCAG 2.1 AA rules that can be automated | Every PR |
| Visual regression | Playwright snapshots | Components and key screens | Planned, not in CI yet |
| Performance | API timing on seeded data; the initial JS budget at build; page metrics by hand | The budgets: Up Next, a title page and statistics for 20,000 watched episodes, plus the same 150 ms check for the diary (`test:perf`), initial JS (`check:budget`); LCP, CLS and long tasks per screen ("Page performance" below) | Every PR (timing and JS budget); page metrics before a release |
| Install | `installer/test-lxc.sh`: `debian:trixie` with systemd as PID 1 (privileged Docker, host network) | The installer's in-container part from this commit's release tarball served locally: Node 24 from NodeSource, the system user, `/opt` and `/var/lib`, the hardened unit, health; then `update` to a second tarball (the previous one kept, the data still there) and to a broken one, which rolls back (ADR 0011) | Every PR and `main` |
| Upgrade | `scripts/upgrade-test.mjs`, the fake TMDB | The previous release (below) on an empty data folder, filled through the API; then this commit on the same folder: the pre-update backup with both databases, the key and the profile photos, every migration applied, the same answers from Up Next, Library, the title pages, the diary and lists, again after `rebuild-derived`, and after `restore` put the pre-update backup back with a `before-restore` backup and the next start migrated it again (ADR 0004) | Every PR and `main` |
| Installer host step | `installer/test-proxmox.sh`, fake Proxmox tools | The copy of itself the installer pushes into the container, run from a file and piped in (`bash -c "$(curl …)"`) | Every PR |
| Release rules | `node --test` (`scripts/*.test.mjs`) | Version checks, image tags, previous release, the migration warning in the notes; the upgrade test's choice of previous release and its comparison | Every PR |

**Upgrade test.** The previous release is the newest stable tag merged into the commit. Before the
first release there is no tag: the script then uses a fixed baseline commit (`BASELINE`, two app
migrations back) when the history holds it, and otherwise reports that there is nothing to
upgrade from and passes. Both versions run from source (no web build), so the job takes about a
minute after `pnpm install`. A newer version may add fields to an answer; a value that changes or
goes missing fails the test.

**What a real Jellyfin showed (2026-12-06).** A history of about 2,250 played items, compared item
by item with Jellyfin's own database, agreed except for these, each now a test built from its real
shape (`packages/core/src/media/*.test.ts`, `apps/server/test/media.test.ts`): a file of several
episodes (`IndexNumberEnd`) is a viewing for each; two items of one server that are the same TMDB
episode or film (a series kept in two folders) count once, the later play and the highest play
count winning, under the IDs one of them would have had alone; the Playback Reporting times of a
history that crosses a summer-time change are read by zone, found from the pairs of log time and
the server's UTC played date (the person's zone, the instance's, then common ones), a fixed offset
only when no zone fits better; where the log covers an item its sessions are the viewings and the
play count, which Jellyfin raises on every stop and restart, adds none; played with a count of 0
is one play; and an episode TMDB does not have at that number is tried as the second half of a
split double episode, as a special in season 0 (by air day, then name), and as an episode of a
revival TMDB keeps as another show (by name and air day, one clear hit only, remembered per item).
Items marked played in bulk (three or more whose server dates lie under 120 seconds apart) keep
their viewings but have no date; on an item the log covers, the log's sessions are its viewings and
the mark's date and its raise of the play count are none. An episode name settles
a numbering difference (no TMDB episode at the number, or another name there and exactly one other
episode of the season with this name; part markers stripped; generic names never), and a revival
falls back to the name when the air days do not fit (ADR 0007, addendum 2026-12-06).
On a Jellyfin server with Jellystat set up, its sessions join the Playback Reporting log under the
same rules (viewing threshold, merging close sessions, the log's sessions are the viewings); one
session in both logs (same item, ends within ten minutes) counts once. Jellystat being down never
blocks an import: the run goes on without it and is marked incomplete, so Import again removes
nothing. A viewing keeps its ID with or without a log, so when a log is read later (Jellystat set up
after the first import) its moment is written onto the stored viewing that had no date or only a
day (ADR 0007, addendum 2026-12-06, Jellystat).
What still does not match waits in the unmatched queue, and "Try again" applies these rules to it.

**What the install test does not cover:** the host step on a real Proxmox host (creating an
unprivileged LXC from the template, `pct push`, the limits of an unprivileged container). It is
checked by hand before a release.

**Page performance.** Lighthouse CI is not set up: the logged-in screens need an account and a
catalog. The screens are measured by hand instead, the way Lighthouse's mobile profile does it: a
release build against a fake TMDB with realistic image sizes, an account with a year of history
(about 120 series and 85 films, through `scripts/seed-demo.mjs`), Chrome with the CPU slowed down
four times and slow 4G (150 ms round trip, 1.6 Mbit/s), each screen cold (no cache, no service
worker) and warm (a second visit), median of three runs. Measured 2026-11-27, which led to:

- the built app precompressed (brotli and gzip, `apps/web/scripts/compress.mjs`) and served
  compressed, and API answers gzipped on the way out: the first paint of a cold start went from
  about 4.5 s to 2.5 s;
- fallback fonts sized like the web fonts (`app.css`), and the calendar waiting for Missed this
  week, so the calendar no longer shifts while it loads (CLS 0.44 to 0);
- list animations (`ui/flip.ts`) reading positions once per quiet moment instead of after every
  render, and Up Next's off-screen rows skipped until scrolled near (`content-visibility`): the
  main thread's blocking time on Up Next roughly halved cold and fell by about two thirds warm;
- Discover's banner loading one wide image instead of six, wide images choosing 780 or 1280 pixels
  by screen width, and the screens fetched in the background only after the page has loaded;
- statistics: one date formatter per time zone instead of one per viewing, and only the columns
  the numbers need, from over a second to about 55 ms at 19,000 episodes.

Still over the 1.5 s LCP budget in this profile: a cold start takes 2.7 s (Search) to 8 s (a
title page, Discover, whose largest paint is a wide image on slow 4G); a warm visit, the daily
case, 1.3 to 2.8 s, mostly the API round trips at 150 ms each and rendering at a quarter of the
CPU. CLS is within budget on every screen.

A second pass the same day took round trips out of the way to a screen: the setup check and the
session are asked at once, a finished setup is remembered instead of asked before every screen
change, and Up Next and a title page ask for their data as soon as the route is chosen, while
their code is still loading. A warm Up Next went from about 2.8 to 2.3 s, the library from 2.1 to
1.7 s, the calendar from 2.5 to 2.0 s; cold starts gained 0.3 to 0.5 s. What remains is mostly the
page's own requests over slow 4G and rendering at a quarter of the CPU.

**Seed data.** `node scripts/seed-demo.mjs [base-url] [username] [password-file]` fills a
development instance with a believable year of watching through the API (the server needs a TMDB
key); `scripts/seed-friends.mjs` adds friends. The performance test seeds its own data (20,000
watched episodes for the budget), and the e2e tests run against a fake TMDB. The
screenshots have their own invented catalog and seed, with no TMDB key (`scripts/demo-tmdb.mjs`,
`scripts/demo/seed.mjs`; §12).

**Fixtures.** Real payloads from Jellyfin, Plex and import files are anonymised and stored under
`apps/server/test/fixtures/`. Until a real payload is available, fakes built from the published API description of the server or
service stand in. No test calls an external service.

**Real media servers.** The CI job `media-servers` runs the Jellyfin and Emby integration against
the real thing: Jellyfin 10.10.7, 10.11.11 and 12.4 and Emby 4.10.2.0, the official images pinned by
digest. `apps/server/test/real/make-library.ts` makes a small library with `.nfo` files whose IDs
match the fake TMDB (a film and a series, plus a film without IDs and an episode TMDB does not have,
for the unmatched queue); the server starts with its DNS pointing nowhere, so it reads only those
files. `test/real/setup-server.ts` runs the wizard through the API, adds two people and the library
and makes an API key. `apps/server/test/real-server.test.ts` (`pnpm --filter @dimfall/server
test:real`, skipped without `REAL_SERVER_JSON`) gives the people some history as a client would and
walks the steps of [real-server-check.md](real-server-check.md) that need no plugin: connect, link,
history import and the unmatched queue, Pick up where you left off and Now playing, the delta poll,
write back and undo, a person's own sign-in, and nothing secret in the log or the data files. On
Jellyfin it also puts the Playback Reporting plugin (the version for that Jellyfin, from
repo.jellyfin.org, checked by SHA-256) into the server's plugins folder and reads its log after a
short play with the import's own query. TMDB stays the fake. Plex, Tautulli and the Webhook plugin
are not covered (they need a plex.tv account or the internet).

Import again (media servers): `POST /me/media-servers/{id}/reimport` and the admin's
`POST /media-servers/{id}/links/{userId}/reimport` read one link's whole history with the current
rules, then remove that link's viewings the run no longer produces (soft delete; source = the
server's kind, `source_ref` = the server, or no reference when the person has no other server of the
kind) and add the missing ones. It is tested in `apps/server/test/media.test.ts` ("Import again");
the pure rule is `viewingsToRemove` in `packages/core`. With Tautulli's dated history nothing is
removed.

## 6. Internationalisation

- **Library: Paraglide JS** (inlang). Messages are compiled into typed, tree-shakable functions, so
  only the strings a route uses end up in its bundle (within the initial JS budget), and a missing or misspelt
  key is a type error.
- Messages live in `messages/en.json`. v1 ships English only; other languages are added after
  v1.0 by adding a file.
- Plurals and variants use Paraglide's variant syntax, based on `Intl.PluralRules`. Dates,
  times, numbers and durations use the `Intl` APIs with the user's locale and time zone.
- Domain code in `packages/core` returns data, never display strings.
- The server has its own small set of English messages for push text and the calendar feed
  (ADR 0018, ADR 0019). The in-app notification list stores data (title key, episode) and is
  rendered by the web app from its own messages, so each text has one source.
- In the web app every string is `m.key()` from `src/i18n.ts`. The compiled output in
  `src/paraglide/` is not committed: `pnpm i18n` (run by `typecheck` and `test`, and by the Vite
  plugin in dev and build) regenerates it. Strings that depend on the language are read when shown
  (functions or getters, never module-level constants).
- Translation workflow after v1.0: a self-hosted or open-source-friendly translation platform
  (Weblate or inlang's tools); the license is AGPL, which both accept.

## 7. Security

### 7.1 Threat model (short)

| Asset | Threat | Main defence |
| --- | --- | --- |
| A user's private data (diary, private reviews) | Another user on the same server | Every query is scoped to the signed-in user; authorisation tests per route |
| Integration credentials | Stolen database or backup | Encrypted with the secret key (§1.1); backups treated as secrets |
| Sessions and API tokens | Theft, CSRF, XSS | HttpOnly SameSite cookies, CSRF protection, strict CSP, scoped and revocable tokens |
| Passkeys | A look-alike site, a forged origin | Bound to the public URL's domain and origin (never a request's), counters checked by WebAuthn, user verification required; added only from a fresh session after the password again, and removed by a password reset ([ADR 0009](adr/0009-auth.md)) |
| Media server webhook | Guessing the address, forged or flooded calls | A 192-bit secret per server in the path, sealed at rest and compared in constant time; any other address is a plain 404. The body is never read: a call only queues one poll job for that server (one pending at a time, due in ten seconds, imported links only), and the poll asks the server itself ([ADR 0007](adr/0007-jellyfin-integration.md)) |
| Jellyfin plugin calls | A guessed pairing code, a stolen plugin key, forged or flooded events | The code has 60 bits, lasts ten minutes and one use, only its hash is stored, wrong codes count per address and in total. The key (256 bits, one per server) is stored as a hash and opens only the plugin's three calls; cookies and API tokens do not open them. 100 events and 256 kB per call, 120 calls a minute per key, every event checked on its own, events only for linked people, nothing older than 30 days or in the future. A viewing is removed only after Jellyfin confirms the item is unplayed ([ADR 0024](adr/0024-jellyfin-plugin-pairing-and-events.md)) |
| Media server passwords (a person linking their own Jellyfin or Emby user) | Kept, logged, guessed through us, or used to lock someone out | Passed through to that server once, never stored or logged; the session it opens is logged out at once and its token not kept; per fifteen minutes, five sign-ins per person and server and two wrong passwords per username there (below the server's own lockout); one answer for an unknown user and a wrong password; self-hosted only ([ADR 0007](adr/0007-jellyfin-integration.md)) |
| Sign-in providers (OIDC, Jellyfin) | Account takeover by a matching e-mail, a forged or replayed callback, a stolen client secret, an open door for strangers | OIDC: PKCE, `state` and `nonce`, ID tokens verified against the issuer's keys, the redirect address only from the public URL, the issuer checked at save time; an existing account is joined by e-mail only when the provider and our side both verified the address, never for `users.invalid` or an admin account; no ID-token sign-in posted by the client; linking asks for the password again and a password reset removes links; the client secret sealed with the secret key and never returned or logged. New accounts only when the admin allows it per provider, otherwise only with an invitation. Jellyfin: the password passes to the server once and is never kept, with the limits of the row above plus the sign-in rate limit and per-username lock; Jellyfin servers only. The last way in cannot be unlinked. Self-hosted only ([ADR 0009](adr/0009-auth.md)) |
| The server and its network | SSRF through integration URLs, malicious import files | §7.2 and §7.3 |
| Availability | Brute force, floods | Rate limits on auth and per token (ADR 0014); no API request body over 2 MB (413, before any parser); per address thirty sign-ins in 15 minutes, and ten wrong passwords for a username from one address in 15 minutes lock password sign-in for that name from that address, and a hundred from any address in an hour lock the name (the same answer for unknown and known names; a stranger cannot lock someone out from elsewhere); `change-password` counts per account the same way; wrong setup codes count per address (10 in 5 minutes) and instance-wide (50) |
| Who has an account | User enumeration through friend search, sign-up or password reset | Public instance: friends are added by exact username, exact e-mail (only if that person allows being found by e-mail) or an invite link; no directory and no partial search. Sign-up and reset give the same answer whether or not the e-mail exists. Rate limits on all three |

The switch PIN stops after five wrong ones per target account for 15 minutes. That counts per
account, not per address, on purpose: the PIN only keeps family members apart on a shared device,
and a lockout per address would let a second device walk around it. Changing or removing an
existing PIN asks for the current PIN or the account password. Better Auth's own admin endpoints
(`/api/auth/admin/*`) are closed over HTTP; our routes call them in process.

What is left: usernames are public by design (friends find each other by them), so sign-up says
when a username is taken, and someone can learn that a username exists, at most five tries per
hour per address. E-mail addresses do not leak this way: sign-up with an address that already has
an account looks the same as a new one, and the open username lookup of Better Auth is switched off.

### 7.2 Outgoing requests to user-supplied URLs (SSRF)

Integration and webhook URLs are entered by users, so the server must not become a proxy into
places it should not reach.

- Only `http` and `https`; timeouts on every request; redirects followed only to the same host.

This policy is one of the allowed mode edges.

- **Members' notification channels** (ntfy, webhooks) are typed in by someone who does not run the
  server, so on a self-hosted instance they may not reach the LAN or this machine either, unless
  the admin switches on "Members may use local addresses for notifications" (instance setting
  `memberLocalAddresses`, off by default). An admin's own channels follow the policy below. A
  channel's test send and its stored last error say only "answered HTTP <status>" or "could not
  be reached", never the raw error, so a channel cannot be used to probe the network.
- The image cache follows no redirect, requires an `image/*` answer and keeps no more than 5 MB.

- **Self-hosted:** LAN addresses are allowed (that is where Jellyfin and Plex live), but loopback
  and link-local addresses (including cloud metadata `169.254.169.254`) are blocked unless the
  admin allows them.
- **Public instance:** private, loopback and link-local ranges are always blocked, and the address is
  checked after DNS resolution.
- **plex.tv** is a fixed host, not a URL a user enters: it is called only when a person links their
  Plex account (the PIN and the list of servers they can open), under the same policy.
- **api.github.com** is a fixed host too: the opt-in update check (self-hosted only, ADR 0011)
  asks it for the latest release under the same policy, with no data about the instance.
- **Integrations an admin enters** go through this policy, each with its key sealed and never
  logged: Jellyfin (with Jellystat), Emby and Plex (with Tautulli on a Plex server), Seerr, Sonarr and Radarr, and
  the notification channels (ntfy, webhooks).
- **OIDC issuers** (self-hosted, admin only; [ADR 0009](adr/0009-auth.md)): when the admin saves a
  provider, its discovery document and the hosts of its authorization, token, userinfo and JWKS
  endpoints are checked under this policy. Better Auth then makes the sign-in requests itself with
  its own fetch, outside the policy; the check at save time and the admin's trust in their own
  identity provider are the defence.

### 7.3 Imports and uploads

- Maximum upload 200 MB (configurable by the admin).
- Zip files: a limit on the number of entries, on the total uncompressed size, and on the
  compression ratio (zip-bomb protection). Files are streamed, never fully loaded into memory.
- Parsers reject unexpected file types, and an import runs as a job that can be cancelled.

### 7.4 Web security

- **Headers:** on every response a Content-Security-Policy (`default-src 'self'`,
  `script-src 'self'`, `style-src 'self' 'unsafe-inline'` because the app sets style attributes,
  `img-src 'self' data: blob:`, `connect-src 'self'`, `frame-ancestors 'none'`, `base-uri 'none'`,
  `object-src 'none'`, `form-action 'self'`), `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`. HSTS is set by the proxy
  (ADR 0012).
- **Cookies** are `Secure` when the request came over HTTPS, directly or through a trusted proxy
  that says so (`X-Forwarded-Proto`), also without a public address. The System page warns when
  forwarded headers arrive from a peer that is not in `TRUSTED_PROXIES`.
- **CSRF:** cookie sessions are `SameSite=Lax`, and every state-changing request checks the
  `Origin` header. Bearer tokens are not affected.
- **Files:** the data folder is 0700 (the installer sets it), database files 0600, `backups/` 0700 and
  each backup 0700 with its files 0600. The Proxmox installer checks the download against the
  release's `SHA256SUMS` before it unpacks anything.

### 7.5 Dependencies

- A committed lockfile; Dependabot proposes security fixes only, other updates are done by hand before
  a release ([ADR 0015](adr/0015-branching-and-ci.md)).
- GitHub Actions pinned by commit, with the version as a comment; workflow tokens read-only unless
  a job needs more.
- No native modules ([ADR 0003](adr/0003-sqlite-single-process.md)); a license check in CI
  (`pnpm check:licenses`: production dependencies only, permissive licenses, MPL-2.0 and OFL-1.1).
- Prefer few, well-maintained dependencies; a new runtime dependency is mentioned in the PR.

### 7.6 Reporting vulnerabilities

`SECURITY.md` in the repository root: report privately through GitHub's private vulnerability
reporting; acknowledgement within 7 days; fixes go into the latest release.

### 7.7 The Jellyfin plugin's routes

Self-hosted only; on a public instance all of them are 404
([ADR 0024](adr/0024-jellyfin-plugin-pairing-and-events.md)).

| Route | Who | Does |
| --- | --- | --- |
| `POST /api/v1/plugins/jellyfin/pair` | A pairing code | Checks that the Jellyfin at the given address is the plugin's server and answers with the key, once |
| `DELETE /api/v1/plugins/jellyfin/pair` | The plugin's key | The plugin's Disconnect |
| `POST /api/v1/plugins/jellyfin/status` | The plugin's key | Versions, the clock, what plays; answers with the linked Jellyfin users |
| `POST /api/v1/plugins/jellyfin/events` | The plugin's key | Sessions and marks, stored before the answer and handled by the job `media.plugin` |
| `POST /api/v1/media-servers/jellyfin-plugin/code` | Admin | A new pairing code, shown once; with `serverId` it also lets that server come back at another address |
| `GET /api/v1/media-servers/jellyfin-plugin` | Admin | Each paired plugin: last status and event, what waits, what is wrong |
| `DELETE /api/v1/media-servers/{id}/jellyfin-plugin` | Admin | Disconnect the plugin; the server and its history stay |

`apps/server/test/jellyfin-plugin.test.ts` tests the calls and the counting against a fake; the
rules are in `packages/core/src/media/plugin.ts`.

### 7.8 What is on the media servers

An index of the films and series on each linked Jellyfin, Emby or Plex server, and who may see
which. It feeds the "On your server" label, On my server, the buttons that open a title there, and the
notices about what arrived.

- **Asked, always through the person's own access.** Jellyfin and Emby: `/Items` for their user id
  (films, series and seasons; no episodes), newest first, 500 per page, with only the provider IDs
  and the date added. Plex: each film and show section with the person's own token (the owner's for
  the owner). A Plex account the admin linked by its ID (a managed Home user without a sign-in of
  their own) is **not** listed: the server cannot say what another account may see to the owner's
  token.
- **How often.** Everything right after linking and once a day per server, at a time that differs
  per server; in between, what was added since the last look, with the five-minute poll but at most
  every 30 minutes. One request at a time. For 2,000 titles and 5 people that is about 300 requests
  a day to Jellyfin or Emby, and about 1,000 to Plex (it is asked per section and type).
- **Kept** in `app.db`: per item the server, its ID, kind, name, year, the matcher's reference, the
  title once known and the date added; per person which items they see, with a series' season
  numbers; per person and server the last complete look and the last error.
- **Removing.** Only a complete look removes anything; a list with fewer different items than its
  total is not complete, and a page of more than 2,000 entries is not taken. An empty answer where
  there was something is a failure, until three looks on at least a day's span have said the same
  (one a day), unless the server says at once that the person has no film or series library at all.
  Unlinking and removing a server remove the access, as does a person's own Plex token being
  refused, and a Jellyfin or Emby user who is no longer in the server's user list. An item nobody
  can see is deleted.
- **Titles.** The admin's choices first, then the server's IDs; other items are searched for later,
  and again once a day. They never enter the unmatched queue. Catalog facts for titles the catalog
  does not have are fetched by the job `media.catalog`, 20 a minute, tracked titles first. A TMDB
  outage is not counted as a try. A title only a media server has, which nobody tracks, is
  refreshed (and gets air times) monthly, after the rest.
- **On my server.** `GET /my-server` (a list) and `/my-server/home` (suggestions and rails) read the
  index, the catalog and the derived tracking rows in one query; nothing waits for TMDB or the server.
  The rules (moods, the vote-weighted score, what is left out, the day's suggestions) are pure, in
  `packages/core`. Recommendations come from memory and are fetched after the answer. There is no
  "not seen by a friend": friends only share what they watched lately, not their history.
- **Opening a title.** `GET /titles/{key}/places` gives a link per server the person can see it on, to
  the server's own web app (Plex: app.plex.tv), without any token. With `?episode=` the server is asked
  for the episode, for at most three seconds; then the link is the series. The address is the one the
  admin set for people, else the app's own unless its host is a bare name or this machine.
- **What arrived.** An access row remembers when it appeared, or nothing when it was there at the
  first complete look. The job `media.news` (every ten minutes) writes each title a person has down once
  in `server_titles`, which outlives the file, so a replaced file is not news. New and on the
  watchlist: one notice, however many titles; the Seerr notice for the same title is not sent as well.
  The weekly overview goes out on Fridays from 17:00 in the person's time zone, or on
  Saturday when the app was away, with everything since the last one. A season requested after that
  first notice is announced when Seerr has it.

## 8. Logs, health and monitoring

- **Logs:** structured JSON lines on stdout (`time`, `level`, `msg`; a small logger in `apps/server/src/log.ts`, no dependency), with the level from `LOG_LEVEL`. A module's line about something that failed is a warning. Never
  passwords, tokens, integration credentials or personal data such as e-mail addresses.
- **Health:** `GET /api/health` (the process is up) and `GET /api/health/ready` (databases open,
  migrations done). The Docker image's `HEALTHCHECK` and the CI smoke tests use them.
- **Admin UI, "System"** (self-hosted): sections in Settings. *System*: the
  version, uptime, the data folder, free disk space, the size of the databases (with their WAL),
  the poster cache, the profile photos and the backups, and the background jobs: running or
  paused (`WORKER=off`), how many are planned or more than five minutes late, and each failing job
  by its kind and error (never whose it is) with *Retry now* (`GET /api/v1/instance/system`,
  `POST /api/v1/instance/jobs/{id}/retry`). *Backups*: §2 (`/api/v1/instance/backups`).
  *Updates*: the update check (§9). Integration health stays with the integration: Settings →   Media servers shows each server's last error. The Backups section names the restore command and
  the docs page with its commands (§2); it lists `before-restore` backups as "before a restore".
- **Public instance:** the operator page shows the same *Service health* section; backups and
  updates are the operator's own job there.


## 9. Releases

- **Versions:** semver, chosen by the maintainers per release. The tag (`vX.Y.Z`) is the only place
  the version lives; the Release workflow stamps it into the build, and `package.json` stays at
  `0.0.0` (a local `pnpm release:build` reports that).
  Migrations follow the policy of the pre-update backup (§2).
- **Channels:** `stable`, and `beta` pre-releases (`x.y.z-beta.n`, published as GitHub
  pre-releases) for those who opt in.
- **Docker tags:** `x.y.z`, `x.y` and `latest` for a stable release; `x.y.z-beta.n` and `beta` for a
  beta, which never moves `latest`. A floating tag (`x.y`, `latest`, `beta`) never moves back to a
  lower version. The image is `ghcr.io/<owner>/<repo>`, from the repository's name.
- **What a release contains:** these assets on the GitHub release, the multi-arch image (amd64,
  arm64) on GHCR, release notes, and build provenance (GitHub artifact attestations) for the
  assets and the image (`gh attestation verify dimfall.tar.gz --repo <owner>/<repo>`).

  | Asset | What it is |
  | --- | --- |
  | `dimfall.tar.gz` | The release directory (`dimfall/`: `server.mjs`, migrations, web app, `LICENSE`, `LICENSE-EXCEPTION.md`, and `THIRD_PARTY_NOTICES.md` with every production dependency's license), under a name that is the same in every release, so `releases/latest/download/dimfall.tar.gz` is always the latest stable one |
  | `dimfall-<version>.tar.gz` | The same bytes under the version, to keep |
  | `proxmox.sh` | The installer, for the one-line install. Until 1.0 the README and docs name the release itself (`releases/download/v<version>/proxmox.sh`, set by `node scripts/release.mjs pin <version>` before each release's public sync); from 1.0 `releases/latest/download/proxmox.sh`. Never the main branch: nobody runs unreleased code as root on their host |
  | `SHA256SUMS` | Checksums of the three files above (`sha256sum -c SHA256SUMS`) |

  `pnpm release:build` makes all of them in `release/`. The image copies the same release
  directory, built once, for every architecture.
- **Release notes** are the pull requests since the previous release (for a stable release: the
  previous stable one) grouped by label (`.github/release.yml`). When the release adds a folder
  under `apps/server/migrations/`, a warning on top names the new migrations and says that the
  first start backs up and migrates, and that going back means restoring that backup.
- **Updating:** both follow GitHub's latest release, which is the newest stable release. The
  installer's `update` downloads `releases/latest/download/dimfall.tar.gz`; the in-app update check
  (opt-in, self-hosted, ADR 0011) reads the same release from
  `api.github.com/repos/<owner>/<repo>/releases/latest`, and for the beta channel the newest entry
  of `/releases`, pre-releases included, at most about once a day and when the admin asks. It
  compares versions with the same rules as the release script (`packages/core/src/version.ts`),
  shows the notes as plain text, and warns when they carry the migration warning. The repository
  is `REPOSITORY` next to the product name (`packages/core/src/brand.ts`); while it is still a
  placeholder, and in a development build (`0.0.0`), the check
  asks nothing. A beta through the installer: `RELEASE_URL` set to that release's
  `dimfall.tar.gz`.
- **Update notification:** when a check leaves a release newer than the running version on the
  chosen channel (a beta only on the beta channel), every admin gets one `update_available`
  notification ("Dimfall X.Y.Z is available", linking to Settings → Updates). The newest version
  announced is kept in the instance setting `updateAnnounced`, so a version is told once: not
  again after a restart, after the notification is pruned, or to an admin added later; only a higher
  version is news again. It is made after any check that finds the release (the hourly job or
  "Check now", also from the cache, so a failed attempt is retried), and never for an off, dev or
  unconfigured check or on a public instance, where the check does not exist. It is a normal notification, so
  it also goes out over each admin's push, ntfy, e-mail and webhook channels unless their
  When setting (Settings → Notifications) is "Not at all": an admin who runs a server wants to hear about a release
  without opening the app, and nothing reaches anyone who has not set up a channel.
- **Support:** fixes go into the latest minor version only. Releases come from `main`, so there is
  no release for an older line; the image tags and GitHub's latest mark are still guarded against
  one published by hand.

**Making a release** (the decision and the workflows are in
[ADR 0015](adr/0015-branching-and-ci.md)):

1. Run **Prepare release** on `main` with the version: in the Actions tab, or
   `gh workflow run prepare-release.yml -f version=1.2.0` (a beta: `1.3.0-beta.1`). It refuses to
   run on another branch, when CI has not passed on `main`'s newest commit (wait for it, or re-run
   it), or when the version is taken or not higher than the releases before it.
2. Open the draft under Releases, read the notes, and edit them if needed.
3. Publish it. The **Release** workflow attaches the assets, starts the amd64 image and checks
   that it reports the version, pushes the images, and attests them. When it fails on something
   passing (the network, a registry), re-run it: every step can run again. When the tagged code
   is at fault, fix `main` and release the next patch version, and say so in the broken release's
   notes; its tag cannot be moved or deleted (the `v*` ruleset).

## 10. Accessibility testing

On top of the automated axe checks (§5):

- Before each release: a keyboard-only pass and a screen reader pass (VoiceOver on iOS, TalkBack on
  Android) of the key flows.
- Charts and the heatmap have a table alternative and a text summary.
- Reduced motion is checked together with the motion QA.

## 11. PWA and caching

- **Manifest:** name and icons from the brand, shortcuts to Up Next, Calendar and Search, and a **share target**: sharing a link or title from Android's share sheet opens
  `/share`, which opens the title (TMDB link), looks it up (IMDb link) or searches for its name.
  PNG icons (192, 512, a maskable 512 and the Apple touch icon) are rendered from the SVG mark by
  `scripts/gen-icons.mjs`; the SVG stays for browsers that take it.
- **Service worker:** our own (`apps/web/src/platform/sw.ts`, built by `vite-plugin-pwa` with
  `injectManifest`): the precached shell, posters cache-first (400 entries, 30 days), the push and
  `notificationclick` handlers (ADR 0018), and a navigation fallback that never answers `/api` or
  `/ical/`; API answers are never cached. A tap on a notification only opens a page of the app.
  Push is switched on per device in Settings → Notifications, and only there does the browser ask
  for permission; signing out stops push on that device.
- **Updates:** a new version waits behind "A new version is available" (Reload / Later) instead
  of reloading on its own.
- **Offline queue:** marks and edits made offline are stored locally and synced as in §4.

## 12. Docs site (phase 7)

Static, built with Astro Starlight, published with the release. **Built 2026-11-27** as the
workspace package `apps/docs` (Astro 7, Starlight 0.43). Outline:

1. Install: Proxmox (one command), Docker Compose, updating, uninstalling.
2. Reverse proxy: Caddy, Nginx Proxy Manager, Traefik snippets (ADR 0012).
3. First steps: the wizard, inviting users, friends.
4. Using Dimfall (added 2026-12-06): Up Next, marking, finding titles, the library, lists, the
   calendar, the diary and ratings, statistics, profile and settings, the app on a phone.
5. Integrations: Jellyfin/Emby, Plex, webhooks, Seerr, Sonarr/Radarr, notifications, and the
   Jellyfin theme (§15).
6. Importing: one page per source.
7. Backup, restore and moving to a new server (§2).
8. Configuration reference (§1).
9. API reference (generated from OpenAPI, ADR 0014).
10. Privacy and security.
11. FAQ and troubleshooting.

| Item | How |
| --- | --- |
| Run it | `pnpm --filter @dimfall/docs dev` (live reload, shows any screenshot placeholder), `pnpm docs:build` (the static site in `apps/docs/dist`) |
| Pages | Markdown and MDX in `apps/docs/src/content/docs/`, one folder per section; the sidebar follows the folders. Every step was checked against the code (config loader, installer, UI strings in `apps/web/messages/en.json`, the import parsers) |
| Links | Pages link from the site's root (`/install/docker/`); `starlight-links-validator` fails the build on a broken link or anchor, so CI's `check` job runs `pnpm docs:build`. Background is linked, not copied: ADRs and engineering as `https://github.com/dimfall/dimfall/blob/main/<path>` |
| Configuration reference | Generated from `apps/server/src/config.ts` into `reference/configuration.mdx` between markers (`pnpm gen:config-docs`); `apps/server/test/config-docs.test.ts` fails when it is stale |
| API reference | Generated at build time from `packages/api-client/openapi.json` by `starlight-openapi` (one page per operation under `/reference/api/`); `reference/using-the-api.md` explains bearer sign-in and conventions |
| Brand | The logo and favicon from `design/brand/` (the favicon is copied at build time, not committed), Bricolage Grotesque and Atkinson Hyperlegible Next self-hosted through Fontsource, colours from the tokens mapped onto Starlight's properties in `src/styles/theme.css`; light theme from the light logo's amber |
| Privacy | No analytics, no external fonts or scripts; search is Pagefind, in the browser. No image processing (`passthroughImageService`), so no native image library is used |
| Screenshots | Made by `pnpm screenshots` (`scripts/screenshots.mjs`): the release build against a demo TMDB of invented titles with generated artwork (`scripts/demo-tmdb.mjs`), filled by `scripts/demo/seed.mjs`, so no TMDB poster is used as marketing. The docs' PNGs are in `src/assets/screenshots/`; the same run makes the README hero and demo GIF and the full set in `docs/images/`. A page that needs a new one gets a `<Screenshot id="…" shows="…" />` placeholder first: a dashed box in `dev`, only an HTML comment `LAUNCH: screenshot …` in the build |
| Dependencies | All development dependencies (`pnpm check:licenses` covers production dependencies only): nothing of them runs in the app, and the built site carries only Starlight's and Pagefind's own scripts (MIT) and the fonts (OFL-1.1) |
| Publishing | `.github/workflows/docs.yml`: on every published stable release (betas do not move it) and by hand, it builds from the tag and deploys to GitHub Pages. Without a domain the site lives at `https://<owner>.github.io/<repo>/` (2026-12-05): the build gets that path as `DOCS_BASE`, Astro puts it in front of its own links, and `scripts/docs-base-links.mjs` in front of the links the pages write from the root. With a domain, the repository variable `DOCS_DOMAIN` plus the same custom domain under Settings → Pages put it at the root of that host. Actions pinned by commit; `contents: read`, and `pages: write` with `id-token: write` only in the deploy job |

## 13. Contributor files (before the first external contribution)

`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant), `SECURITY.md` (§7.6),
`SUPPORT.md` (where to ask what), and DCO sign-off (`git commit -s`), since the license is AGPL (the
Jellyfin theme in `themes/jellyfin` is MIT, §15)
(decided 2026-11-13). These go into
the repository root. Contributions carry the app-store permission in `LICENSE-EXCEPTION.md` too
(inbound = outbound, stated in `CONTRIBUTING.md`).

In `.github/`:

| File | What it does |
| --- | --- |
| `ISSUE_TEMPLATE/` | Forms for a bug, an idea and an integration problem (service and versions); questions go to Discussions, vulnerabilities to private reporting |
| `PULL_REQUEST_TEMPLATE.md` | The checks a change goes through, including the sign-off |
| `release.yml` | Release-note categories by pull request label ([ADR 0015](adr/0015-branching-and-ci.md)) |
| `FUNDING.yml` | The Sponsor button |

`.github/` also holds `dependabot.yml`, `CODEOWNERS` and the DCO, CodeQL and Scorecard
workflows ([ADR 0015](adr/0015-branching-and-ci.md)).

## 14. Comments and moderation

Comments among friends (layer A) are built; the public threads of a public instance (layer B) are
designed in [ADR 0022](adr/0022-public-episode-threads.md). Slices B1 (the public scope, the operator switch, the writing rules, the Everyone view) and B2 (reports, the operator queue with its actions, the log, the notice and e-mail to the author, the retention sweep) and B3 (automatic hiding at three reports, blocking people, a ban from writing for a number of days or without end) and B4 (the community rules page, the sections in the terms and the privacy statement while public comments are on, and the rule that the switch needs the legal details filled in) are built. What is left is the legal read, which is needed before the switch is turned on. Erasure of one's own
comments, and what the account deletion test allows, follow
[ADR 0021](adr/0021-episode-comments-layers-and-erasure.md). What matters for operation, once layer B
exists:

- Public comments stay off until the operator switches them on (operator page).
- Writing needs an account at least 7 days old and the episode marked as watched; public comments
  may not contain links. Reading follows the person's spoiler shield, and public comments show the
  username and photo only.
- Reports reach a queue on the operator page; three reports from accounts older than 7 days hide a
  comment automatically until the operator decides (it is never erased unreviewed).
- The moderation log holds codes and IDs, never comment texts. The text of a comment a moderator hid
  is erased after 30 days; a reporter's ID is erased 6 months after the report is handled.
- Objections to a moderation decision go by e-mail to the contact address in the legal details.

## 15. The Jellyfin theme

The **Dimfall theme for Jellyfin** is custom CSS that gives Jellyfin's web client Dimfall's
colours, type and motion: a companion to the Jellyfin integration ([ADR 0007](adr/0007-jellyfin-integration.md))
and a way to show the brand, not a feature of the app. Decided 2026-12-03: Jellyfin
only for now (not Emby or Plex), MIT licensed, published in its own public repository, named so it
never reads as an official Jellyfin project.

Custom CSS is loaded late (after Jellyfin starts, and from 10.11 never in the dashboard), so the
theme can flash away.

| Item | How |
| --- | --- |
| Where | `themes/jellyfin/`, a workspace package (`@dimfall/jellyfin-theme`) with its own `LICENSE` (MIT; the rest of the repository is AGPL), `README.md` written for its public repository, and `CHANGELOG.md` |
| Sources | `src/*.css`, one file per area (Jellyfin's variables, base, header, cards, home, title page, controls, dialogs, sign-in, player, TV layout, plugins, dashboard, motion), and `src/addons/*.css` (off by default: Up Next, system fonts, library names, amber logo). They use only the `--df-` custom properties for colour, radius, type and motion; `test/build.test.mjs` fails on a colour, duration or easing literal and on animating anything but transform and opacity |
| Build | `pnpm theme:build` runs `build.mjs`: the tokens in `design/tokens` become `--df-` properties (colours also as RGB channels; type sizes in rem so they follow Jellyfin's own size and its TV layout), the fonts are copied from Fontsource with their OFL texts, the fallback faces are taken from `apps/web/src/styles/app.css`, and `dist/dimfall.css`, `dist/dimfall.min.css` (esbuild) and `dist/addons/` are written. `dist/` is committed, because jsDelivr serves the theme from the repository |
| Winning over Jellyfin | Jellyfin loads its own theme stylesheet after the custom CSS, so the build gives every selector one class more (`:not(.df-boost)`, which every element matches), except in rules that only set the theme's own `--df-` properties, so a user's `:root` after the import still overrides those; `!important` only where Jellyfin (or a plugin, inline) uses it. Jellyfin 10.11 (MUI) and 12 (all screens) read their colours from `--jf-palette-…` properties, which `jellyfin-vars.css` points at the tokens |
| Jellyfin's logo | Recoloured to `--df-logo` (the ink colour; the amber-logo add-on sets the accent), never replaced. Jellyfin's logo images have build-hashed addresses, so there is no `mask-image` URL to write: the element hides its own background and a pseudo-element inherits the image, sits 5000px to the left inside an `overflow: hidden` box, and a `drop-shadow` in the logo colour falls back into the box (it follows the image's alpha). `<img>` logos (the Jellyfin 12 app bar and drawer, the drawer on phones) are shifted the same way. Only Jellyfin's default logo elements (`.pageTitleWithDefaultLogo`, `.splashLogo`, `.adminDrawerLogo`, the app bar's button, the drawer's first entry) are touched, never a title's logo or an admin's own branding |
| Check | `pnpm theme:check` (CI's `check` job) rebuilds in memory and fails when `dist/` differs, like `check:tokens` |
| Lint | Biome formats and lints the sources; three of its rules are off for them (`biome.json`): `!important` and descending specificity, which overriding another app needs, and duplicate properties, which give older TV browsers a plain colour before a `color-mix()` |
| Privacy | No font service, no script, no tracking. The fonts load from the theme's own folder (jsDelivr, or the user's own server); the README says jsDelivr sees the address of whoever loads it and how to serve `dist/` yourself instead. A system-fonts add-on downloads no fonts at all |
| Test | CI job `jellyfin-theme`, a matrix over Jellyfin 10.10.7, 10.11.11 and 12.4 (the official image, pinned by digest): `test/make-media.mjs` makes a library that looks like a real one (twelve made-up films and three series with `.nfo` metadata; posters, wide backdrops, transparent title logos, season posters, episode stills and cast photos drawn by `test/art.mjs` from SVG shapes, gradients and the theme's fonts in Playwright, never real artwork; one silent VP9 clip made with the image's own ffmpeg, with chapters and two audio tracks, and English subtitles beside every video, so the player shows its chapter marks and menus); Jellyfin starts with its DNS pointing nowhere, so nothing is fetched from the internet; `test/setup-jellyfin.mjs` runs the first-run wizard through the API, adds two people with pictures, the libraries, the cast's photos, a collection, things watched, half-watched and favourite (so Continue Watching and Next Up fill), and sets the custom CSS to an `@import` of `dist/` served by `test/serve.mjs` (with CORS, as jsDelivr does); `pnpm theme:e2e` (Playwright, `themes/jellyfin/playwright.config.ts`) checks sign-in, home, the Up Next add-on, a library, the title pages of a film, a series, a season and a collection, search, a menu, the player and the dashboard (only on 10.10: from 10.11 the dashboard loads no custom CSS), at desktop size, on a phone (Pixel 7 emulation, so Jellyfin picks its mobile layout) and in Jellyfin's TV layout at 1920 × 1080 (forced through its saved setting, `layout` = `tv` in local storage, and moved with the arrow keys), for the theme's colours, fonts and identity (the backdrop's scrim, the title logo, Jellyfin's own logo in the ink colour, the glass header, posters across a row, the episode grid, the focus ring) and runs axe's contrast rule. The player is paused and photographed with its controls, the subtitle menu, Skip Intro (put in with Jellyfin's own markup, as the library has no media segments) and Up Next (by seeking to the last half minute). Popular plugins (Media Bar, Jellyfin Enhanced, Home Screen Sections) are not installed (the server has no internet and they follow their own Jellyfin versions): `test/plugins.ts` puts in the markup their scripts build, written by hand, and loads each plugin's own stylesheet from jsDelivr at a pinned commit, before the theme as on a server; the test is skipped when jsDelivr cannot be reached. Intro Skipper needs no markup of its own: from 10.10 it uses Jellyfin's Skip Intro button. The home test checks that a library's name drawn into its picture is hidden under it (for sighted readers only); the `library-names.css` add-on that shows it again is only checked by the build. The screenshots are the job's artifact (`jellyfin-theme-<version>`), with a snapshot of every page (`test/snapshot.ts`: the DOM, Jellyfin's stylesheets and the images it used); `pnpm theme:preview <snapshots dir>` (`test/preview.mjs`) shows the local `dist/` on those snapshots in seconds, for working on the CSS without a Jellyfin. The curated screenshots in `screenshots/` come from this job. Not a required check: a new Jellyfin can break the theme without blocking the app |
| Publishing | A public repository `<owner>/dimfall-jellyfin-theme` (`dimfall/dimfall-jellyfin-theme`, public since 2026-12-07 with 0.1.0 and 0.1.1, published by hand with `publish.mjs`; the README's hero and cards in `screenshots/readme/` are composed from the raw screenshots by `pnpm theme:showcase` until the app's public repository and its workflow exist; GitHub Pages serves `main` as an always-newest URL, `dimfall.github.io/dimfall-jellyfin-theme/dist/dimfall.min.css`, with a ten-minute cache and CORS open for the fonts). `.github/workflows/jellyfin-theme.yml`, run by hand with a version, checks the build and the tests, and `publish.mjs` copies `README.md`, `LICENSE`, `CHANGELOG.md`, `dist/`, `src/` and `screenshots/` into it (refusing when `package.json`, the changelog or the README disagree), then the workflow merges it there through a pull request, tags `v<version>` and creates the release. `main` is protected in the theme and the plugin repository since 2026-12-22 (pull requests only, no force push or deletion; the plugin's `build` check must pass), so a release by hand goes through a pull request too. Users import a pinned version from jsDelivr; the theme is developed here and pull requests come here |
| Versions | Semantic versions of its own, in `package.json` and `CHANGELOG.md`. When a Jellyfin release breaks something, the fix is a patch release and the matrix gets the new version |
