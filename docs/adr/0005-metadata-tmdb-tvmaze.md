# 5. TMDB primary with a built-in key, TVmaze for air times

- Status: accepted
- Date: 2026-10-07 (revised the same day: built-in key and no local resizing; revised 2026-12-04: no project key ships until one is registered and allowed)

## Context

The app needs search, titles, episodes, images, cast, watch providers and air times, ideally in the
user's language. TMDB is free for non-commercial use, with attribution. Its rate limits sit around
40 requests per second; whether they count per key or per address is not stated (checked
2026-10-19). TVDB is paid. TVmaze is free without a key and
has exact air times. TMDB's watch-provider data comes from JustWatch.

## Decision

- **TMDB** for everything except air times. **TVmaze** for airstamps, looked up by TVDB or IMDb ID.
- A **project TMDB key ships in the build** once one is registered and TMDB's terms allow it. An own key can be set in the settings and always
  wins; next comes the `TMDB_API_KEY` environment variable, then the project key
  ([engineering §1](../engineering.md#1-configuration)). If TMDB rejects the project key, the instance keeps working from its cache and the UI asks
  for an own key. **Not yet in place:** until the project has registered a key and it is clear that
  TMDB's terms allow one key for all installs, releases ship without one and each instance
  enters its own free key.
- Metadata is fetched in the instance's languages (e.g. `nl-BE` and `en-US`), falling back to the
  original language.
- Tiered refresh: returning series daily, ended series and films monthly. In between, the TMDB
  `/changes` endpoints are used. A token bucket keeps requests well under the limit.
- **Images:** fetch the TMDB sizes the UI uses (posters w185/w342/w780, backdrops w780/w1280), and
  cache them as delivered under `DATA_DIR/images`, with an LRU size limit. No local resizing.
- **Attribution:** TMDB on the About page and in the footer. **JustWatch** next to every
  where-to-watch block, as their terms require.

## Reasoning

A shared key costs TMDB little, because each server caches the catalog and keeps its own pace. A
built-in key removes one of the two external setup steps for the standalone user.

Using TMDB's own image sizes avoids a native image library and CPU load on small hardware, with
the same visual result.

## Consequences

- External IDs (tmdb, imdb, tvdb, tvmaze) are stored on every title. They are what makes matching
  integrations reliable (ADR 0006).
- The project key is a soft dependency on the project's TMDB account. The fallback path (own key)
  is tested in CI ([ADR 0015](0015-branching-and-ci.md)).
