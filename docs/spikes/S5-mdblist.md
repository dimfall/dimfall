# S5: MDBList limits, terms and coverage

- Date: 2026-10-12
- Question: MDBList's current free limits,
  terms, and coverage of Rotten Tomatoes, Metacritic and Letterboxd scores; OMDb as fallback.
- Method: desk research only (no key was created). **The terms question is not settled** and the
  endpoint details are not verified, see "Still to verify".

## Findings

| Question | Answer | Confidence |
| --- | --- | --- |
| Free limit | 1,000 API requests per day, per account (shared by all keys and apps), plus 1,000 reads and 300 writes per 5 minutes on every tier. Paid tiers go from 10,000 to 250,000 per day. Older posts quoting 100 per day are out of date. | High: MDBList's own API page |
| Key | Free key from the MDBList preferences page. | High |
| Sources | Per the community plugins that use it: IMDb, TMDB, Trakt, Letterboxd, Metacritic (critic and user), Rotten Tomatoes (critic and audience). | Medium: third-party READMEs |
| Rate-limit signals | `X-RateLimit-Limit`, `-Remaining` and `-Reset` headers; `429` when over. | Medium |
| Terms | MDBList's terms and privacy policy say nothing about API use, caching, redistribution, or open-source use; they only require compliance with applicable law and third-party terms. The ratings come from IMDb, RT, Metacritic and Letterboxd, whose own terms restrict reuse. | High that the terms are silent; the legal position is open |
| Free account caveats | Free lists may stop updating after about 120 days of inactivity; this concerns lists, not the ratings lookup. | Low |

## Fit with the design

The plan holds with margin to spare. One refresh per title per week
for a library of 2,000 titles is about 300 requests a day, under a third of the free limit,
even before batching. An instance with a large library would spread refreshes over the week and
stop for the day on a `429`.

## Consequences

- The adapter reads the rate-limit headers, stops when `Remaining` reaches zero and resumes after
  `Reset`; nothing is retried in a loop.
- Cache scores per title and refresh weekly, never on page view. Show the TMDB score only when no
  key is set (as designed).
- **Attribution and use:** we show scores to the person who configured their own key on their own
  instance, and we do not republish them (no public API or export of third-party scores). That
  keeps us inside what the sources' terms most plausibly allow, but it is a judgement, not a
  guarantee. Settle it before a public instance shows scores to many users, where the
  operator's key serves everyone.
- Keep OMDb as a second adapter behind the same interface, as planned.

## Verified 2026-10-21 (from the published API description)

- Lookup by TMDB ID: `GET https://api.mdblist.com/tmdb/{movie|show}/{tmdbId}?apikey=...`; a batch
  lookup of up to 200 items exists (`POST /tmdb/{type}`), not used yet.
- The answer has a `ratings` list of `{ source, value, score, votes, url }`. Sources include
  `imdb`, `tomatoes`, `popcorn`, `metacritic`, `metacriticuser`, `letterboxd`, `trakt`, `tmdb`,
  `rogerebert`, `myanimelist`. We show IMDb, Rotten Tomatoes (critics and audience), Metacritic and
  Letterboxd.
- Rate-limit headers and `429` as described above; an unknown key answers `401`.
- Built: `apps/server/src/catalog/ratings.ts`, configured with `MDBLIST_API_KEY` (engineering §1).

## Still to verify

- [ ] Create a free key and confirm the verified details above against live answers.
- [ ] Write to MDBList (or read their Discord/FAQ) and ask whether an open-source self-hosted
  app showing scores from a per-user key is acceptable.
- [ ] OMDb's current free limit (1,000 per day was the figure for years) and its terms.

## Sources

- [MDBList API page](https://docs.mdblist.com/docs/api) and
  [supporter tiers](https://docs.mdblist.com/docs/supporter)
- [MDBList terms](https://mdblist.com/terms/)
- [Kometa wiki: MDBList](https://kometa.wiki/en/latest/config/mdblist/)
- [Prairie MDBList plugin](https://github.com/Prairie-Server/prairie-plugin-metadata-mdblist)
- [Kometa discussion on rate limits](https://github.com/Kometa-Team/Kometa/discussions/2819)
