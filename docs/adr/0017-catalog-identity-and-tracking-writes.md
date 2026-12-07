# 17. Catalog identity, the server as the only TMDB client, and how marks are written

- Status: accepted
- Date: 2026-10-16

## Context

Phase 1 adds the catalog (titles, seasons, episodes from TMDB) and marking. Three things need to
be fixed before code depends on them: how `app.db` refers to catalog rows, who talks to TMDB, and
how one tap ("mark this season", "watched up to here", catch-up) becomes watch events that also
work offline (ADR 0004).

## Decision

**Catalog identity**
- `catalog.db` is a cache that can be rebuilt from TMDB. `app.db` never stores its row IDs.
- Titles are referred to as `movie:<tmdbId>` or `tv:<tmdbId>`. Episodes are referred to by their
  TMDB episode ID; the event also keeps the title key and the season and episode numbers it had
  when it was created, for display and for recovery when TMDB renumbers a season.

**TMDB access**
- The server is the only TMDB client. Search, discovery, title pages and images go through our API
  (`/api/v1/...`, images under `/api/images/...`). The browser never calls TMDB, so neither the
  user's address nor the key leaves the server, and the image cache works for everyone.
- Both TMDB credentials are accepted: the v3 API key and the v4 API Read Access Token. The token is
  sent as `Authorization: Bearer` and never in a URL. The order stays as in ADR 0005.

**Writing marks**
- The client turns every mark into one event per episode or film, each with its own UUIDv7, using
  the episode list the title page already holds (cached for offline use). "Season", "series",
  "up to here" and catch-up are one batch request. Undo of a mark deletes the same IDs
  (tombstones); undo of a removal restores them (ADR 0004).
- The server checks that every episode exists (fetching the title if needed) and ignores IDs it
  already has.
- **Rewatch numbers and dedup are derived** from the ordered, non-deleted events instead of being
  stored on the event (a change to ADR 0004). Offline merges from several devices then cannot leave
  them inconsistent.

## Reasoning

- TMDB IDs are stable and already the catalog's key (ADR 0005). Keying `app.db` on them makes a lost
  or corrupted `catalog.db` a refetch, not data loss.
- Episode IDs survive TMDB reordering better than season/episode numbers; keeping the numbers as a
  copy gives a fallback.
- Proxying keeps the privacy promise and lets one cached poster serve every user.
- Expanding on the client is what makes a season mark work offline and undo exact; the server
  cannot know which IDs an offline client used otherwise.

## Consequences

- One request per mark, at most a few hundred events for a long series; the batch endpoint takes
  up to 1,000.
- `rewatch_no` in ADR 0004 becomes a computed value.
- The image route has to respect the LRU limit and must not become an open proxy: it only serves
  TMDB paths with the sizes the UI uses.
