# Checking the media server integrations on a real server

Everything in phase 5 is tested against fake servers built from the published APIs, and Jellyfin and Emby also against real containers in CI (below);
Plex, Seerr, Tautulli and the Webhook plugin only against fakes. This is the list to walk through once on a real Jellyfin (or
Emby, or Plex) server, in about a quarter of an hour, then Seerr and Tautulli in their own
sections. Write down what differs; each item names what it confirms.

Since 2026-12-04 the CI job `media-servers` runs steps 1 to 3, 5, 6, 8, 9 and 11 (and the queue part of step 4) against real Jellyfin
(10.10, 10.11, 12.4) and Emby (4.10) containers on a generated library
([engineering §5](engineering.md#5-testing)). Since 2026-12-05 it also reads the real Playback Reporting log on
Jellyfin, but only for a short play; a whole film's viewing dated from the log is still for a real
server. What it cannot do stays for a real server: a full play in the Playback Reporting part of
step 3, the Webhook plugin (step 7), an import sent to the server
(step 10), choosing a title by hand (step 4), a library scanned with internet, and Plex, Seerr and Tautulli.

**Before you start:** a self-hosted instance with its public address set (Settings → Address and proxies), a
Jellyfin server you are admin of, and a test user there with a little history (a film watched to
the end, an episode watched halfway). Use a throwaway Jellyfin user, not your main one, for the
write back steps.

| # | Do | Expect | Confirms |
| --- | --- | --- | --- |
| 1 | Settings → Media servers: connect the server with an API key | Name and version shown, "Working" | Connect, outgoing policy |
| 2 | Link yourself to the test user (or, as another account, Settings → My media servers → sign in with the Jellyfin user's own name and password) | History comes in; the server's Dashboard → Devices shows no leftover Dimfall session | Own sign-in, the session is logged out ([ADR 0007](adr/0007-jellyfin-integration.md)) |
| 3 | Look at Diary and Statistics | Films and episodes with sensible dates; with the Playback Reporting plugin, each viewing with its own date and time in your time zone | History import, Playback Reporting clock |
| 4 | Library → the unmatched queue (Settings), if anything waits there: "Choose" a title | The item leaves the queue; its viewings appear | Pick match |
| 5 | Up Next | "Pick up where you left off" shows the half-watched episode with a progress bar; start playing something and reload after a minute: "Now playing" shows it | Resume points, sessions |
| 6 | Watch something new to the end in Jellyfin; wait up to five minutes | One new viewing at the time you stopped | Delta poll |
| 7 | Settings → the server → Webhook on; add the address in Jellyfin's Webhook plugin (Generic destination, Playback Stop); watch something | The viewing arrives within about ten seconds | Webhook |
| 8 | Settings → turn on "Also mark on …"; mark an unwatched episode in the app | Within a few seconds it is played in Jellyfin, with the date you gave (on Emby, whether it keeps that date is not checked yet); no second viewing appears in the app after the next poll | Write back, no echo |
| 9 | Undo that mark | Unplayed again in Jellyfin | Write back, undo |
| 10 | Import a small export (a CSV with two or three titles not watched in Jellyfin) with "Also mark as played on …" ticked | They become played in Jellyfin; anything already played there keeps its own date and count | Import to the server |
| 11 | Server log of Dimfall during all this | No passwords, tokens or API keys; no repeated errors | Logging rules |

For Plex, steps 1, 3 to 9 apply (link with the PIN sign-in in step 2; the webhook needs Plex Pass;
Plex dates a mark itself, so step 8 shows today's date there); with Tautulli, see steps 19 to 22.
For Emby, all steps apply except the Playback Reporting part of step 3.

For a managed Plex Home user (a Home member without a password of their own), one more step:

| # | Do | Expect | Confirms |
| --- | --- | --- | --- |
| 12 | Watch a film and part of an episode as the Home user. In Settings → Media servers, pick that user's name for a person here; then watch another episode as them and wait up to five minutes; start playing something as them and open Up Next as that person | The user is in the list (the owner once, not twice; no empty name). Their viewings come in, each with its own date, and nobody else's; the new episode arrives with the poll; "Now playing" shows only what they play; there is no "Pick up where you left off" row and no write back switch, with the note that write back needs their own Plex sign-in | `/accounts`, the server's history by `accountID`, sessions by account ([ADR 0008](adr/0008-plex-integration.md)) |

## Seerr

Seerr is tested against a fake built from its API description (`seerr-api.yml` in the seerr
repository) and its route handlers. On a real Seerr, with Settings → Seerr, Sonarr and Radarr
connected with Seerr's API key, a Seerr user whose e-mail address matches a confirmed address here
(with the Request and Report issues permissions, without Auto-approve), and a series that is partly
on the server:

| # | Do | Expect | Confirms |
| --- | --- | --- | --- |
| 13 | As that person, open the series → Request seasons | The sheet lists its seasons without Specials; those on the server or already asked for are greyed with the reason | `GET /api/v1/tv/{id}`: `seasons`, `mediaInfo.seasons`, `mediaInfo.requests` |
| 14 | Pick one missing season and send | In Seerr, one request by that user for exactly that season, waiting for approval | `POST /api/v1/request` with `seasons: [n]` and `userId` |
| 15 | Settings → Requests | That request and any made in Seerr itself, each with its state; nobody else's | `GET /api/v1/request?requestedBy=…&filter=all` |
| 16 | As the admin, Settings → Seerr: approve it (and decline another) | It leaves the list; Seerr shows it approved (declined), and Sonarr gets the season | `POST /api/v1/request/{id}/approve` and `/decline` |
| 17 | As the person, on a title that is on the server: Report a problem (sound, a message; for a series a season and episode) | In Seerr → Issues, an open issue created by that person (not the admin), with the message, the season and the episode | `POST /api/v1/issue` with `X-API-User` |
| 18 | Take the Report issues permission away in Seerr and report again | "Your Seerr account may not report problems" | Seerr checks the person's own rights |

## Tautulli

Tautulli is tested against a fake built from its API reference and its source
(`apps/server/test/fixtures/tautulli.ts`). On a real Plex server with Tautulli watching it (its API
turned on under Settings → Web Interface), and a person whose history there includes a film watched
to the end and an episode stopped halfway:

| # | Do | Expect | Confirms |
| --- | --- | --- | --- |
| 19 | Settings → Media servers → the Plex server → Tautulli: its address and API key, Connect; then Test | "Connected"; the test says Tautulli answers. A wrong key, or a Tautulli that watches another Plex server, is refused with the reason | `get_server_info` and its `pms_identifier`, the `X-Api-Key` header (or `apikey` before v2.18) |
| 20 | Link a person (the owner, someone with the PIN sign-in, and a managed Home user) | Their whole Tautulli history comes in, each viewing dated when it ended in Tautulli; the half-watched episode is not there; nobody else's plays. Note the Tautulli version, and whether each `user_id` was found (the server log says when it was not) | `get_history` by `user_id` (the plex.tv account ID, for all three kinds of link), `watched_status`, `stopped` |
| 21 | For someone linked before Tautulli was set up: Import history from Tautulli again | Their link shows "Bringing the history in…", then done; in their Diary the viewings that had no date now have Tautulli's; Statistics count no viewing twice; doing it again changes nothing | Merging with a view-count import ([ADR 0008](adr/0008-plex-integration.md)) |
| 22 | Stop Tautulli and link someone new; then start it again and Test | The history comes from Plex (its play counts, or the server's own history for a managed user); the Tautulli status shows why; the test clears it | Fallback |

When something differs, please open an issue with the server version, what you did and what you
saw. The fake server it differs from is then fixed: for Seerr the one in
`apps/server/test/arr.test.ts`.
