# 25. Requests without Seerr: Dimfall keeps them, Sonarr and Radarr carry them out

- Status: accepted (2026-12-25)
- Date: 2026-12-25

## Context

Requests are the main subject of the release after "Your own server". Today
they need Seerr: Dimfall sends the request there, and Seerr holds the approval, the limits and the
link to Sonarr and Radarr. Sonarr and Radarr are only read, for the labels on posters and "is it
downloading".

Read in the sources and documentation of Seerr, Sonarr and Radarr, and for the last two also tried on
real servers ([S7](../spikes/S7-sonarr-radarr-requests.md)):

- **Seerr** counts a limit in films and in seasons, over a number of days or for good. Declined
  requests do not count, and whoever manages users has no limit. A series is requested by whole
  seasons, never by episode; seasons already asked for or present are left out.
- **Radarr** adds a film by TMDB ID with `POST /api/v3/movie`: title, quality profile, root folder,
  and `addOptions.searchForMovie` to look for it at once.
- **Sonarr** adds a series by TVDB ID with `POST /api/v3/series`, and refuses one it already has. For
  a series that is there, `PUT /api/v3/series/{id}` with other `monitored` flags on the seasons
  changes their episodes too. The `SeasonSearch` command looks for one season.
- Sonarr can answer that a series was added while none of its episodes are on, and by its own default it
  also takes every later new season.
- Dimfall numbers seasons as TMDB does, Sonarr as TVDB does. For some series, anime above all, these
  differ.

## Decision

### Who does what

- **Seerr connected: nothing changes.** It decides, as now. Dimfall uses its own requests only when
  Seerr is not connected and Sonarr or Radarr is set up for them. There is never a mix, so a title is
  not asked for twice.
- **Dimfall keeps the request, the approval and the limit.** Sonarr and Radarr only hear about an
  approved request.
- Films need Radarr, series need Sonarr. With only one of them, only that kind can be requested.
- Self-hosted only, like the rest of the media module. Without any of this, no button shows.

### What is kept

A new table, next to `server_requests`, which stays for Seerr:

- Who asked, the title, the seasons, when, and the state: `pending`, `approved`, `sent`, `failed`,
  `declined`. "Downloading" and "available" are not kept; they are read from Sonarr and Radarr, as
  the labels are now.
- Who decided and when, and an optional reason for declining, shown to whoever asked.
- For a request taken over from Seerr, its ID there, unique, so taking over twice adds nothing.

One open request per title and season: a second person who asks for the same joins it and hears when
it arrives. That does not count towards their limit.

### Rights and limits

- Per person: may request, approved automatically, and a maximum of films and of seasons per week or
  month. A default for everyone, and an exception per person.
- From the start everyone may request, every request waits for the admin, and there is no maximum.
  Declining may come with a reason, but does not have to.
- The admin's own requests are approved and have no limit.
- The server checks all of it in the transaction that stores the request, so two quick presses do
  not pass the limit together. The screen only repeats what the server says.

### Sending

- Approving stores `approved`; a job sends it. If Sonarr or Radarr is away, the job tries again with
  growing pauses, then sets `failed` with the reason and a Retry for the admin. Nothing is lost by a
  restart.
- **Look first, then add.** Every attempt first asks whether the title is there. After a timeout it
  is not known whether the first attempt arrived, so an attempt must be safe to repeat.
- **Nothing the admin chose is overwritten.** For a title that is there, Dimfall only switches
  monitoring on, for the film or the requested seasons, and starts a search. Quality, folder, tags
  and other seasons stay. Dimfall never deletes and never switches monitoring off.
- **Check the result, not the answer.** A request is `sent` once Sonarr or Radarr shows the film, or the
  episodes of the requested seasons, as monitored. Episodes that are off in a requested season are
  switched on.
- **Only what was asked.** A series Dimfall adds does not take later new seasons by itself; those are a
  new request. For a series that was there, the admin's own setting stays.
- A series without a TVDB ID, or a season Sonarr does not know, is `failed` with that reason. Dimfall
  never guesses another season.

### Settings

- On the page of Sonarr and of Radarr: quality profile and root folder, picked from what the server
  itself lists, and "Search at once" (on). When the server has only one of either, it is picked
  already. Requests stay off until both are chosen.
- A profile or folder that no longer exists makes the next request `failed`, with a line on the
  settings page. Dimfall does not pick another one by itself.
- Members never see addresses, folders, profiles or raw errors.

### Safety

- The calls go through the same outgoing policy and sealed keys as now (engineering §7.2).
- **Until now Dimfall only read from Sonarr and Radarr; this writes.** A key of theirs can do
  everything there, and they have no smaller one. So the client gets a fixed list of allowed calls,
  a test holds that list, and none of them deletes.
- What a member sends is a title and season numbers; the server fills in the rest.

### Taking over from Seerr

The admin starts it from the Seerr page. It shows first what it found: how many requests, and how many
people it recognises, by the same match as today (confirmed e-mail address or linked media server
account). Requests of people it does not recognise are listed and left out. Requests still waiting come
over as `pending`, the others as history; nothing is sent to Sonarr or Radarr, which know those
already. Seerr is only read, and is disconnected by the admin, not by this step.

## Reasoning

- **Keeping both ways apart** costs a switch in one place and avoids the worst case: Seerr and
  Dimfall both approving the same title with other settings.
- **Seasons, not episodes,** is what Seerr does and what people know from it. Single episodes would
  need a mapping per episode between TMDB and TVDB.
- **A job rather than a direct call** because an admin approves on a phone, when the server at home
  may just be restarting.
- **Not included**: separate 4K requests, rules per genre or language, a blocklist, an
  issue tracker, more than one Sonarr or Radarr. Whoever needs those keeps Seerr, which stays fully
  supported.

## Consequences

- An additive migration, a client that writes, a job, and settings per person. The screens keep their
  shape: the Requests tab, the button and the approvals exist already.
- Two new notifications: a new request, for the admin, and approved or declined, for whoever asked.
  "It is on your server" exists already.
- The backup holds the requests. Deleting an account deletes that person's requests, and leaves
  Sonarr and Radarr alone.
- "Report a problem" stays with Seerr for now. Without it the button does not show.

### Order of building

1. ~~Spike against a real Sonarr and Radarr.~~ Done: [S7](../spikes/S7-sonarr-radarr-requests.md).
2. Rules (`packages/core`), table and client, with real containers in CI. Still to try there: a series
   whose seasons differ between TMDB and TVDB.
3. Requesting, approving and limits; then the settings.
4. Taking over from Seerr.

Designs for phone and for tablet and desktop come before step 3.
