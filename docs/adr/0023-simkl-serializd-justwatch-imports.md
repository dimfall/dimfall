# 23. Imports from Simkl, Serializd and JustWatch

- Status: accepted (2026-11-21)
- Date: 2026-11-21

## Context

Phase 3 promised importers for Simkl, Serializd and JustWatch; until now they
came in only through the generic CSV importer. What each service lets a person take out was
researched on 2026-11-21 from the services' own documentation and from published tools, so that no
format is invented.

## What each service offers

| Service | What a person can get | Sources |
| --- | --- | --- |
| **Simkl** | Export page: a JSON backup (a ZIP with a JSON file; full lists of movies, shows and anime with IDs, ratings, memos and the complete episode list) and a CSV backup (last watched episode per title only: title, IDs, year, last episode number, last watch date, rating, memo). Plans differ between Simkl's own pages. The API (`GET /sync/all-items`) is free. | [Export options](https://docs.simkl.org/how-to-use-simkl/advanced-usage/import-export-data/exporting-from-simkl/export-options), [data formats](https://docs.simkl.org/how-to-use-simkl/advanced-usage/import-export-data/exporting-from-simkl/export-data-formats), [what is included](https://docs.simkl.org/how-to-use-simkl/advanced-usage/import-export-data/exporting-from-simkl/faq/what-data-is-included-in-the-exported-file-e.g.-watched-episodes-ratings-comments-etc.), [API reference and OpenAPI spec](https://api.simkl.org/openapi.json), [list statuses](https://api.simkl.org/conventions/list-statuses) |
| **Serializd** | Nothing official: "no export button and no public API" (a 2026 guide); the developer plans one. Unofficial browser extensions and a password-based script exist; none is documented by Serializd and their file formats are not published. | [Achriom guide](https://www.achriom.com/blog/import-data-into-serializd/), [serializd_to_trakt](https://github.com/mwsmws22/serializd_to_trakt) |
| **JustWatch** | No export button. Its support team sends a CSV on request (a GDPR access request works too), covering watched films, listed episodes, the watchlist and likes; the columns are not published anywhere we could find. A third-party Chrome extension scrapes the lists (the terms restrict automated access). | [Refract guide](https://getrefract.app/guides/import-justwatch), [Watchlist Boosted guide](https://watchlistboosted.com/guides/export-justwatch-watchlist), [9to5Mac on JustWatch's TV Time importer](https://9to5mac.com/2026/07/09/as-tv-time-prepares-to-shut-down-justwatch-launches-migration-tool/) |

## Decision

1. **Build the Simkl JSON importer** (`packages/core/src/import/simkl.ts`), read in the browser like
   its siblings and joined to the same matching and import flow. **Simkl does not publish a sample
   of the backup file.** The reader follows the documented shape of the API's `all-items` response
   (`shows`, `movies` and `anime` arrays with `status`, `user_rating` 1 to 10, `last_watched_at`,
   `added_to_watchlist_at`, `seasons[].episodes[].watched_at`, `ids`), which the backup is
   expected to share; it also accepts the lists one level down, ignores unknown keys and checks
   every entry on its own. A real backup is the open test.
2. **Matching:** TMDB ID (no lookup needed), else IMDb ID, else TVDB ID, else name and year.
   Anime often has only MAL or AniDB IDs, so it falls to name and year. The resolver now falls
   through from an IMDb ID TMDB does not know to the TVDB ID and the name instead of giving up.
3. **Mapping:** episodes become viewings on their own date (`watched_at`), undated when the file has
   none; films are seen when completed or dated; ratings 1 to 10 become half stars as for Trakt;
   `plantowatch` is the watchlist. Dropped and on-hold titles are no history (only their watched
   episodes come in). Anime episodes use Simkl's TVDB mapping where it exists; an episode with no
   season is counted as unusable, not guessed. Synthesised rewatch sessions are ignored so
   nothing is counted twice.
4. **No Simkl CSV importer.** It holds only the last episode per series, and its columns are not
   published; it can still be read through the generic CSV importer.
5. **Serializd and JustWatch get no importer yet.** There is no export a person can obtain (Serializd) or
   no published file format (JustWatch's support CSV). Inventing a format would break on the first real file.
   The import page's CSV step says so and points to the generic CSV importer, which handles a
   JustWatch CSV once someone has one. Revisit when Serializd ships its export or a real JustWatch
   file is available.
6. **Reviews:** Simkl's export has ratings and memos; no importer in this app carries review text,
   so none is added here. Serializd's season and episode reviews wait for its export.

## Consequences

- One more tile on the import page; no server route is added. The resolver change is covered by a
  test in `apps/server/test/browse.test.ts`.
- Fixtures: the Simkl tests use a file reconstructed from the documented API shape (titles and IDs
  from the documentation's own examples), not a real backup.
