/**
 * Web push in this browser (ADR 0010, ADR 0018). Only this module touches the Push API, so a
 * native shell can swap in UnifiedPush or APNs later. Permission is only asked when the person
 * switches push on, never by itself.
 */

/** Push in this browser: not possible, refused by the person, on, or off. */
export type PushState = "unsupported" | "denied" | "on" | "off";

/** A push subscription as the server stores it. */
export interface BrowserSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

function supported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    typeof (globalThis as { PushManager?: unknown }).PushManager !== "undefined"
  );
}

const registration = () =>
  (navigator.serviceWorker as unknown as { ready: Promise<ServiceWorkerRegistration> }).ready;

/** The server's key as the bytes the Push API wants. */
function keyBytes(base64url: string): Uint8Array {
  const b64 = base64url.replaceAll("-", "+").replaceAll("_", "/");
  const raw = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Where push stands in this browser right now. */
export async function pushState(): Promise<PushState> {
  if (!supported()) return "unsupported";
  if (typeof Notification !== "undefined" && Notification.permission === "denied") return "denied";
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    return sub ? "on" : "off";
  } catch {
    return "unsupported";
  }
}

/** Asks for permission (if needed) and subscribes. Returns the subscription, or why not. */
export async function subscribePush(
  publicKey: string,
): Promise<BrowserSubscription | "denied" | "unsupported"> {
  if (!supported()) return "unsupported";
  const permission =
    typeof Notification === "undefined"
      ? "default"
      : Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
  if (permission !== "granted") return "denied";
  const reg = await registration();
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey) as BufferSource,
  });
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return {
    endpoint: json.endpoint ?? "",
    keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
  };
}

/** Stops push in this browser. Returns the endpoint it had, for the server to forget. */
export async function unsubscribePush(): Promise<string | null> {
  if (!supported()) return null;
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    if (!sub) return null;
    await sub.unsubscribe();
    return sub.endpoint;
  } catch {
    return null;
  }
}

/** A name for this device in the list of devices, e.g. "Firefox on Android". */
export function deviceLabel(): string {
  if (typeof navigator === "undefined") return "Browser";
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}
