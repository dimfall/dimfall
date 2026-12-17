---

title: The app on your phone
description: Install Dimfall on a phone or computer, use it offline, and get push notifications.
sidebar:
order: 10
---

Dimfall is a web app you can install. It then opens like any other app, works without a
connection for what you have already loaded, and can send notifications.

All three need the site to be served over **HTTPS**. Over plain `http://` the app still works, but
shows **This connection is not secure** (you can close it; Dimfall remembers). On a server you run,
set that up first: [HTTPS and your reverse proxy](/reverse-proxy/overview/). A public instance
needs it anyway.

## Installing

| Where                   | How                                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| iPhone or iPad (Safari) | Tap **Share**, then **Add to Home Screen**, and open Dimfall from there. Only the installed app can get notifications                             |
| Android and computers   | Where the browser can install web apps, Dimfall shows **Install the app** (**Settings → Notifications**), or use the browser's own install option |

The install card disappears once Dimfall is installed. Nothing is offered where the browser has no
way to install. After installing, where the system supports it, pressing and holding the icon gives shortcuts to **Up Next**,
**Calendar** and **Search**, and on Android, sharing a link into Dimfall adds it
([share to add](/using/finding-titles/#share-to-add)).

## Offline

With no connection, a bar at the top says **Offline. Changes will sync when you are back.**

- **What you mark is kept.** Marks, undoing a mark, ratings, reactions, reviews and the status you
  set are saved on the device and sent in order when the connection returns. The bar counts them
  (`Offline. 3 changes wait to be sent.`), and **Send now** tries at once. Back online, it says
  how many are still to send until they are through.
- **What you opened lately is readable.** Screens keep their last answer for a week, so Up Next, a
  title page or your library still show what they last had. New data needs a connection.
- **Some things need a connection**: statistics and comments say so, and changes to lists are not
  queued, so make them online.
- A change the server finally refuses is put back, with a message (`A change could not be saved, so
  it was put back`). A viewing cannot be in the future, for example.
- **Sign out waits.** If changes are still waiting, Dimfall asks you to sign out once you are back
  online, so nothing is lost.

When a new version of Dimfall is out, a bar says **A new version is available.** with **Reload**
and **Later**; it never reloads by itself.

## Push notifications

1. Be on [HTTPS](/reverse-proxy/overview/). On an iPhone or iPad, install Dimfall first and open it
   from the home screen.
2. **Settings → Notifications → Turn on push on this device.** The browser asks for permission only
   now. If you blocked notifications for the site before, allow them in the browser's site settings,
   then try again.
3. **Send a test** to check. It can be sent once a minute.

Each device is listed under **Your devices** with its last message, and **Remove** takes it off.
**When** sets how a notification arrives: **Instantly**, **At a time of day**, **Daily digest** or
**Not at all**. Everything is also in the list behind the bell. Signing out stops push on that
device. More, including ntfy, e-mail and webhooks, is in [notifications](/integrations/notifications/).
