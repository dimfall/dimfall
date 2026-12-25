/**
 * Browser APIs go through this module only (ADR 0010), so a native shell can replace them later.
 * Every call survives a missing or blocked browser feature.
 */
export const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private window or blocked storage: the app works without it.
    }
  },
};

/** The shortcut modifier's label: ⌘ on Apple devices, Ctrl elsewhere. */
export function modKeyLabel(): string {
  try {
    return /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl";
  } catch {
    return "Ctrl";
  }
}

/** Whether motion is off: chosen in the app (Settings) or asked for by the device. */
export function prefersReducedMotion(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduce") {
    return true;
  }
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Whether a media query matches now (false where there is none), and a way to follow it. */
export function watchMedia(query: string): {
  matches: () => boolean;
  subscribe: (onChange: () => void) => () => void;
} {
  const has = () => typeof matchMedia === "function";
  return {
    matches: () => has() && matchMedia(query).matches,
    subscribe: (onChange) => {
      if (!has()) return () => {};
      const mq = matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
  };
}

const MOTION_KEY = "motion";

/** "reduce" when reduced motion is on in the app itself, whatever the device says. */
export function motionPreference(): "system" | "reduce" {
  return storage.get(MOTION_KEY) === "reduce" ? "reduce" : "system";
}

const REACTION_KEY = "reaction-prompt";

/** Whether marking asks how it was (Settings, Viewing). On unless turned off on this device. */
export function reactionPromptOn(): boolean {
  return storage.get(REACTION_KEY) !== "off";
}

/** Turns the "how was it" prompt after marking on or off for this device. */
export function setReactionPrompt(on: boolean): void {
  storage.set(REACTION_KEY, on ? "on" : "off");
}

/** Saves the in-app motion choice and applies it at once. */
export function setMotionPreference(p: "system" | "reduce"): void {
  storage.set(MOTION_KEY, p);
  applyMotionPreference();
}

/** The rules the stylesheets keep for reduced motion, in their cascade layers. */
function reducedMotionRules(rules: CSSRuleList, layer?: string): string {
  let css = "";
  for (const rule of Array.from(rules)) {
    // Only the reduce rules: motion-safe ones sit under "no-preference".
    if (
      rule instanceof CSSMediaRule &&
      /prefers-reduced-motion:\s*reduce/.test(rule.conditionText)
    ) {
      const inner = Array.from(rule.cssRules)
        .map((r) => r.cssText)
        .join("\n");
      css += layer ? `@layer ${layer} {\n${inner}\n}\n` : `${inner}\n`;
    } else if (typeof CSSLayerBlockRule !== "undefined" && rule instanceof CSSLayerBlockRule) {
      css += reducedMotionRules(rule.cssRules, rule.name);
    }
  }
  return css;
}

/**
 * Reduced motion on in the app: the same rules as the device setting,
 * taken from the stylesheets once and applied without the media query, so nothing is kept twice.
 */
export function applyMotionPreference(): void {
  if (typeof document === "undefined") return;
  const on = motionPreference() === "reduce";
  const root = document.documentElement;
  const existing = document.getElementById("reduced-motion");
  if (!on) {
    delete root.dataset.motion;
    existing?.remove();
    return;
  }
  root.dataset.motion = "reduce";
  if (existing) return;
  let css = "";
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      css += reducedMotionRules(sheet.cssRules);
    } catch {
      // A stylesheet from elsewhere cannot be read; ours can.
    }
  }
  const style = document.createElement("style");
  style.id = "reduced-motion";
  style.textContent = css;
  document.head.append(style);
}

/** The address the app is served from. */
export function origin(): string {
  return location.origin;
}

/** Goes to a path without adding a history entry. */
export function replaceLocation(path: string): void {
  location.replace(path);
}

/** Reloads the app, but not again within a minute (a broken update must not loop). */
export function reloadOnce(): void {
  const KEY = "reloaded-at";
  const last = Number(storage.get(KEY) ?? 0);
  if (Date.now() - last < 60_000) return;
  storage.set(KEY, String(Date.now()));
  location.reload();
}

/** A light haptic tick where the device has one (the Vibration API); silent elsewhere. */
export function tick(ms = 8): void {
  haptic([ms]);
}

/**
 * The haptics map: success when a season or series is finished, a warning before
 * something that cannot be undone. Silent where the device has no vibration.
 */
export function haptic(pattern: "success" | "warning" | number[]): void {
  const p = pattern === "success" ? [10, 60, 18] : pattern === "warning" ? [28, 50, 28] : pattern;
  try {
    navigator.vibrate?.(p);
  } catch {
    // No haptics: nothing to do.
  }
}

/** Saves a file the browser has in memory (an export) through the download manager. */
export function downloadFile(name: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Shares an image through the system's share sheet where files can be shared (phones), else saves
 * it. "shared" or "saved"; "cancelled" when the person closed the sheet.
 */
export async function shareImage(
  name: string,
  data: Blob,
  title: string,
): Promise<"shared" | "saved" | "cancelled"> {
  const file = new File([data], name, { type: data.type });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    }
  }
  downloadFile(name, data);
  return "saved";
}

/** A language's name from its ISO 639-1 code ("ko" -> "Korean"); the code when unknown. */
export function languageName(code: string, locale = "en"): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Copies text to the clipboard; false when the browser does not allow it. */
/** Whether the device has its own share menu for links (most phones). */
export function canShareLinks(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

/**
 * Shares a link through the device's share menu (flow 12, phone first); without one, copies it.
 */
export async function shareLink(
  url: string,
  title: string,
): Promise<"shared" | "cancelled" | "copied" | "failed"> {
  if (canShareLinks()) {
    try {
      await navigator.share({ url, title });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    }
  }
  return (await copyText(url)) ? "copied" : "failed";
}

/** Puts text on the clipboard; false when the browser refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export { clearAll, kv } from "./kv.ts";

/** Whether the browser thinks it is online; the data layer also learns from failed requests. */
export function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/** The time zone the device is set to. */
export function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** The time zones the browser knows, or none when it cannot list them. */
export function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf(
      "timeZone",
    );
  } catch {
    return [];
  }
}

/** The region of the device's language ("nl-BE" → "BE"), if it says one. */
export function deviceRegion(): string | null {
  try {
    const tag = navigator.language || "";
    return new Intl.Locale(tag).region ?? null;
  } catch {
    return null;
  }
}

/** A country's name in the given language; the code itself when unknown. */
export function regionName(code: string, locale = "en"): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Calls `cb` when the browser reports going online or offline; returns the unsubscribe. */
export function onConnectionChange(cb: (online: boolean) => void): () => void {
  if (typeof addEventListener !== "function") return () => {};
  const up = () => cb(true);
  const down = () => cb(false);
  addEventListener("online", up);
  addEventListener("offline", down);
  return () => {
    removeEventListener("online", up);
    removeEventListener("offline", down);
  };
}

/** Whether the server answers its health check; the browser's own online flag can be wrong. */
export async function ping(path = "/api/health", timeoutMs = 5000): Promise<boolean> {
  try {
    const res = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

export { cropSquare, type Picked, pickImage, release } from "./image.ts";
export { useAppUpdate } from "./pwa.ts";

/** Calls `fn` when the page is hidden or closed: the last moment to save anything. */
export function onPageHide(fn: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const hidden = () => {
    if (document.visibilityState === "hidden") fn();
  };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", fn);
  return () => {
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", fn);
  };
}

/** Whether the page can be seen now (true outside a browser). */
export function pageVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

/** Calls `fn` when the person comes back to the page: the tab or app shown again, or focused. */
export function onPageShown(fn: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const shown = () => {
    if (document.visibilityState !== "hidden") fn();
  };
  document.addEventListener("visibilitychange", shown);
  window.addEventListener("focus", shown);
  return () => {
    document.removeEventListener("visibilitychange", shown);
    window.removeEventListener("focus", shown);
  };
}

/**
 * Calls back when the element or the window changes size, and on every scroll when asked. Returns a
 * way to stop.
 */
export function watchLayout(el: Element, onChange: () => void, scroll = false): () => void {
  const size = typeof ResizeObserver === "function" ? new ResizeObserver(onChange) : null;
  size?.observe(el);
  window.addEventListener("resize", onChange);
  if (scroll) window.addEventListener("scroll", onChange, { passive: true });
  return () => {
    size?.disconnect();
    window.removeEventListener("resize", onChange);
    window.removeEventListener("scroll", onChange);
  };
}

/** Calls back when the element comes near the screen. Returns a way to stop. */
export function whenNear(el: Element, onNear: () => void): () => void {
  if (typeof IntersectionObserver !== "function") return () => {};
  const io = new IntersectionObserver(
    (entries) => entries.some((e) => e.isIntersecting) && onNear(),
    {
      rootMargin: "600px",
    },
  );
  io.observe(el);
  return () => io.disconnect();
}

/**
 * The height left in the window under where an element starts when the page is at its top, for a
 * list that should scroll on its own inside the window.
 */
export function roomBelow(el: Element, gap = 16): number {
  const top = el.getBoundingClientRect().top + window.scrollY;
  return Math.max(240, window.innerHeight - top - gap);
}

/** Back to the top of the page at once. */
export function scrollToTop(): void {
  if (window.scrollY > 0) window.scrollTo(0, 0);
}
