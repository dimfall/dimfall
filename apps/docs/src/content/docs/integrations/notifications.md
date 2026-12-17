---

title: Notifications
description: Web push, ntfy, e-mail and webhooks, and choosing when notifications arrive.
sidebar:
order: 6
---

Every notification is in the list behind the bell in the app. Each person chooses in
**Settings → Notifications** what else gets a copy, and when.

## What you are notified about

New episodes and seasons, a series back from its break, new work by people you follow, a request
that became available on your server, friend requests, friends who watched something with you,
and lists shared with you. Admins of a self-hosted server also hear about a new release when the
update check is on.

For each kind you choose **When**: **Instantly**, **At a time of day**, as a **Daily digest**, or
**Not at all**. This choice applies to the release notice too. Air times follow the time zone in your settings.

## Web push

Push sends a copy to your phone or computer, also when the app is closed.

1. Use the app over [HTTPS](/reverse-proxy/overview/). Push needs it.
2. On an iPhone or iPad, first add Dimfall to the home screen (**Share → Add to Home Screen**) and
   open it from there: Safari only allows push for installed web apps.
3. In **Settings → Notifications**, choose **Turn on push on this device**. Only then does the
   browser ask for permission.

Push is switched on per device; **Your devices** lists them, with **Send a test**. Signing out
stops push on that device. Dimfall sends push itself, straight to the browser maker's push service,
without a relay in between
([ADR 0018](https://github.com/dimfall/dimfall/blob/main/docs/adr/0018-notifications-and-web-push.md)).

## Also send to

Under **Also send to**, each person can add other channels. Each has **Send a test**, and shows when
it last sent and the last error.

### ntfy

Notifications on any device through the [ntfy](https://ntfy.sh) app, from ntfy.sh or your own ntfy
server.

| Field        | What to enter                                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Server       | `https://ntfy.sh` or your own server                                                                                       |
| Topic        | Letters, digits, `-` and `_`, up to 64. On ntfy.sh anyone who knows the topic can read it, so pick something hard to guess |
| Access token | Optional, for a protected topic on your own server                                                                         |

Subscribe to the same topic in the ntfy app. A tap opens the page in Dimfall.

### E-mail

The same messages to the address on your account. Needs e-mail set up on the server
([`SMTP_URL` and `MAIL_FROM`](/reference/configuration/)).

### Webhook

A JSON message to an address of yours, for Home Assistant, a Discord bridge or your own scripts:

```json
{
  "event": "notification",
  "title": "S2E5 is out",
  "body": "Northbound",
  "url": "https://tv.example.com/title/tv:1",
  "sentAt": "2026-11-27T19:00:00.000Z"
}
```

With a **Secret**, each message is signed: the header `x-dimfall-signature` holds `sha256=` and the
HMAC-SHA256 of the raw body with that secret, as hex. Check it before you trust a message.

An answer of 300 or higher counts as a failure and is shown on the channel.

## Addresses on your own network

On your own server, an admin's ntfy and webhook addresses go through the same rules as the
integrations: LAN addresses work, the machine itself only with
[`ALLOW_LOOPBACK_URLS`](/reference/configuration/). Other members can use only public addresses,
unless an admin switches on **Manage → Server → Members may use local addresses for
notifications**; leave it off unless you trust every account, because it lets them use the server
to reach your network. On a public instance only public addresses work.

A failed test send says only that the address answered with an HTTP status or could not be
reached, never more about what is behind it.
