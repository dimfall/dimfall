---

title: Using the API
description: Sign in to the Dimfall REST API with a bearer token, and how its answers and errors look.
sidebar:
order: 3
---

Everything the app does goes through a REST API with JSON, and you can use the same API from your
own scripts. The [operation reference](/reference/api/) is generated from the server's OpenAPI
description, the same one that generates the app's own client, so it lists exactly what the server
offers.

|                      |                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------ |
| Base address         | `https://<your server>/api/v1`                                                       |
| Description          | `GET /api/v1/openapi.json` (OpenAPI 3.1), on your own server                         |
| Sign-in and sessions | Under `/api/auth/`                                                                   |
| Conventions          | [ADR 0014](https://github.com/dimfall/dimfall/blob/main/docs/adr/0014-api-conventions.md) |

## Signing in

Scripts use a **bearer token**. Sign in with a username and password; the token comes back in the
`set-auth-token` header:

```bash
curl -si https://tv.example.com/api/auth/sign-in/username \
  -H 'content-type: application/json' \
  -d '{"username":"sam","password":"…"}' | grep -i '^set-auth-token'
```

Send it with every request:

```bash
TOKEN=...
curl -s https://tv.example.com/api/v1/up-next -H "authorization: Bearer $TOKEN"
```

The token is a session of that account, with all its rights: treat it like the password. It ends
when you sign out (`POST /api/auth/sign-out` with the token), when the password changes, or when
the session expires. Scoped API tokens (read only, read and write) are planned and not available
yet.

Requests with a bearer token need no `Origin` header. Requests with the app's cookie that change
something must come from the app's own address.

## Answers

- JSON in, JSON out. Times are ISO 8601 strings or, where a field says so, milliseconds since 1970
  (UTC).
- Lists that can grow are paged with a cursor: pass the `cursor` from one answer to get the next
  page.
- Errors are [problem details](https://www.rfc-editor.org/rfc/rfc9457) (`application/problem+json`)
  with a stable `code`, such as `last_admin`, next to the human-readable `title`.
- Sign-in, password checks and a few other account routes answer `429` when they are tried too
  often. Wait a quarter of an hour and try again.

## Watch events

Viewings are recorded as events with an ID the client makes (a UUIDv7). Sending the same event
twice records it once, so a script can safely retry. Deleting a viewing leaves a tombstone that a
restore can undo. The model is in
[ADR 0004](https://github.com/dimfall/dimfall/blob/main/docs/adr/0004-event-based-watch-history.md) and
[ADR 0017](https://github.com/dimfall/dimfall/blob/main/docs/adr/0017-catalog-identity-and-tracking-writes.md).

## Webhooks and calendar links

Two kinds of address need no sign-in, because a secret is part of the address: the media server
webhooks ([Webhooks](/integrations/webhooks/)) and each person's private calendar link
(`/ical/<token>.ics`).
