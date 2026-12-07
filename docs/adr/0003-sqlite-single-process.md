# 3. SQLite only, one process, zero native modules

- Status: accepted (S4 done, including the Linux run in 512 MB on 2026-12-04)
- Date: 2026-10-07 (replaces the Postgres + queue draft; revised 2026-10-09: one
  app database instead of one file per tenant, and the encryption key in backups; revised
  2026-11-27: no `WORKER=only`, backups also hold the profile photos)

## Context

Strangers install this on a Proxmox LXC, a NAS or a Raspberry Pi. A self-hosted instance has a few
users, at most ~50,000 watch events each, and a few thousand background jobs per day. Every extra
service is setup, memory and support questions. Native modules break on some architectures and make
release artefacts architecture-specific.

The same code also runs a public instance, with many
users on one server. Users connect as friends, mark what they watched together, and share lists. Those features cross from one user's data to another's all the time.

## Decision

- **SQLite is the only database**, in WAL mode. It is accessed through Drizzle on Node's built-in
  **`node:sqlite`**.
- The data is split over **two files** in the data directory (`DATA_DIR`, default `/data`):
  - `catalog.db`: the shared metadata cache (titles, seasons, episodes, people, images index)
    and the jobs table. It holds no personal data. Job payloads carry user IDs and file references
    only.
  - `app.db`: everything that belongs to people. All users, accounts and sessions (Better
    Auth, [ADR 0009](0009-auth.md)), friendships, watch events, ratings, reviews, lists and list
    sharing, watched-together requests, integrations, notifications, instance settings, the audit
    log, and the source data for operator statistics.

  Both modes use exactly this layout. A self-hosted instance and a public instance differ only in
  how many users `app.db` holds.
- **Every user-owned row carries a user ID.** Export and account deletion work per user, by
  selecting or deleting that user's rows (and removing them from friends' shared lists and
  watched-together links).
- `app.db` never stores catalog rows, only their IDs. Queries that need both `ATTACH` the catalog.
- **One process** serves HTTP and runs the job loop. Jobs live in a `jobs` table (`kind`, `user`
  (nullable), `payload`, `run_at`, `attempts`, `locked_until`, `last_error`) behind a small `queue`
  interface. Periodic jobs are rows that reschedule themselves. `WORKER=off` starts the process
  without the job loop (troubleshooting, tests, server commands). There is no `WORKER=only`
  (revised 2026-11-27): a second process would need the claim to be safe across processes and
  would split in-process state such as the one-backup-at-a-time rule, for no need anyone has
  shown. Splitting would get its own ADR.
- **No native modules** in the server. No `better-sqlite3`, no `sharp`. Images come from TMDB in
  ready-made sizes (ADR 0005).
- **Encryption key:** integration credentials are encrypted with a key that is generated at install
  and stored in `DATA_DIR` (`secret.key`, details in
  [engineering §1.1](../engineering.md#11-the-secret-key)).
- **Backups:** a nightly online backup of both database files, the profile photos **and the encryption key** to
  `DATA_DIR/backups`, with retention, plus one before each migration. Without the key, restored
  integration credentials cannot be decrypted, so it travels with the backup. A backup therefore
  holds personal data and the key that unlocks the stored credentials: the app (on the System
  screen) and the docs say that backups must be kept as safely as a password. On a public
  instance, the operator runs the backups and keeps them off-site.
- Search uses SQLite FTS5.

## Reasoning

- One container, or one systemd unit. Backup and restore is copying files.
- **One app database instead of one file per tenant.** Friends, watched-together requests and
  shared lists link rows of different users constantly. In one database they are ordinary foreign
  keys and transactions; across files they would need cross-file lookups and consistency work. One
  database also keeps both modes on the same code path, with no tenant routing.
- SQLite in WAL mode with one writer process comfortably handles tens of thousands of users on one
  server: reads run in parallel, and writes are short (a mark is one small transaction).
- Jellyfin, the *arr apps, Vaultwarden and Audiobookshelf run on SQLite at similar or larger scale.
- With zero native modules, one release tarball runs wherever Node 24 runs. That covers amd64,
  arm64 and armv7, and Windows machines with strict application-control policies.

## Consequences

- All writes use short transactions. Long imports write in batches of ~500 rows, so the UI and
  other users never wait on a lock. Set `busy_timeout` to 5 s.
- No horizontal scaling and no external database. Both are explicitly out of scope.
- **Risk:** if a public instance ever outgrows one SQLite writer on one server, moving `app.db`
  to another database is a later decision, with its own ADR. Every query goes through Drizzle and
  every user-owned row has a user ID, which keeps that move possible.
- Isolation between users is enforced in code, not by separate files: every query on user-owned
  data filters by user ID, and tests cover it.
- Anyone who gets hold of a backup can read the personal data in it and decrypt the integration
  credentials. This is accepted, and stated in the app and the docs.
- `node:sqlite` is still marked as active development. Fallback: `better-sqlite3` through the
  same Drizzle API. That is a driver swap, at the cost of per-architecture builds.
- **S4 result (2026-10-12, [note](../spikes/S4-node-sqlite.md)):** it holds. Drizzle 1.0 is
  required for the `node:sqlite` driver; the production server is bundled and runs with a heap
  cap; long writes go in transactions of about 500 rows (1,000 measured the same); backups use `node:sqlite`'s `backup()`.
