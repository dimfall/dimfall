# 8. Plex: per-user PIN auth, delta poll by default, webhook optional

- Status: accepted (tested in part, 2026-10-25)
- Date: 2026-10-07 (revised 2026-10-25: how a server is connected and how a person's token is
  found; revised 2026-11-14: the webhook only wakes the poll; how write back works; revised
  2026-11-21: managed Home users and other accounts through the server's own play history;
  revised 2026-11-21: the history import from Tautulli and how it merges with what is there)

## Context

Plex webhooks require Plex Pass. Plex's own play history is incomplete. Watch state is per Plex
user, and managed Home users have no password of their own.

## Decision

- **Connect:** the admin of the self-hosted instance connects the server with its address and the
  owner's `X-Plex-Token`; the server's `/identity` gives its name and machine identifier, and since
  it answers without a token, the library sections are asked for too, to check the token. Not
  offered on a public instance.
- **People:** each app user links their own Plex account with Plex's PIN flow ("link a device" on
  app.plex.tv), which gives their plex.tv token. The sign-in is the person's own: this instance
  introduces itself to plex.tv with an identity per person and server (plex.tv lets only that
  identity read the PIN), and the server only finishes a sign-in for the person who started it,
  once; `plex.tv/api/v2/resources` then gives that
  account's own access token to this server (by machine identifier), which is what is stored,
  sealed. An account the server is not shared with cannot link. The admin can also link a person
  to the server's owner without a PIN.
- **Accounts on the server (managed Home users):** the admin can link a person to any account on
  the server, listed from `GET /accounts` with the owner's token (the system account 0 and the
  owner, 1 there, left out; the owner is linked as above). Such a link is stored as
  `account:<id>` with no token of its own. Its history import and its poll read the server's own
  play history, `GET /status/sessions/history/all` with the owner's token, narrowed by
  `accountID`, sorted `viewedAt:desc`, paged with `X-Plex-Container-Start`/`-Size`, and for the
  poll filtered by `viewedAt>` (an hour before the cursor, as below). Each history entry is one
  dated viewing, so every viewing keeps its own date. The entries carry no GUIDs: a film's come
  from the library (`/library/metadata/{keys}?includeGuids=1`), an episode goes through its series
  (`grandparentRatingKey`) with season and number; an item gone from the library keeps only its
  name and is searched for or waits in the unmatched queue. Now playing is `/status/sessions`
  narrowed to that account. Write back and On Deck ("Pick up where you left off") need the
  person's own token, so they are not offered for such a link; whoever can sign in to Plex can
  link with the PIN instead, and an account linked one way cannot be linked by the other to
  someone else. This replaces the Home switch through plex.tv that was planned at first.
- **History import (revised 2026-11-21):** Plex's `viewCount`/`lastViewedAt` for the owner and PIN links, and the server's own play history for an
  account linked by its ID (above); then, when the admin set up Tautulli for the server, its
  complete and dated history on top (below).
- **Tautulli (2026-11-21):** optional per Plex server, set up by the admin in Manage with its
  address and API key (sealed like the server's token, never shown or logged again; an address
  with a query or fragment is refused, so a key pasted along is never kept). It is kept only when
  `get_server_info` answers and its `pms_identifier` is this server's machine identifier; "Test"
  asks again. Every call follows the outgoing policy (engineering §7.2). The key goes in
  `X-Api-Key`, which Tautulli reads from v2.18 on; an older one answers that the `apikey` parameter
  is missing and is asked again with it. Checked against Tautulli's API reference and its source
  (`plexpy/api2.py`, `plexpy/datafactory.py`, `plexpy/plextv.py`).
  - **Which account:** Tautulli's `user_id` is the plex.tv account ID (`plextv.py` fills it from
    plex.tv's user lists), which is what the owner's link and a PIN link store. An account linked by
    its ID on the server has the same ID there (the owner, 1 on the server, is linked as the owner).
    `get_users` comes first: an account Tautulli does not know is read from Plex instead.
  - **The rows:** `get_history` with `user_id`, `grouping=1` (one viewing in several sittings is one
    row), `include_activity=0`, `order_column=date`, `order_dir=desc`, paged with `start` and
    `length` (500). A row is a viewing only when `watched_status` is 1, Tautulli's "watched"
    percentage (a Tautulli setting, 85 % by default); 0 to 0.75 are partial plays
    and are left out. A viewing is dated `stopped`, when it ended, not `date` (when its last sitting
    began): that is the moment Plex records as `lastViewedAt` and `viewedAt`, so the same viewing
    seen by Tautulli and by the poll lands within the six-hour fold. The rows carry rating keys, not
    GUIDs, so they are matched as the server's own history is (above).
  - **No duplicates, no lost data**: each play gets its own ID (item and
    moment, in a namespace of its own), and is merged into what the person has (`reconcileDated` in
    `packages/core`): a play whose ID is stored is skipped (deleted or not); a play at exactly the
    moment of a stored viewing is that viewing; a play within six hours of a viewing the person
    deleted stays deleted; a play within six hours of a stored dated viewing is added, and the fold
    ([ADR 0004](0004-event-based-watch-history.md)) makes the two one viewing at the exact time;
    any other play gives its date to one of this link's undated fill-ins (the slots a view-count
    import made, found by their IDs); when only fill-ins the person deleted are left, the play
    stands for one of those and stays out; with none left, it is added. An item that waits in the
    unmatched queue is merged the same way with its queued viewings, so its whole play count waits
    with it. Running it again changes nothing. The slot IDs of a view-count import are not reused for the plays: the newest slot
    carries Plex's `lastViewedAt` in its ID, which is not Tautulli's moment, and the poll's viewings
    have IDs of their own, so matching by ID alone would count viewings twice. Dating a fill-in is
    the only change to a stored viewing, and only while it still has no date.
  - **When:** every link's import reads Plex first and then Tautulli, so what was watched before
    Tautulli was installed (in Plex's count, not in Tautulli) stays, without a date. "Import history
    from Tautulli again" (per server, for everyone linked, once at a time) runs every link's import
    again, for people linked before Tautulli was set up; the poll leaves those imports to it while
    it runs. The five-minute poll and the webhook stay Plex's own.
  - **Not covered:** a fill-in is found by the rating key Tautulli gives; an item Plex gave a new
    key since (removed and added again) keeps its undated viewing next to Tautulli's dated ones.
  - **Failure:** Tautulli unreachable, a refused key or an odd answer during an import: the import
    keeps what it read from Plex, as without Tautulli, and the fault shows on the server's Tautulli status in Manage
    (apart from the server's own status) until Tautulli answers again.
- **Live, default:** a delta poll every 5 minutes on `lastViewedAt` per library section
  (`lastViewedAt>>=`, an hour before the cursor; played items by `viewCount>>=0`, since Plex's `>>=`
  means "greater than"), compared with the view count and last viewed
  moment remembered per item. No Plex Pass needed.
- **Matching:** Plex's GUIDs (`tmdb://`, `imdb://`, `tvdb://`, with `includeGuids=1`) on films and
  on the series of episodes, then season and number; the same pipeline and unmatched queue as
  Jellyfin ([ADR 0007](0007-jellyfin-integration.md)).
- **Live, optional:** Plex's webhooks when the owner has Plex Pass, to the same secret address as
  Jellyfin's ([ADR 0007](0007-jellyfin-integration.md)): the call only wakes the poll, and the
  multipart body is never read.
- **Write back:** opt-in per person, as for Jellyfin ([ADR 0007](0007-jellyfin-integration.md)):
  `PUT /:/scrobble` and `/:/unscrobble` (`identifier=com.plexapp.plugins.library&key=<ratingKey>`,
  from Plex's API document; they set the state without adding to Plex's view history), with the
  person's own token, so it is their account that changes. The item is found with the search hub
  (`/hubs/search`) and confirmed by its GUIDs (`/library/metadata/{key}?includeGuids=1`), an episode
  through `/library/metadata/{key}/allLeaves?includeGuids=1`; the same rules as for Jellyfin apply
  (only the person's own marks, one job per item from state, the state remembered before the mark).

## Consequences

- **Built (2026-10-25):** connect, linking the owner, the PIN sign-in per person (in Settings),
  the history import from view counts, the delta poll, matching by GUID and the unmatched queue.
  Tested against a fake server and a fake plex.tv built from Plex's published API; not yet against
  a real server.
  Built 2026-11-21: Tautulli's history merged into every linked person's import (above), with set
  up, test, removal and "Import history from Tautulli again" in Manage, tested against a fake
  Tautulli built from its API reference and source; not yet against a real one
  (`docs/real-server-check.md`).
  Built 2026-11-21: linking any account on the server (managed Home users too) and reading its
  history from the server's own play history, checked against Plex's API document
  (developer.plex.tv/pms, and the community OpenAPI description it is based on) and tested against
  a fake server; not yet against a real one (`docs/real-server-check.md`). For such an account,
  viewings come only from Plex's history: a mark made by hand in Plex (no play) is not in it.
  The webhook and write back are built (2026-11-14). Built 2026-11-13: choosing the title by hand in the queue (as for Jellyfin, ADR 0007),
  and on Up Next the On Deck items already started (with the person's own token) and Now playing
  from `/status/sessions` (the owner's token, narrowed to the person's account). A person's own token that stops working (sharing stopped) is shown on their link,
  not as a fault of the server.
- A Plex user without Plex Pass gets updates up to 5 minutes late. That is acceptable for a tracker.
- Managed Home users need no Home switch and no Plex Pass: the owner's token reads their history.
  They get no write back and no "Pick up where you left off"; the screens say that write back needs
  a person's own Plex sign-in.
