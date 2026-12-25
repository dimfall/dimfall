# 24. The Jellyfin plugin: pairing with a code, a key per server, sessions as evidence

- Status: accepted (2026-12-22)
- Date: 2026-12-22

## Context

A plugin for Jellyfin will let the two do more together. Its first step replaces copying an API key
by one pairing code, and brings a viewing in within seconds instead of at the next five-minute poll.

[ADR 0007](0007-jellyfin-integration.md) never trusts what a webhook sends: a call only wakes the
poll. A plugin is worth having only if what it reports is read, so three things need deciding: how
the two come to trust each other, what a stolen key could do, and how one viewing that both the
plugin and the poll see is counted once.

What was seen on real Jellyfin 10.11.11 and 12.4 servers (2026-12-22):

- The stop of a playback names the people, the item and the position. The play count goes up at the
  start, so it proves nothing.
- The last played date stays the start of playback in 10.11 and moves along to the end in 12. The
  plugin and the poll can therefore date one viewing hours apart.
- When an app vanishes halfway, Jellyfin moves the position on by itself. 10.11 then closes the
  session as finished, and marks the item played.
- A mark by hand can be told from playing (`TogglePlayed`). Marking a series gives one event per
  episode.
- A mark by hand without a date keeps the last played date the item had (`BaseItem.MarkPlayed`,
  read in both versions).

## Decision

### Roles

- **The plugin calls Dimfall, never the other way round.** Dimfall opens nothing in Jellyfin, and the
  plugin needs no address of its own.
- **The poll, the webhook and linking by hand stay as they are.** Without the plugin nothing changes;
  with it, the poll is the safety net.
- **The plugin reports, Dimfall decides** what counts as a viewing.
- Self-hosted only, like the rest of the media module.

### Pairing

1. In Manage, Media servers, the admin asks for a code: 12 characters as the setup code has them (60
   bits), valid for ten minutes, for one use. Only its hash is stored. A new code replaces the old one.
2. In the plugin's settings, the Jellyfin admin enters Dimfall's address and the code.
3. The plugin makes an API key in Jellyfin (`IAuthenticationManager.CreateApiKey`) and sends it with
   the code, the server's ID, name and version, and the address Dimfall can reach Jellyfin on. That
   address is filled in for the admin, who can change it.
4. Dimfall asks that address for its server ID with that API key (`/System/Info`, which refuses a wrong
   key; the public variant does not), under the policy for outgoing requests. The same ID as the plugin gave: the server is connected. No answer or another ID: nothing
   is stored, the code stays valid, and the plugin shows the reason.
5. Dimfall answers with **the plugin's key**: 256 random bits, for this server only. Dimfall keeps its
   hash, the plugin keeps the key in a file of its own, outside the settings Jellyfin shows to admins.

A server that is already connected keeps its links, its history and its API key when that key still
works; the plugin then deletes the one it just made. Dimfall keeps a server's ID
from connecting or the first poll, and asks the servers that have none yet for theirs.

Anyone can read a server's ID, so it proves nothing by itself. When a known server is paired from
**another address**, the address Dimfall knows has to accept the new API key too; otherwise the answer
is `server_moved`. The stored API key only ever goes to the address it was stored for. When a server
really moved and its old address is gone, the admin asks for the code at that server in Dimfall: that
code allows the new address, and the old API key is replaced. Pairing
again replaces the plugin's key, and the old one stops at once. Wrong codes count per address and in
total, as for the setup code.

**Withdrawing** works from both sides. In Dimfall, "Disconnect the plugin" deletes the hash: the server
stays connected and the poll goes on. In the plugin, "Disconnect" tells Dimfall, then forgets the key.

### The three calls

Under `/api/v1/plugins/jellyfin/`, with the conventions of [ADR 0014](0014-api-conventions.md)
(additive changes only, problem details, in the OpenAPI spec):

| Call | When | Sends | Gets |
| --- | --- | --- | --- |
| `POST pair` | Once | See above | The key |
| `POST status` | Every five minutes, and when playback starts | Versions, how many events wait, its clock, the sessions playing now | The Jellyfin user IDs that are linked, and the oldest plugin version Dimfall still works with |
| `POST events` | When something ends or is marked; at most 100 at a time | Events | Per event: `accepted` or `refused` with a code |

`DELETE pair` is the plugin's "Disconnect". The key is a bearer token that opens only these calls; it is
no API token, and API tokens do not open them.

The plugin sends events only about people who are linked. What others on the server watch never
leaves Jellyfin. Dimfall drops, without storing, whatever still arrives about someone else.

### Events

Every event has its own ID (UUIDv7, made once by the plugin), the Jellyfin user, the item and a time.
There are two kinds:

- **`session`:** one person played one film or episode, sent when it ended. It has the start, the
  end, the last position **the player itself reported**, the time really played (between real reports,
  without pauses), the runtime, and the server's own "played" percentage (`MaxResumePct`). Several
  people in one session give one event each. Only films and episodes are sent, and a session is at
  most 24 hours long.
- **`marked`** and **`unmarked`:** someone set it by hand.

The plugin queues an event and writes it to disk in the background within a fraction of a second,
so that a slow disk never holds up Jellyfin, and removes it when Dimfall has answered. A crash in
that moment can lose an event; the poll then finds the viewing. It
tries again with growing pauses, up to five minutes apart. It keeps at most 30 days or 10,000 events;
what is dropped is left to the poll. On `401` it stops and shows that it is no longer connected.

Dimfall stores an accepted event before it answers, and handles it in a job right after. An event ID
that is known is accepted again and does nothing. While a person's first import runs, their events
wait. Dimfall reads the item from Jellyfin itself, with its own API key, and matches it as the poll
does; the names and IDs in the event are used only when the item is gone by then.

### What counts

A `session` is a viewing when the last real position is past the server's own played percentage: the
rule Jellyfin and the poll have, without the guessed positions. Without a runtime it takes 20 minutes
played. Its date is the start of that session. There is no second rule on time played: with one, someone
who stops at 85 % and finishes the next day would have two viewings.

A session that does not count is remembered too, as not finished.

A mark is not recorded from the event: `marked` wakes the poll, as the webhook does. The poll already
knows how to treat marks, bulk marks included.

### Counting once

The sessions are kept: per person, item, start, end, and whether it counted. Two moments are never
compared for being equal; the question is whether a date lies **inside a session** (from its start
to its end, with two minutes of slack on both sides).

1. **The poll finds something new on an item.** Is Jellyfin's last played date inside a session the
   plugin reported for that person and item, the session has decided: the poll remembers the new
   state and records nothing, whether or not the session counted. This also covers the vanished app.
2. **A session arrives after the poll recorded it** (Dimfall was down, say). Is there a viewing of
   that item from this server with a date inside the session, that is the viewing: nothing is added
   and its date stays. A deleted one counts too, so what someone removed stays out.
3. **Someone is still watching.** Jellyfin can call an item played before the end. The poll leaves an
   item alone while the plugin lists it as playing and Jellyfin's own list of sessions agrees, for
   24 hours at most. When no status came for fifteen minutes, it stops waiting.
4. **A mark by hand after an unfinished session** can carry the date of that session. So a `marked`
   event for an item whose last session did not count lifts rule 1 for that session, and forgets
   what the poll remembered of the item. Dimfall's own write back comes back as such an event too:
   Dimfall notes what it wrote and when, and ignores the echo.
5. **Within six hours** two records of one item are one viewing in any case
   ([ADR 0004](0004-event-based-watch-history.md)). That covers a poll that ran at the same moment, and
   a film closed and opened again during the credits.

"Import my history again" reads the kept sessions as one more session log, but does not judge them
again: a session keeps its verdict and its viewing its ID, so a deleted one stays deleted. A session
that did not count also keeps the import from making a viewing out of Jellyfin's play count for that
moment. A session that Playback Reporting or Jellystat has too is recognised by overlapping in time,
not by its end, which differs after a pause.

The viewing's ID is made of the server, the person and the event's ID. Its source stays `jellyfin`.

### Unmarking

Unmarking in Jellyfin does not remove history in Dimfall today. People unmark a series to watch it
again, and their diary should survive that. With the plugin one case is added, the slip: a viewing
that came from a mark by hand in Jellyfin goes when the item is unmarked within 24 hours, after
Dimfall has asked Jellyfin whether it is really unplayed. For that, the poll notes on a viewing that a
`marked` event led to it. Whatever was really played, is older, was imported or was entered in Dimfall
stays.

### What a stolen key can do

- Add false viewings for people linked on that one server, dated in the last 30 days, or up to a
  day ahead by lying about its clock (a clock that is off is corrected, by at most a day). They show as viewings from Jellyfin and can be removed.
- Hide viewings that were real: a false session that did not count makes the poll skip dates inside it.
- Learn which Jellyfin user IDs are linked. No names, no history, no settings.
- Wake the poll, make it look at an item again, or disconnect the plugin.
- Not remove a viewing without Jellyfin confirming that the item is unplayed, and not reach any other
  call, person or server.

Limits: 100 events and 256 kB per call, 120 calls a minute and 20,000 events a day per server; handled
marks are deleted after a month. Every field is checked with a zod
schema; text from an event is shown as text only. Both keys travel in the calls, so the plugin warns
when Dimfall's address is plain `http` outside the local network; it does not block
([ADR 0012](0012-https-through-the-users-proxy.md)).

### Status

Both sides show the same line: connected, when the last event came, how many wait, and what is wrong.
Clocks more than five minutes apart are reported there; dates are not corrected.

## Reasoning

- **A code instead of a key to copy:** it is short, works once and is worthless after ten minutes. The
  long keys go from machine to machine.
- **A key of its own instead of an admin's API token:** a token would reach far more than this, and
  would hang on one person's account.
- **One event at the end instead of start, progress and stop:** the plugin sees every report and can
  tell real ones from guesses. Dimfall would have to receive all of them to know the same.
- **Intervals instead of equal dates:** both versions put the date somewhere inside the session, so one
  rule fits both, and a third way of dating would too.
- **Remembering sessions that did not count:** without them, the poll would record the vanished app's
  false "finished" a few minutes later.
- **Marks through the poll:** the rules for bulk marks and write back exist and are tested there. A
  second copy for events would drift. A mark is there in seconds either way.
- **Rejected: a late session that did not count removes what the poll recorded.** It would undo a false
  "finished" from while Dimfall was down, but let a stolen key delete history. That rare viewing is
  removed by hand.
- **Rejected: signing each call instead of sending the key.** It protects the key on plain HTTP, but
  pairing sends keys over the same line, so HTTPS stays the answer.
- **Rejected: Dimfall calling the plugin.** It would need an address and a second key. What Dimfall
  has for Jellyfin later (playlists) can be fetched by the plugin after a status call.

## Consequences

- **The poll looks back a day** (since 2026-12-22, [ADR 0007](0007-jellyfin-integration.md)). Up to 10.11
  Jellyfin sets the last played date when playback starts, so with an hour it missed long films. A
  safety net with that hole is none.
- Two new tables in `app.db`, for the pairing and for the sessions, both removed with the server; a
  person's sessions go when they unlink or delete their account.
- After a vanished app, Jellyfin 10.11 shows an item as played and Dimfall does not. That is right,
  but it can surprise; the documentation says so.
- An admin needs the plugin and Dimfall to reach each other: the plugin for events, Dimfall for the poll.
- Emby and Plex are not touched.
- To test before release: a real Jellyfin 10.11 and 12 next to a real Dimfall in CI, with the vanished
  app, an overnight pause, a restart of either side with events waiting, a season marked by hand,
  and "Import my history again" afterwards.
- Not checked yet: that an API key made by the plugin works right away on both versions.
