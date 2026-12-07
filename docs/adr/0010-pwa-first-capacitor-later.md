# 10. PWA first, offline-capable; Capacitor later; push strategy

- Status: accepted
- Date: 2026-10-07 (revised the same day: offline and push)

## Context

A native iOS/Android app is wanted later, with little extra work, and without maintaining a second
UI. Native adds store distribution, haptics, the share sheet, and on Android a listener for what is
playing in other apps.

Native push is harder for a self-hosted app than it looks. A store app has *one* APNs key and one
Firebase project, owned by the project, and no self-hosted instance can hold them.

## Decision

1. Ship an installable, **offline-capable PWA** first. The app shell is cached, recently viewed data
   is persisted, and marking while offline is queued (ADR 0004).
2. Later, wrap the *same* React build in **Capacitor**. Native features are Capacitor plugins.
3. From the first commit, follow these rules:
   - Domain logic lives in `packages/core` and runs on the server. The frontend displays and sends.
   - The frontend reaches the backend only through `packages/api-client`.
   - Auth supports bearer tokens. The API base URL is set at runtime ("which server?" screen).
   - Browser APIs (push, share, storage, clipboard, haptics) go through a `platform/` module with a
     web implementation. Capacitor adds native implementations of the same interface.
   - No flows that WebViews handle badly: no popups, no third-party cookies, and OAuth via the
     system browser.
4. **Push:**
   - **Web push** (VAPID keys generated per instance) is the primary channel, on iOS too for an
     installed PWA. No relay needed. How keys, timing and the in-app list work:
     [ADR 0018](0018-notifications-and-web-push.md).
   - The native Android app adds **UnifiedPush** (e.g. ntfy). No relay needed.
   - Native **iOS** push needs a central relay holding the project's APNs key. It is deferred, and
     decided separately because it means running a service. Until then, iOS users
     who want push use the PWA, or ntfy.

## Reasoning

Capacitor runs the existing web build in a native shell, so the native app is mostly
configuration plus a few plugins.

Alternatives considered:
- **Expo / React Native:** with everything in TypeScript, `packages/core`, the API client and the
  TanStack Query hooks carry over. Only the UI would be rebuilt. This is the fallback if the
  Capacitor app does not feel right.
- **Flutter:** a full rewrite in another language. No.

## Consequences

- Native-only features (Android playback listener, widgets) are separate Capacitor plugins behind
  the `platform/` interface.
- The native app needs CORS for `capacitor://localhost` and `https://localhost`. It is added at that
  point; the web app stays same-origin.
