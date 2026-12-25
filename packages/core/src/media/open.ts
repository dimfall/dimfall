// Where a title opens on the person's own media server: which address a browser can use, and the
// links each kind of server understands.

export type OpenKind = "jellyfin" | "emby" | "plex";

/**
 * Whether other devices can be expected to reach a host. A name without a dot is a container or a
 * machine only the app's own network knows, and a loopback address is the app's own machine.
 */
function reachable(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "::1" || /^127\./.test(h) || h === "0.0.0.0") return false;
  if (h.includes(":")) return true;
  if (h.endsWith(".internal") || h.endsWith(".localhost")) return false;
  return h.includes(".");
}

/**
 * The address people get: the one set for them, else the app's own when a browser can use it. Null
 * when neither can be opened; then no button is shown that leads nowhere.
 */
export function openBase(openUrl: string | null, url: string): string | null {
  if (openUrl) return openUrl;
  try {
    return reachable(new URL(url).hostname) ? url : null;
  } catch {
    return null;
  }
}

/** An address for people, tidied; null when it is not a plain web address. */
export function cleanOpenUrl(value: string): string | null {
  let u: URL;
  try {
    u = new URL(value.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.search || u.hash) return null;
  // People often copy the address with the web app's own path behind it.
  return `${u.origin}${u.pathname.replace(/\/web(\/(index\.html)?)?$/, "").replace(/\/+$/, "")}`;
}

/** The page of one film, series or episode on the server's own web app. */
export function openLink(o: {
  kind: OpenKind;
  /** From `openBase`; not used for Plex. */
  base: string | null;
  machineId: string | null;
  itemId: string;
}): string | null {
  const id = encodeURIComponent(o.itemId);
  if (o.kind === "plex") {
    if (!o.machineId) return null;
    const key = encodeURIComponent(`/library/metadata/${o.itemId}`);
    return `https://app.plex.tv/desktop/#!/server/${encodeURIComponent(o.machineId)}/details?key=${key}`;
  }
  if (!o.base) return null;
  const server = o.machineId ? `&serverId=${encodeURIComponent(o.machineId)}` : "";
  return o.kind === "jellyfin"
    ? `${o.base}/web/#/details?id=${id}${server}`
    : `${o.base}/web/index.html#!/item?id=${id}${server}`;
}
