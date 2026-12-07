# 1. AGPL-3.0 with an app-store exception, one monorepo

- Status: accepted (2026-11-13)
- Date: 2026-10-07 (revised the same day; revised 2026-10-09: when the license
  files are added; revised 2026-11-13: accepted, with the comparison against FSL below)

## Context

The project is meant to be used and improved by others. A server, a web app, shared packages, an
installer and, later, a native app all change together. The native app is meant for the App Store
and Play Store.

## Decision

- License: **AGPL-3.0-or-later**, plus an **additional permission under AGPLv3 section 7** that allows
  distributing the native apps through app stores whose terms add usage restrictions (the Apple App
  Store). Both are in the repository root: `LICENSE` and `LICENSE-EXCEPTION.md`.
- Contributions are accepted under DCO (`Signed-off-by`). No CLA.
- One public repository, with pnpm workspaces:

  ```
  apps/server        Hono API + job loop
  apps/web           React PWA
  apps/mobile        Capacitor shell (later)
  packages/core      zod schemas, domain types, pure domain logic
  packages/api-client  generated from OpenAPI
  installer/         Proxmox helper script
  themes/jellyfin    the Dimfall theme for Jellyfin (MIT, see below)
  deploy/            Dockerfile, compose.yml
  docs/
  ```

- One exception (2026-12-03): the Dimfall theme for Jellyfin in `themes/jellyfin/` is custom CSS
  for another project's web client, under the **MIT license** (its own `LICENSE`, contributions
  there under MIT too), and is also published in its own public repository
  ([engineering §15](../engineering.md#15-the-jellyfin-theme)).

## Reasoning

AGPL lets anyone use, self-host and modify the app. Anyone who offers a modified version as a
service over a network must publish their changes. That protects against a closed SaaS fork of community
work.

The installation-information clause of (A)GPLv3 conflicts with the App Store's terms. Apps that
ship there either own all copyright or carry an explicit permission, as Signal did for libsignal (Nextcloud and KDE Connect only promise
not to enforce, which is weaker).
Under DCO every contributor keeps their copyright, so an exception added *later* would need every
contributor's consent. Adding it before the first external contribution costs nothing.

A monorepo keeps the API contract, the shared domain code, the generated client and the installer
in one commit.

Weighed against FSL-1.1 (2026-11-13): FSL would forbid a competing service outright,
but it is source-available rather than open source, needs a contributor licence agreement, and
the self-hosting audience and the community-scripts listing expect an OSI license. The
release is meant as an open-source release. What FSL would protect is covered well enough by AGPL
(a competing service must publish its changes) and by a trademark on the name (nobody else may
call it Dimfall).


## Consequences

- The exception text was reviewed and made final on 2026-12-05, before any external contribution;
  the text is in `LICENSE-EXCEPTION.md`. Contributions carry the permission
  (`CONTRIBUTING.md`), and the license check keeps third-party GPL and AGPL code out, since the
  permission cannot cover it.
- Dependencies must be compatible with the chosen license; CI checks licenses ([ADR 0015](0015-branching-and-ci.md)).
- No Turborepo or Nx until build times call for it.
