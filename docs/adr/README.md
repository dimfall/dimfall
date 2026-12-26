# Architecture decision records

One file per decision. Format: context, decision, reasoning, consequences.

Until the first public release, ADRs were revised in place, and each lists its revisions under
Date.
From the first release on, a changed decision gets a new ADR that supersedes the old one.
Number 0013 is not used.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-open-source-agpl-monorepo.md) | AGPL-3.0-or-later with an app-store exception, DCO, one monorepo | accepted |
| [0002](0002-typescript-stack.md) | TypeScript end-to-end: Node 24, Hono, Drizzle, zod, React | accepted |
| [0003](0003-sqlite-single-process.md) | SQLite only (`catalog.db` + one `app.db`), one process, zero native modules | accepted (S4 done) |
| [0004](0004-event-based-watch-history.md) | Watch history as events with client IDs, everything else derived | accepted |
| [0005](0005-metadata-tmdb-tvmaze.md) | TMDB primary with a built-in key, TVmaze for air times | accepted |
| [0006](0006-integration-adapters-and-inbox.md) | Adapters → inbox → matcher → events | accepted |
| [0007](0007-jellyfin-integration.md) | Jellyfin/Emby: zero-config polling, layered history import, webhook optional | accepted (tested in part, 2026-10-25) |
| [0008](0008-plex-integration.md) | Plex: per-user PIN auth, delta poll by default, webhook optional | accepted (tested in part, 2026-10-25) |
| [0009](0009-auth.md) | Better Auth: local accounts + passkeys; OIDC, Jellyfin and header auth optional | accepted |
| [0010](0010-pwa-first-capacitor-later.md) | PWA first, offline-capable; Capacitor later; push strategy | accepted |
| [0011](0011-distribution-docker-and-proxmox.md) | One arch-independent tarball → Docker image and Proxmox LXC installer | accepted |
| [0012](0012-https-through-the-users-proxy.md) | HTTPS is the user's proxy's job; the app guides, never blocks | accepted |
| [0014](0014-api-conventions.md) | API conventions: `/api/v1`, problem details, cursor pagination, scoped tokens | accepted |
| [0015](0015-branching-and-ci.md) | Branching and CI: pull requests into `main`, GitHub Actions, Linux is authoritative | accepted |
| [0016](0016-ui-foundation.md) | UI foundation: shadcn/ui on React Aria, Tailwind v4, Motion, Lucide | accepted |
| [0017](0017-catalog-identity-and-tracking-writes.md) | Catalog identity by TMDB ID, the server as the only TMDB client, marks expanded on the client | accepted |
| [0018](0018-notifications-and-web-push.md) | Notifications: an in-app list, web push from the server with per-instance VAPID keys, timing per rule | accepted |
| [0019](0019-calendar-feed.md) | The calendar feed: a private, revocable iCal link per person | accepted |
| [0020](0020-charts-with-visx.md) | Charts with visx, styled with the tokens, with our own transform and opacity motion | accepted |
| [0021](0021-episode-comments-layers-and-erasure.md) | Episode comments in three layers (friends, public instance, across instances later), erased rather than anonymised | accepted |
| [0022](0022-public-episode-threads.md) | Public episode threads: watched first, reports, an operator queue, abuse limits, legal notes | accepted |
| [0023](0023-simkl-serializd-justwatch-imports.md) | Simkl JSON backup importer; Serializd and JustWatch wait for an export a person can obtain | accepted |
| [0024](0024-jellyfin-plugin-pairing-and-events.md) | The Jellyfin plugin: pairing with a code, a key per server, sessions as evidence next to the poll | accepted |
| [0025](0025-requests-without-seerr.md) | Requests without Seerr: kept and approved in Dimfall, sent to Sonarr and Radarr; Seerr keeps the lead when connected | accepted |
