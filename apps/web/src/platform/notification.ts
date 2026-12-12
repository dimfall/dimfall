/**
 * What the service worker shows for a push message (ADR 0018). Pure, so it is tested like the rest;
 * the service worker only calls it.
 */

/** A path of this app, or the home page: a tap on a notification never leaves the app. */
export function safePath(url: unknown): string {
  if (typeof url !== "string") return "/";
  // One leading slash, then not a second one or a backslash (which browsers read as a host).
  return /^\/(?![/\\])[^\s]*$/.test(url) ? url : "/";
}

const text = (v: unknown, fallback = "") => (typeof v === "string" ? v.slice(0, 300) : fallback);

/** The title and options of the notification for a push payload; bad fields fall back to defaults. */
export function notificationFrom(data: unknown): {
  title: string;
  options: { body: string; tag?: string; icon: string; badge: string; data: { url: string } };
} {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const tag = text(d.tag);
  return {
    title: text(d.title, "Dimfall") || "Dimfall",
    options: {
      body: text(d.body),
      ...(tag ? { tag } : {}),
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: safePath(d.url) },
    },
  };
}
