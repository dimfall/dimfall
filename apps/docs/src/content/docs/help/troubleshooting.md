---

title: Troubleshooting
description: What to check when Dimfall does not start, cannot reach something, or does not show what you expect.
sidebar:
order: 2
---

Start with the log: `docker compose logs -f app` (Docker) or `journalctl -u dimfall -f` (Proxmox,
in the container). Set `LOG_LEVEL=debug` for more detail. Logs never contain passwords or keys, but
they can contain titles and usernames: leave out what you would rather keep private when you share
them in an issue.

## The server does not start

| The log says                                                    | Do this                                                                                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid configuration:` and a variable                         | Fix that variable; the line says what is wrong with it ([Configuration](/reference/configuration/))                                                                  |
| `secret.key is missing, but this installation already has data` | The data folder lost its key. Copy `secret.key` from a folder in `backups/` back ([Restoring](/backup/restore/#only-the-secret-key-is-missing))                      |
| `is not a valid 32-byte key`                                    | `secret.key` was changed or truncated. Restore it from a backup                                                                                                      |
| An error during migrations                                      | Restore the newest `…-pre-update` backup and run the version before ([Rolling back an update](/backup/restore/#rolling-back-an-update)), then report it with the log |
| `EADDRINUSE`                                                    | Something else uses port 8080: stop it, or set another `PORT` (and change the published port)                                                                        |
| `EACCES` on the data folder                                     | The app user cannot write there. Docker: the volume must belong to uid 1000. Proxmox: `chown -R dimfall:dimfall /var/lib/dimfall`                                    |

## I cannot find the setup code

It is printed at every start until the wizard is finished, and only the newest one is valid:
`docker compose logs | grep "Setup code"` or `journalctl -u dimfall | grep "Setup code" | tail -1`.
Restarting prints a fresh one. After too many wrong codes, wait a few minutes.

## "Not secure" banner, no install, no push

The app is open over plain HTTP. Put [HTTPS](/reverse-proxy/overview/) in front of it and open it
on the `https://` address.

## Everyone is blocked after a few wrong passwords

Everybody looks like the same visitor, which happens when the reverse proxy is not a
[trusted proxy](/reverse-proxy/overview/#the-two-settings). Add its address in
**Settings → Manage → Server** or with `TRUSTED_PROXIES`.

## Links in e-mails or invitations point to the wrong address

Set the public address in **Settings → Manage → Server** (or `PUBLIC_URL`) to the address people
use, with `https://`.

## Passkeys do not work

Passkeys need HTTPS and are tied to the public address's domain. When you change the domain, people
sign in with their password and add their passkey again.

## Search and Discover say they need a TMDB key

Search, Discover and the welcome step say so as soon as the server has no working TMDB key (an admin
gets a link straight to the key in Manage). Check **Settings → Manage → Titles (TMDB)**: it says where the
key comes from and whether TMDB accepted it. When it says the stored key cannot be read, the secret
key changed: enter the TMDB key again.

## A media server or integration does not connect

- Use the address the **Dimfall server** can reach, not the one your browser uses. In Docker,
  `localhost` is the container itself: use the machine's LAN address, or the service name when both
  are in the same Compose file.
- An address of the machine itself (`127.0.0.1`, `localhost`) is refused unless you set
  [`ALLOW_LOOPBACK_URLS=true`](/reference/configuration/).
- Check the API key, and for Tautulli that it watches the same Plex server.
- **Settings → Manage → Media servers** shows the last error of each server.

## Viewings from my media server do not show up

- Is the person **linked**? Manage → Media servers shows "Not linked" otherwise.
- New viewings arrive within five minutes, or seconds with a [webhook](/integrations/webhooks/).
- Look in the **unmatched queue** in Manage → Media servers: titles TMDB did not recognise wait there
  until an admin chooses the right one.
- Only viewings watched to the end count; a half-watched episode shows under **Pick up where you
  left off**.

## An import leaves titles out

The result lists what was not added and why. Titles TMDB does not know by that name: try the
[CSV import](/importing/csv/) with IMDb or TMDB IDs for those rows. Episodes TMDB numbers
differently from the source: mark them by hand on the title page.

## Backups, refreshes or notifications stop happening

They are background jobs. **Settings → Manage → System** shows whether the jobs run and lists each
failing job with its error and **Retry now**.

- "Paused": the server was started with [`WORKER=off`](/reference/configuration/). Remove it and
  restart.
- "Behind": jobs are late, usually because one takes long (a large import). They catch up by
  themselves.
- A failing job's error says what to fix, such as a full disk or a media server that is offline.

## Push notifications do not arrive

- Push was turned on in **Settings → Notifications** on that device, over HTTPS.
- On iPhone and iPad, the app must be added to the home screen and opened from there.
- **Send a test** under **Your devices**. "No device got the test": turn push off and on again on
  that device.
- The browser's site settings may block notifications for the address.

## Still stuck

Ask in [Discussions](https://github.com/dimfall/dimfall/discussions) or open an
[issue](https://github.com/dimfall/dimfall/issues) with the version (Manage → System shows it), how you
installed it, and the log lines around the problem.
