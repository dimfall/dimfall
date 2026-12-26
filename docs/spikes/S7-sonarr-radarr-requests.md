# S7: Sending requests to Sonarr and Radarr

- Date: 2026-12-25
- For: [ADR 0025](../adr/0025-requests-without-seerr.md)
- Tried on: Sonarr 4.0.20 and Radarr 7.1.2 (LinuxServer images) with [this script](s7/), on a network of
  their own without an indexer or a download client. Run it again with `sh docs/spikes/s7/run.sh`.

## Answers

| Question | Answer |
| --- | --- |
| Add a film by TMDB ID and look for it at once? | **Yes.** Title, profile and folder are enough; the search starts by itself |
| Add a series with only the chosen seasons? | **Yes, but only with `addOptions`** (below) |
| Add something that is there already? | Refused with 400 and the code `MovieExistsValidator` or `SeriesExistsValidator`. Nothing changes |
| One more season of a series that is there? | **Yes.** Read the series, switch the season on, `PUT` it back, then `SeasonSearch` |
| Does that keep the admin's own choices? | **Yes.** Profile, folder and the other seasons stayed |
| A profile or folder that is gone? | Refused with 400, with a code per field |
| An ID nobody knows? | Refused with 400; Sonarr's lookup gives an empty list |

## What could go wrong

- **Sonarr can say yes and do nothing.** Added without `addOptions`, the series and season 2 are on,
  but none of its 13 episodes are, so nothing would ever be found. With
  `addOptions: { searchForMissingEpisodes: true }` all episodes of exactly the chosen season are on. The
  answer to the request is 201 in both cases, so the episodes must be checked, not the answer.
- **`monitor: "none"` switches everything off**, the chosen season too. Leave `monitor` out.
- **A season can be on while its episodes are off.** Putting the series back does not repair that;
  `PUT /episode/monitor` does.
- **New seasons come by themselves.** Sonarr's own default for `monitorNewItems` is `all`: whoever asks
  for season 2 also gets every later new season, without a request. `none` keeps it to what was asked.
- **Radarr's film editor** (`PUT /movie/editor`) switches monitoring on without sending the whole film
  back, so it cannot undo a change made in the meantime.

## Seasons of TMDB and TVDB

Attack on Titan and Money Heist have the same seasons in both. Sonarr has 23 for One Piece and 4 for
JUJUTSU KAISEN; TMDB's were not at hand, so no real difference was tried. Equal numbers also do not prove
equal episodes. The rule stays: a season Sonarr does not know fails with that reason.

## Not tried

- A real download, and the states while it runs.
- A new episode in a season that is on.
- Sonarr 3 and Radarr before 7.
- Two changes to one series at the same moment.
