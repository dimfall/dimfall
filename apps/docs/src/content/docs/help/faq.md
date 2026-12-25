---
title: FAQ
description: Short answers to the questions people ask most about running and using Dimfall.
sidebar:
  order: 1
---

## Is it free?

Yes. No ads, no paywall, nothing locked. Donations pay for hosting, domains and time, and never
unlock anything. The code is under the
[AGPL-3.0-or-later](https://github.com/dimfall/dimfall/blob/main/LICENSE); the
[Dimfall theme for Jellyfin](/integrations/jellyfin-theme/) is MIT.

## Private server or public instance?

The same app either way. A private server is the default: it adds media server tracking (Jellyfin,
Emby, Plex) and Seerr, which live on your network, and keeps everything at home. With
`MODE=public` the server opens to anyone with an e-mail address, and leaves those integrations
out. You can move between servers with your [export](/importing/dimfall/).

## Do I need a TMDB key?

Yes, on your own server: titles, posters and air dates come from TMDB, and the key is free. See
[The TMDB key](/first-steps/setup-wizard/#the-tmdb-key). On a public instance the operator's key
is used.

## Can I use it without HTTPS?

On your home network, yes: tracking, imports and integrations all work over plain HTTP. Installing
the app, offline use, push notifications and passkeys need HTTPS
([why](/reverse-proxy/overview/#what-needs-https)).

## Is there an app for iOS and Android?

Install the web app from the browser: on Android, **Install app** in Chrome's menu; on iPhone and
iPad, **Share → Add to Home Screen** in Safari. It works offline and can get push notifications.
Native apps are planned on the same code. Home screen widgets come with them: a web app cannot have
widgets on iOS.

## How does it handle anime?

Like any other series: seasons and episodes as TMDB has them. For long-running anime TMDB's seasons
can differ from the absolute numbering fans know, so an import from a tracker that numbers that way
may leave a few episodes out; the result lists them.

## How do I make someone else an admin?

On your own server: the person needs an account first. Then, as an admin, open **Settings → Accounts and invitations**, find
them and choose **Make admin**. **Remove admin** makes an admin a member again; their account and
everything in it stays. You cannot change your own role there, and the last admin can never be
removed, blocked or demoted.

## I forgot the admin password

- **E-mail is set up** and the admin account has an e-mail address: use **Forgot password** on the
  sign-in page.
- **There is another admin:** they choose **Make reset link** for you in
  **Settings → Accounts and invitations**.
- **Neither:** run `reset-admin` on the server
  ([Command line](/reference/command-line/#the-server)). It prints a link that sets a new password;
  it works once, for 24 hours. With more than one admin, add the username:
  `node server.mjs reset-admin <username>`.

## Can the admin see my history?

No. An admin manages accounts and settings, but the app shows nobody's private data to anyone else.
Whoever runs the server can of course read its database files, as with any self-hosted service.

## Where does "where to watch" come from?

From JustWatch, through TMDB, for the country set in **Settings → Viewing and region**.

## Does importing the same file twice create duplicates?

No. What is already there is not added again, and **Undo this import** removes what an import added
([How importing works](/importing/overview/)).

## How much does it need?

One Node process and two SQLite files, no database server. The Proxmox installer gives it one core,
512 MB of memory and 4 GB of disk, which is plenty for a household.

## Can I run it on a Raspberry Pi?

Yes, a 64-bit one: the Docker image is built for arm64, and Node 24 runs there.

## How do I report a bug or ask for something?

Questions and ideas go to [Discussions](https://github.com/dimfall/dimfall/discussions), bugs to the
[issues](https://github.com/dimfall/dimfall/issues). For a problem with a media server, use the
integration issue form and include the server's version.
