# 14. API conventions: versioned REST + JSON, problem details, cursors, scoped tokens

- Status: accepted
- Date: 2026-10-09

## Context

The same HTTP API serves the web app, the later native apps, scripts, and the public REST API that
the product promises (integrations). Once people write scripts against it, its shape is hard to
change. Conventions decided before the first endpoint keep it consistent, and let the client in
`packages/api-client` be generated rather than written by hand (ADR 0002, ADR 0010).

## Decision

- **REST over HTTPS with JSON bodies.** The app's own API lives under a versioned path,
  `/api/v1/…` (for example `/api/v1/instance`, `/api/v1/sync`). Four groups stay outside it:
  incoming webhooks (a media server's at `/hooks/media/<server>/<secret>`, ADR 0007; a generic one
  is planned, ADR 0006) and Better Auth's routes (`/api/auth/…`,
  ADR 0009), because their shape is set by others, and the health checks (`/api/health`,
  `/api/health/ready`), which must never change for Docker and monitoring, and the calendar feed
  (`/ical/<token>.ics`, ADR 0019), whose URL people paste into calendar apps.
- **Errors** are RFC 9457 problem details (`application/problem+json`): `type`, `title`, `status`,
  `detail`, plus a stable machine-readable `code` (for example `title_not_found`,
  `friend_request_exists`). Clients act on `code`, never on the text.
- **Pagination** is cursor-based: the request takes `limit` and `cursor`, and the response returns
  the items plus `nextCursor` (absent on the last page). No offset pagination.
- **JSON fields** are camelCase. **Timestamps** are ISO 8601 in UTC (`2026-10-09T19:30:00Z`).
  Dates without a time (air dates, "watched on that day") are ISO dates (`2026-10-09`).
- **Auth:** cookie sessions for the web app, bearer tokens for everything else (ADR 0009). Per-user
  **API tokens** carry scopes: `read`, `write`, and an `admin` scope that only an admin can create
  and that only reaches instance and user-management endpoints.
- **Rate limits** on the auth endpoints, and per token on the rest. A limited request gets `429`
  with a `Retry-After` header.
- **The OpenAPI spec is generated** from the zod schemas that validate each route
  (`@hono/zod-openapi`, ADR 0002). The client in `packages/api-client` is generated from that spec
  and never edited by hand. The spec is published with each release as the public API reference.
- **Compatibility:** within v1, changes are additive only (new endpoints, new optional fields, new
  error codes). A breaking change goes into a new version path (`/api/v2/…`), and the old version
  keeps working for at least one minor release with a deprecation note in the release notes.

## Reasoning

- REST + JSON with OpenAPI is what scripts, Home Assistant and other self-hosted tools expect, and
  what `@hono/zod-openapi` produces directly from the validation schemas.
- A version in the path is visible in every log line and easy to route; a header is easy to forget.
- Problem details are a standard, so clients and tools understand them without our documentation.
  The stable `code` lets the UI show a translated message (i18n).
- Cursors stay correct while new events arrive, which offset pagination does not (a history list
  that grows while you scroll).
- Scoped tokens let a user give a script read-only access, and keep admin power out of everyday
  tokens.

## Consequences

- Every route defines its request, response and error schemas in zod. A route without them does
  not generate a client method, so it cannot be used from the web app.
- CI checks that the generated spec and client are up to date ([ADR 0015](0015-branching-and-ci.md)).
- The sync endpoint (ADR 0004) uses the same cursor convention.
- Rate-limit counters live in memory in the one process (ADR 0003); a restart resets them, which is
  acceptable.
