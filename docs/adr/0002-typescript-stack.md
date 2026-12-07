# 2. TypeScript end-to-end: Node 24, Hono, Drizzle, zod, React

- Status: accepted
- Date: 2026-10-07 (replaces the Django draft)

## Context

The app is mostly HTTP traffic (webhooks, polling, TMDB) behind a rich mobile UI. It will be
installed by strangers on small hardware, and should later get a native app with little extra
work. It needs contributors.

## Decision

| Layer | Choice |
| --- | --- |
| Runtime | Node 24 LTS |
| HTTP / API | Hono, with `@hono/zod-openapi` (OpenAPI generated from the same schemas that validate) |
| Database access | Drizzle ORM on SQLite (ADR 0003); migrations as reviewed SQL files |
| Validation and contracts | zod, in `packages/core`, shared by server, web and later native |
| Auth | Better Auth (ADR 0009) |
| Frontend | React, Vite, TypeScript, TanStack Query and Router, Tailwind v4, shadcn/ui on React Aria ([ADR 0016](0016-ui-foundation.md)), visx for charts ([ADR 0020](0020-charts-with-visx.md)) |
| API client | Generated from OpenAPI into `packages/api-client` |
| Tooling | pnpm, Vitest, Playwright, Biome |
| Dev environment | Devcontainer (also avoids Windows application-control policies blocking native toolchain binaries) |

## Reasoning

One language means:
- Schemas, types and domain logic (what counts as "watched", how Up Next is ordered) are shared by
  the server, the web app and a future native app.
- Lower idle memory than Python.
- The largest contributor pool. Most popular self-hosted apps (Immich, Jellyseerr, Karakeep,
  Audiobookshelf) are TS.

Hono is small and fast, and runs on Node now and on Bun later if that ever pays off.

Alternatives considered:
- **Django + React:** the stack of the first draft. Its strengths (admin, ORM, Python ecosystem)
  matter little here, and a second language costs on sharing, memory and contributors.
- **Go + React:** the best footprint and a single binary. But it is a second language, with no
  shared types with the frontend. Most of the distribution gain is captured by ADR 0003's
  zero-native-modules rule anyway.
- **NestJS:** heavier and more ceremony than needed.
- **Next.js / SvelteKit full-stack:** server rendering adds little to an installed PWA. SvelteKit
  closes the React Native route.
- **Rust:** too slow to build for a one-person start.

## Consequences

- No free admin UI. Admin screens (users, integrations, jobs, settings) are built as normal app
  screens; self-hosters need them anyway.
- Drizzle migrations are less mature than Django's. Upgrade safety (backup before migrate, upgrade
  tests from the previous release in CI, ADR 0015) is mandatory.
- Domain logic goes in `packages/core` as pure functions, not in route handlers. This is what makes
  it reusable.
