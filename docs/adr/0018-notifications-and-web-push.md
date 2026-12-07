# 18. Notifications: an in-app list, web push from the server, timing per rule

- Status: accepted
- Date: 2026-10-18 (revised the same day: push hosts, detection details)

## Context

Phase 2 brings notifications for new episodes, new seasons and series returning from a break, with
a timing per person: instantly, at a chosen time of day, or as a daily digest. ADR 0010
§4 makes web push with per-instance VAPID keys the primary channel, without a relay. Several things
were open: where the keys live, which library sends push, where the timing is stored (the first plan had
it both in `UserPreferences` and in `NotificationRule`), whether the in-app list waits for friends
in phase 6, and whether push text may contain episode titles.

## Decision

**Channels and the in-app list**
- Every notification is first a row in `notifications` (the in-app list behind the bell, brief
  #41). Push is a delivery of that row, never the only copy, so someone without push (iOS without
  installing, a denied permission) misses nothing. The list ships in phase 2, not phase 6.
- Phase 2 has one outside channel: web push. ntfy, e-mail and webhooks follow in phase 6.

**Keys and sending**
- One VAPID key pair per instance, generated on first use and stored in `instance_settings` in
  `app.db`, so the regular backup carries it; the private key is sealed with `secret.key` like every
  credential (engineering §1.1). Losing the keys would break every subscription: if they cannot be
  read, new ones are made, the old subscriptions are dropped and browsers subscribe again.
- The sender is our own, on `node:crypto`: message encryption per RFC 8291 (`aes128gcm`) and the
  VAPID JWT per RFC 8292 (ES256). It is about a hundred lines, tested against the RFC test vectors.
  The `web-push` package was rejected: its last release (3.6.7) pulls in `asn1.js`, `bn.js` and
  `jws` for what Node 24 does natively.
- Endpoints that answer 404 or 410, or fail five times in a row, are deleted. Push requests carry a
  TTL and `Urgency: normal`; a person's devices are sent to at once with a 5-second timeout.
- A browser key must be a real P-256 point. A subscription moves to another person only when the
  same browser (the same keys) signs in there; knowing an endpoint is not enough. At most ten
  devices per person; the oldest make room. A test message can be sent once a minute.
- **Only the browsers' push services are called** (revised 2026-10-18): the endpoint comes from the
  browser, so it is user input. The server accepts and calls only `https` endpoints on
  `fcm.googleapis.com`, `android.googleapis.com`, Mozilla's `push.services.mozilla.com`, Apple's
  `*.push.apple.com` and Microsoft's `*.notify.windows.com`, never follows redirects, and needs no
  outgoing-URL exception (engineering §7.2). A new browser's push service is added here.

**Data**
- `push_subscriptions`: user, endpoint, keys (`p256dh`, `auth`), a device label, created and last
  success at.
- `notification_rules`: user, event kind, channel, timing (`instant`, `time_of_day` with a local
  time, `digest` with a local time). This is the **only** place timing is stored; defaults are
  created with the account (new episode: instant in-app, push off until the person allows it).
- `notifications`: user, kind, payload (title key, episode ID, numbers), created at, read at,
  delivered at.

**Timing and text**
- Detection runs every ten minutes (the `notifications.run` job): an episode of a series I watch
  or am up to date with that has aired (its TVmaze airstamp, else noon of its air date in my time
  zone) since my starting line, and that I have not watched, creates one notification. The first
  run for a person only draws the line, so nothing from before is announced. Every run looks back
  48 hours, so an episode whose date or exact time reaches the catalog late is still announced;
  the unique key per person and episode keeps it to one.
- Delivery leaves out what was watched, or stopped being followed, in the meantime, and a person's
  items are marked sent whatever happens, so nothing is pushed twice and one broken device does
  not hold up anyone else. With push off nothing waits; switching it back on does not send what
  piled up. Read notifications are kept 90 days.
- New episodes, new seasons and returns from a break (more than 60 days since the previous
  episode) share one rule for now; per-kind rules can follow without a schema change.
- More than three messages due at once for a person, or a digest rule, become one summary. Delivery jobs on the job queue (ADR 0003) send it at the rule's time in my time
  zone; a digest bundles everything since the last digest into one push.
- Push text is made on the server from server-side messages, in English like the web app
  (engineering §6), and follows the spoiler shield: with the shield on, "The Lantern Keepers ·
  S2E5"; with it off, the episode title too.

## Reasoning

- An in-app list as the source of truth keeps the feature equal for everyone, whatever the
  browser allows, and phase 6 adds friend requests to a list that already exists.
- Keeping the keys in `app.db` follows the rule that everything needed to restore an instance is
  in its backup (engineering §2).
- An own sender is small, has no dependencies and uses well-specified, test-vectored algorithms.

## Consequences

- The service worker needs a push and a `notificationclick` handler, so the web app moves from
  `generateSW` to `injectManifest` (vite-plugin-pwa).
- Browser push goes through `platform/push.ts` (ADR 0010), so the native apps can swap in
  UnifiedPush or APNs later.
- A restore from an old backup keeps the same keys; a fresh instance has new keys and every device
  subscribes again.
