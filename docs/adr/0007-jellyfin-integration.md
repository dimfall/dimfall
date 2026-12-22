# 7. Jellyfin and Emby: zero-config polling, layered history import, webhook optional

- Status: accepted (tested in part, 2026-10-25)
- Date: 2026-10-07 (revised the same day: polling as default; revised 2026-10-09:
  who connects and links users, without households; revised 2026-10-25: the poll asks for user
  data saved since its cursor, and the endpoints of Jellyfin 10.9 and later; revised 2026-11-14:
  the webhook only wakes the poll, how write back finds items and avoids counting twice, how a
  person links themselves by signing in (neither the password nor the session token is kept), and
  that the history import reads the Playback Reporting log when the plugin is there; revised
  2026-12-06: bulk marks, episode names, Jellystat as a second session log, a log date filling in a
  stored viewing, and the 80 % threshold)

## Context

Jellyfin's `UserData` stores the play count and last played date per item. The optional Playback
Reporting plugin stores every playback. The Webhook plugin can push `PlaybackStop`, but needs a
hand-written template in the Jellyfin dashboard: the most error-prone setup step in the app. Emby's
API is largely the same.

## Decision

- **Connect:** server URL + Jellyfin admin API key, entered once by the admin of the self-hosted
  instance. Media servers are not offered on a public instance. Each app user is linked to a Jellyfin user, either by the instance
  admin or by the user signing in with their Jellyfin credentials once.
- **Signing in to link yourself** (revised 2026-11-14): in Settings, a person enters their
  username and password on the server. Our server sends them once to
  `POST /Users/AuthenticateByName` (body `{ Username, Pw }`, as in Jellyfin's OpenAPI document
  12.4.0 and Emby's UserService), with a header that names the client and one device per person
  and server (`Client`, `Device`, `DeviceId`, `Version`; Jellyfin `Authorization: MediaBrowser …`,
  Emby `X-Emby-Authorization: Emby …`) and no token, so the admin's key never goes with it. Only
  the returned `User.Id` and `User.Name` are used, through the same link path as the admin's:
  a user linked to someone else is refused, another user than before forgets what was remembered
  for the old one, and the history import follows. Signing in as the user one is already linked
  to changes nothing.
  - **Nothing secret is kept.** The password passes through and is never stored or logged. The
    access token Jellyfin or Emby returns is not kept either: the admin's key already reads that
    user's history and resume points, so a token per person would only be a second credential to
    seal, rotate and lose. The session it opens is logged out at once (`POST /Sessions/Logout`
    with that token), so no stray device stays in the person's list on the server.
  - **Guessing is limited**, in fifteen-minute windows, two ways: five sign-ins per person and
    server, as for account actions, which a success does not reset (signing in as yourself buys
    no more guesses); and two wrong passwords per username on a server, whoever types them,
    reset only by the right password. The second keeps people here below the few failed
    sign-ins after which Jellyfin or Emby may disable that user (Jellyfin's per-user
    `LoginAttemptsBeforeLockout`; its default is not in the API document), so nobody can lock
    someone else out through us. Each attempt counts before the call, so parallel guesses count
    too; a server that does not answer, or answers something unexpected, does not count. A
    refusal says when to try again (`Retry-After`). An unknown user and a wrong password get the
    same answer. Like the rest of the media module, the route exists only on a self-hosted
    instance.
- **Live tracking, default:** **no configuration in Jellyfin**. Every 5 minutes, per linked user,
  fetch the played items newest first by play date (`sortBy=DatePlayed`), page by page until an
  item was last played before the last cursor (with a day of overlap, see the
  addendum of 2026-12-22), so the cost follows what
  changed and not the size of the library. An item whose last played moment is newer than the one
  remembered becomes a `PlaybackEvent` at that moment. Not `minDateLastSavedForUser`, which the
  first version used: from Jellyfin 10.11 it filters on the item's own save date, which a library
  scan moves and a viewing does not, so new viewings were missed (seen on 12.4, 2026-12-08).
- **Endpoints:** Jellyfin 10.9 and later take the user as a parameter (`/Items?userId=…`) and an
  `Authorization: MediaBrowser Token="…"` header; Emby keeps `/Users/{id}/Items` and the
  `X-Emby-Token` header. That is the whole dialect difference so far.
- **Live tracking, optional:** the Webhook plugin (Emby: its own webhooks), for instant updates.
  Each server gets a secret address (`/hooks/media/<server>/<secret>`, 192 bits, sealed at rest,
  compared in constant time). A call to it does not carry the viewing: what is posted is never
  read, and the call only puts one keyed `media.hook` job in the queue (ADR 0003) for that server,
  due in ten seconds, so a burst of events polls once, it survives a restart and never runs beside
  the scheduled poll. That job polls only links whose history is in; a first import that keeps
  failing stays with the scheduled poll. The server's own played state decides what counts, exactly as in the poll, so any
  template works, a forged body can record nothing, and no template has to be maintained. The poll
  keeps running as a safety net.
- **History import (revised 2026-11-14)**, in order: the session logs (the Playback Reporting log
  if the plugin is present and, since 2026-12-06, Jellystat's sessions when the admin adds its key;
  Jellyfin only, see the addendum below); otherwise `UserData` (one dated event plus `PlayCount − 1` undated
  events). The plugin's part, per import and per linked person:
  - *Detect:* `GET /Plugins` lists the plugin (ID `5c534381-91a3-43cb-907a-35aa02eb9d2c`, status
    `Active`). One cheap call per import; nothing is cached.
  - *Read:* `POST /user_usage_stats/submit_custom_query` with `{ CustomQueryString, ReplaceUserId:
    false }` (the plugin's only way to read its table from outside; admin only, so the API key we
    already have). A fixed read-only `SELECT rowid AS RowId, DateCreated, ItemId,
    PlayDuration FROM PlaybackActivity WHERE UserId = '…' AND ItemType IN ('Movie', 'Episode') AND rowid > n ORDER BY
    rowid LIMIT 2000`, paged by `rowid` until an empty answer (the plugin may answer fewer rows than
    asked), at most 100 pages and 8 MB per answer. The plugin's code gives every cell as text; cells
    that come as JSON numbers are accepted too, and columns are found by name. The endpoint takes SQL text and no parameters, so
    the user ID is accepted only as plain letters and digits (Jellyfin writes IDs as 32 hex digits)
    and everything else is a number we wrote.
  - *Time:* `DateCreated` is the local time of the Jellyfin process, with no offset (the plugin
    writes `DateTime.Now`), and the official Docker image runs in UTC unless `TZ` is set, so the
    linked person's zone is only a guess. The server's own `LastPlayedDate` is UTC and saved when
    playback stops, so for an item whose newest logged session is its last play, `DateCreated +
    PlayDuration` minus `LastPlayedDate` is the server's offset, give or take the time paused. The
    median of those over the items (pairs beyond ±14 hours are not clocks), rounded to a quarter
    hour, is the offset (`serverClock`). If the guessed zone (the person's preference, else this
    server's) has that very offset when those items were played, the zone is kept, so winter and
    summer time come out right; otherwise the offset is used as it is. With nothing to pair, the
    guess stands, and a wrong guess moves a viewing by hours, never changes how many there are or
    their IDs. A viewing is never dated after now.
  - *What counts as a viewing (`packages/core/src/media/playback.ts`):* a row is one playback
    session with `PlayDuration` seconds actually played (pauses excluded). Sessions of one item, in
    time order, add up while each starts within 6 hours after the previous one ended (a film
    paused and resumed the same evening, also past midnight). A run reaching **80 % of the item's
    runtime** (Jellyfin marks played at 90 % of the position, its `MaxResumePct`, but played time
    leaves out a skipped intro, recap and credits; 90 % missed whole seasons, revised 2026-12-06;
    **20 minutes** when the server has no runtime; never
    under a minute) is one viewing, dated by its first session, and closes: a rewatch starts a new
    run. A run that never gets there is a partial watch and counts for nothing.
  - *Combined with `UserData`:* the play count is still the server's word for how often something
    was played, and the log may be younger than the server (the plugin installed later, or old
    rows deleted by its own data-retention setting). So the history of an item is the same slots
    as without the log, with dates: the newest logged viewing takes slot 0, the next slot 1, and
    so on; slots the log does not explain (`PlayCount` larger than the viewings found) stay
    undated, as before; a log with more viewings than `PlayCount` (a reset play state) adds slots,
    since it is evidence of real viewings. If the server's last play is later than the newest
    logged viewing plus its runtime plus the 6 hours (a play finished the next day, or skipped
    ahead, which the rule did not take as a viewing), slot 0 stays the server's, dated as without
    the log, and the logged viewings take the slots after it. Only items `UserData` has as played
    are imported, so something marked unplayed since stays out. A slot has the same ID with or
    without the log (`importId` of server, person, item and slot number). Only the history import
    reads the log; the five-minute poll stays on `UserData`.
  - *Importing again:* an import that runs again (the first one failed, say) sends every item the
    poll already remembers down the poll's path (a new viewing only if played since), and uses the
    log only for items not yet known; slotting a known item again would date the newest play
    twice, once as a slot and once as the poll's viewing. Linking the same person again does not
    import their history again (the cursor and `importedAt` stay), so the log is read once per
    person and item, when they are first imported. Linking another user there starts over, as before.
  - *Fails quietly:* if the plugin cannot be read for any reason (an error, an unexpected shape, a
    log too long), one line goes in the log and the import continues with `UserData` alone.
- **Write back** (opt-in per person and server, in Settings): marking something in the app marks
  it played on the server (Jellyfin 10.9+: `POST /UserPlayedItems/{id}?userId=&datePlayed=`; Emby:
  `POST /Users/{id}/PlayedItems/{id}?DatePlayed=`), and an undo that leaves no viewing of it marks
  it unplayed (`DELETE` on the same paths); both answer with the item's user data (checked against
  the Jellyfin OpenAPI document 12.4.0 and Emby's REST reference, 2026-11-14). Only marks the
  person made (`manual`, and `together` viewings they approved) are written back: never imports,
  which are history and would replay it, and never viewings that came from a media server. An
  import is sent only when the person ticks "Also mark as played on …" when starting it: then each
  film or episode in it is one job for every server they are linked to (whatever the Settings
  switch says), half a second apart so polls and notifications keep their turn, under the same
  rules (played there already is left alone; Jellyfin and Emby get the newest date of the import,
  Plex dates the mark itself). The item
  is found by name (`searchTerm`, films or series) and confirmed by a TMDB, IMDb or TVDB ID, an
  episode by season and number within its series, skipped when the server names a different TMDB
  episode (another episode order). Each film or episode is one keyed job, due a few seconds later,
  that works from state: when it runs it compares what the app says now (any viewing left, and the
  latest date) with what the server says now, and writes only the difference. So a retry, a
  restart or a quick undo never writes twice or writes something stale; an item already played
  there is left alone (its count and date stay the server's), and an unmark is skipped when the
  server has a viewing the poll has not seen yet. No echo and no double count: before marking
  played, the state the server will report is remembered as known (Jellyfin and Emby take our
  date; Plex dates the mark itself, so it is remembered a little ahead), so even a lost answer
  does not make the poll see a new viewing. A remembered item ID that the server no longer has
  (a rescan) is looked up again once.

## Consequences

- With the default setup, updates arrive up to 5 minutes late. That is fine for a tracker.
- **Built (2026-10-25):** connect (admin, self-hosted), link people to server users, the history
  import from `UserData`, the delta poll, matching by TMDB, IMDb or TVDB ID and the unmatched queue,
  for Jellyfin and Emby. The history import pages in a stable order (`SortName,Id`); the poll asks newest first (`DatePlayed`). Viewing IDs carry the server, the person and the item, and what cannot be matched waits with its exact viewings, so trying again never counts twice. Tested against fake
  servers built from the stable OpenAPI document published at api.jellyfin.org (document version
  12.3.0); not yet against a real server. What was still to do then is built (below).
- **Built (2026-11-14):** people link themselves to a Jellyfin or Emby server by signing in once,
  as described above, in Settings under Bring your history, next to the Plex sign-in; they can
  unlink themselves there too. Tested against fake servers only. The price of the limit per
  username: two typos by its owner, or two guesses by someone else, make that user wait a quarter
  of an hour to link here (the admin can still link them). Failed tries elsewhere (the server's
  own sign-in page, its apps) still count toward the server's own lockout, which we cannot see.
- **Built (2026-11-14):** write back as described above, for Jellyfin, Emby and Plex
  ([ADR 0008](0008-plex-integration.md)).
- **Built (2026-11-14):** the history import reads the Playback Reporting log when the plugin is
  there, as described above: every viewing with its own date, combined with the play count slot
  by slot. Tested against a fake plugin built from the plugin's source, and since 2026-12-05
  against the real plugin (v16, v17, v19) on Jellyfin 10.10, 10.11 and 12.4 in CI: the cells are
  text, `DateCreated` is local time without an offset (seven decimals), `PlayDuration` is whole
  seconds from start to stop, and `LastPlayedDate` is saved at the stop of playback, so the clock
  can be derived from it. The plugin keeps its log in SQLite without WAL, so a query while it saves
  a session can fail with "database is locked" (a 500); the import asks again twice before it falls
  back to the play counts. Emby is not asked: its Playback Reporting is a separate plugin whose API
  was not checked. Reading the log for a history that is already imported means unlinking
  and linking again, which imports it again with the same slot IDs: it adds no doubles only if
  nothing was played since (as for the `UserData` import before).
- **Built (2026-11-14):** the webhook as described above, turned on per server in Manage, with the
  address to copy, the steps for Jellyfin, Emby and Plex, and a new address on request.
- **Built (2026-11-13):** an admin can choose the film or series for a queued item by hand; the
  choice is kept per server and source reference, so it holds for everyone there and for later
  polls, and wins over the matcher. Up Next shows Now playing (`/Sessions`) and the resume points
  (`IsResumable` items) of the servers a person is linked to, matched the same way, asked for when
  Up Next opens and kept a minute.
- **Real servers (2026-12-04):** connect, link, the history import, the unmatched queue, resume
  points and Now playing, the poll, write back and a person's own sign-in now also run against
  real Jellyfin 10.10, 10.11 and 12.4 and Emby 4.10 containers in CI ([engineering §5](../engineering.md#5-testing)).
  That run found what the fakes had missed: Emby refuses a chunked request body (so `outgoing`
  sends `content-length`), Emby lists give the play count and date only when `fields` asks for
  `UserDataPlayCount,UserDataLastPlayedDate`, and Jellyfin 10.11 can list no children under a
  series, so write back falls back to a recursive episode query checked against the series.
- **What real servers showed (2026-12-06):** a real Jellyfin history (about 2,250 items, two users)
  checked against Jellyfin's own database. Multi-episode files (`IndexNumberEnd`) give a viewing
  per episode. Items that are the same TMDB episode or film are merged before viewings are made
  (later play, highest count). Playback Reporting times are read by an inferred IANA zone when
  the offset changes across the history (the log's local time follows the server's summer time,
  so one fixed offset is an hour off for half the year). Jellyfin raises the play count on every
  stop and restart, so where the log covers an item its sessions are the viewings and the count
  adds none. Played with a count of 0 is one play. An episode TMDB lacks at that number is
  matched as a split double episode, a special (season 0) or a revival under another TMDB show;
  see [engineering §5](../engineering.md#5-testing).
- Still to confirm on a real server:
  - how to read Playback Reporting data from outside (**read from the plugin's source
    2026-11-14, `Api/PlaybackReportingActivityController.cs`, `Data/ActivityRepository.cs`,
    `EventMonitorEntryPoint.cs` and `Plugin.cs` at v19, which targets Jellyfin 12; confirmed
    against the real plugin on Jellyfin 10.10, 10.11 and 12.4 in CI, 2026-12-05**);
  - that the poll on user data saved since the cursor stays cheap on large libraries, on a real
    server;
  - whether Jellyfin's WebSocket (`UserDataChanged`) can give instant updates without any plugin.
    If so, that becomes the default.
- Emby uses the same adapter, with a dialect flag where the APIs differ.

## Addendum 2026-12-06: bulk marks and names

- **Bulk marks are undated.** "Mark played" on a whole library gives every item a `LastPlayedDate`
  seconds apart (one real library: 546 items on one day). Per user and server, among the played
  items (Tautulli's history aside), any run of three or more whose consecutive
  dates are under 120 seconds apart is a bulk mark: its viewings keep their place but have no date
  (precision `unknown`). Runs of one or two stay dated, and dates from the log always win. The poll
  applies the same rule to what it sees new. Import again turns older bulk-dated viewings undated.
  A run counts items the log covers too: a season marked played after it was watched raises each
  play count by one and moves the date past the logged sessions. That raise and that date are the
  mark, not another viewing; the log's sessions are the viewings.
- **Episode names settle numbering.** When the server gives an episode name (Jellyfin and Emby) and
  TMDB has the season, a name settles the number when TMDB has no episode at the number, or the one
  there has another name, and exactly one other episode of the season has this name (lower case, no
  accents or punctuation, a trailing "(1)", "Part 1", "Pt. 2", "Deel 2" removed). Two server parts of
  one TMDB episode become one viewing per play day. A revival found by name falls back from the air
  day to the name, on exactly one hit. A number match whose names agree, and missing or generic
  names ("Episode 3", "s22e01"), never move.

## Addendum 2026-12-06: Jellystat as a second session log

Jellystat (a Jellyfin statistics server) records every session from the day it is installed, often
long before Playback Reporting. It is read like Tautulli on Plex (ADR 0008).

- **Setup.** On a Jellyfin server in Manage, an optional Jellystat section: address and API key (made
  in Jellystat, Settings, API Keys), tested with `GET /api/CheckForUpdates` and kept only when it
  answers; sealed like Tautulli's (`jellystat_sealed`), local addresses allowed under the outgoing
  policy, with the last error shown on the section. Not for Emby or Plex.
- **Reading.** `POST /api/getUserHistory?size=500&page=n&sort=ActivityDateInserted&desc=false` with the
  Jellyfin user ID in the body, header `x-api-token`, until the last page. `ActivityDateInserted` is
  the session's end as a real instant (offset included): the start is that minus `PlaybackDuration`,
  and no zone is guessed.
- **Joining.** Sessions join Playback Reporting's as the person's session log and follow its rules
  (threshold, merging close sessions of an item, the log's sessions are the viewings). A session in
  both logs (same item, ends within ten minutes) is kept once, the plugin's. Coverage starts at the
  first session Jellystat has for that person; items without a session keep the play-count rules.
  Dates from a log always win over the bulk-mark rule.
- **Failure.** An unreachable Jellystat or a refused key never blocks the import: the run goes on
  without it and is marked incomplete (Import again removes nothing), and the error shows in Manage.
- **Re-import.** After saving, "Import history from Jellystat again" reads everyone linked again as
  Import again does. A viewing keeps its ID whether or not a log dates it, so one stored without a
  date or with only the server's day gets the session's moment written onto it (a watch event's date
  may be filled in, never moved off an exact one). Nothing about a person's sessions is shown to the
  admin (ADR 0009).

## Addendum 2026-12-22: when the last played date is set, and the plugin

- **The date is the start of playback up to 10.11, and moves along in 12.** Read in `SessionManager.cs` of
  10.10.7, 10.11.11 and 12.4, and seen on 10.11.11 and 12.4. "Saved when playback stops" above is
  therefore true for 12 only; the tests played files too short to show it. Two things rested on it. The
  poll looked back one hour, so on 10.10 and 10.11 a film longer than that never arrived; it now looks
  back a day (Plex keeps the hour, its date is the end). And the clock derived for the Playback Reporting log was
  off by the length of what was played; `serverClock` now reads each date as a start or an end,
  whichever most items agree on.
- **A paired plugin is the one exception to "what is posted is never read"**
  ([ADR 0024](0024-jellyfin-plugin-pairing-and-events.md), proposed). For the webhook it stays true.
