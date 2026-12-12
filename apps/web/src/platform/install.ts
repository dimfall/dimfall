import { useEffect, useState } from "react";

/**
 * Installing the app (ADR 0010, ADR 0012): what this browser can do about it. Browsers that can
 * install tell us through `beforeinstallprompt`; iPhones and iPads cannot, so the steps are
 * explained by hand. Only this module touches those APIs.
 */

/** What this browser can do about installing the app. */
export interface InstallInfo {
  /** Already running as an installed app. */
  installed: boolean;
  /** An iPhone or iPad: no prompt, the person adds it from the Share sheet. */
  ios: boolean;
  /** The browser has an install prompt ready. */
  canPrompt: boolean;
  /** https (or localhost): install, offline and push only work here (ADR 0012). */
  secure: boolean;
}

/** Works out the install situation from the browser's facts; pure, so it is tested directly. */
export function detectInstall(i: {
  ua: string;
  standalone: boolean;
  secure: boolean;
  canPrompt: boolean;
  touchPoints?: number;
}): InstallInfo {
  // iPadOS 13+ sends a Mac user agent; a touch screen gives it away.
  const ios = /iPhone|iPad|iPod/.test(i.ua) || (/Macintosh/.test(i.ua) && (i.touchPoints ?? 0) > 1);
  return {
    installed: i.standalone,
    ios,
    canPrompt: i.secure && i.canPrompt && !i.standalone,
    secure: i.secure,
  };
}

interface PromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: PromptEvent | null = null;

const standalone = () =>
  typeof matchMedia === "function" &&
  (matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true);

function read(): InstallInfo {
  return detectInstall({
    ua: typeof navigator === "undefined" ? "" : navigator.userAgent,
    standalone: standalone(),
    secure: typeof isSecureContext === "undefined" ? true : isSecureContext,
    canPrompt: deferred !== null,
    touchPoints: typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints,
  });
}

/** The install situation of this browser, plus a way to show its install prompt. */
export function useInstall(): InstallInfo & {
  prompt(): Promise<"accepted" | "dismissed" | "unavailable">;
} {
  const [info, setInfo] = useState(read);
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      deferred = e as PromptEvent;
      setInfo(read());
    };
    const onInstalled = () => {
      deferred = null;
      setInfo({ ...read(), installed: true, canPrompt: false });
    };
    addEventListener("beforeinstallprompt", onPrompt);
    addEventListener("appinstalled", onInstalled);
    setInfo(read());
    return () => {
      removeEventListener("beforeinstallprompt", onPrompt);
      removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  return {
    ...info,
    async prompt() {
      const e = deferred;
      if (!e) return "unavailable";
      deferred = null;
      await e.prompt();
      const { outcome } = await e.userChoice;
      setInfo(read());
      return outcome;
    },
  };
}
