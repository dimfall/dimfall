# S3: What a free Trakt account can export

- Date: 2026-10-12
- Question: which data export can a free
  Trakt account still get, and what is its exact format?
- Method: desk research only (no Trakt account was used). **The exact file format is not
  verified.** See "Still to verify".

## Findings

| Question | Answer | Confidence |
| --- | --- | --- |
| Can a free account export? | Yes. Settings → Data (`trakt.tv/settings/data`) has an "Export now" button that builds one ZIP and downloads it. A third-party 2026 guide says VIP is not needed. | Medium: one guide, no official page found |
| What is in it? | JSON files per data type: watch history, ratings (shows, seasons, episodes, films), watchlist, personal lists, collection, comments. Large libraries are paginated into numbered files (for example `ratings-seasons-1.json`). | Medium |
| What is missing? | Followers, followed accounts, likes on comments, app connections and VIP-only stats pages. | Medium |
| Is the API usable for migration? | Creating API apps needs a VIP account, and a free account can keep only one community app connected. So not for import. | Same limits |
| CSV? | Older forum posts list CSV export as a VIP feature; JSON is the free format. | Low |

Known pitfalls from the guide: a numbered file can be missing from a sequence, so a history that
starts long after the account's creation date means the export should be run again. After a
downgrade free accounts keep five personal lists of 250 items.

## What the format probably looks like

The community tool `traktexport` (which uses the API) writes objects shaped like the API's sync
objects, and the web export is described as using the same vocabulary:

- History item: `id`, `watched_at` (`2021-03-22T06:33:24.000Z`), `action` (`watch`), `type`
  (`movie` or `episode`), and a `movie` object, or an `episode` object (`season`, `number`,
  `title`, `ids`) plus a `show` object. `ids` holds `trakt`, `slug`, `imdb`, `tmdb`, `tvdb`,
  `tvrage`; not every ID is always present.
- Ratings carry `rating` (1–10) and `rated_at`; watchlist entries `listed_at`.

## Consequences for the importer (phase 3)

- Match titles by `tmdb` ID first, then `imdb`, then `tvdb`, then title and year. TMDB is our
  catalog key ([ADR 0005](../adr/0005-metadata-tmdb-tvmaze.md)).
- Accept the ZIP as a whole, read every `*.json` in it, and tell the file kind from its content
  and file name, not from one fixed name. Treat unknown files and unknown fields as ignorable.
- Rewatches are separate history items; import them as separate watch events, deduplicated on
  the Trakt history `id` (idempotent import, [ADR 0004](../adr/0004-event-based-watch-history.md)).
- Ratings are 1–10 on Trakt; map to our scale in one place.
- Say plainly in the import screen that followers and likes are not part of the export.

## Built 2026-10-21

`parseTrakt` in `packages/core/src/import/trakt.ts` reads history, ratings and the watchlist by
content, matches on the TMDB IDs in the export, makes stable UUIDv7 IDs from the Trakt history ID
(so a second import adds nothing) and tags viewings `import:trakt`. Entries without a TMDB ID are
counted and shown, not guessed. It is tested against the shapes described above; **a real export
is still to be tried** (below).

## Still to verify

- [ ] A real export from a free account: file names, exact JSON shape of ratings and watchlist,
  and whether `watched_at` is always present. Ask a tester with a Trakt account to send an
  anonymised sample; keep it as a fixture in `apps/server/test/fixtures/trakt/`.
- [ ] Whether the export is still free on the day the importer ships.

## Sources

- [How to Export Your Trakt Data (2026 Guide)](https://www.achriom.com/blog/how-to-export-your-trakt-data/)
- [traktexport on PyPI](https://pypi.org/project/traktexport/) and its
  [README](https://github.com/purarue/traktexport)
- [Trakt forum: "Only as JSON"](https://forums.trakt.tv/t/only-as-json/52597)
- [AlternativeTo: Trakt stricter limits for free users](https://alternativeto.net/news/2025/2/trakt-tv-has-set-stricter-limits-for-free-users-and-raised-vip-subscription-prices-by-100-/)
