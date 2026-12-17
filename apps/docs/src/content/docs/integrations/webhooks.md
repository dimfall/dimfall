---

title: Webhooks
description: Let Jellyfin, Emby or Plex tell Dimfall right away when something was watched.
sidebar:
order: 4
---

Without a webhook, Dimfall asks each media server every five minutes what changed. A webhook makes
that happen within about ten seconds of the end of playback. It is optional.

## Turn it on

1. In **Settings → Manage → Media servers**, open the server and turn on **Webhook**.
2. **Copy the address.** It looks like `https://tv.example.com/hooks/media/<id>/<secret>`. It needs
   the public address under **Server**; until that is set, put your own address in front of it.
3. Add it in the media server:

| Server           | Where                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jellyfin         | Install the **Webhook** plugin, add a **Generic** destination with this address, and tick **Playback Stop** and **User Data Saved**. Any template works |
| Emby             | **Settings → Notifications**, add a **Webhooks** notification with this address, for playback and user data events                                      |
| Plex (Plex Pass) | **Settings → Webhooks → Add Webhook**, paste the address                                                                                                |

The media server must be able to reach that address. When it is on the same network, the LAN
address of Dimfall works too: `http://192.168.1.10:8080/hooks/media/<id>/<secret>`.

## How it is protected

- The secret in the address is 192 bits, stored encrypted and compared in constant time. Any other
  address is a plain 404.
- Dimfall never reads what the server sends. A call only asks it to poll that server soon (one poll
  waiting at a time); the poll then asks the media server itself what changed. A forged call can
  therefore not add a viewing.
- **Make a new address** replaces the secret; the old address stops working at once.

## Other webhooks

- Notifications to your own services (Home Assistant, Discord bridges, scripts) are a
  [notification channel](/integrations/notifications/#webhook).
- The REST API takes the same requests the app makes; see [Using the API](/reference/using-the-api/).
