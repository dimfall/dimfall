// Viewings the server added on its own (a media-server poll, a webhook, an import it ran) reach the
// open screens through the sync endpoint: asked on a modest interval while the page is visible and
// at once when the person comes back to it (issue #200).
import { onlineManager, type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, unwrap } from "../../app/api.ts";
import { isQueuedWrite } from "../../app/query.ts";
import { kv, onPageHide, onPageShown, pageVisible } from "../../platform/index.ts";
import { keys } from "./keys.ts";

/** How often the server is asked while the page is visible. */
export const CHECK_EVERY = 60_000;
/** Focus and visibility can fire together; a second look this soon adds nothing. */
const MIN_GAP = 5_000;
/** At most this many pages per look; a longer backlog is picked up on the next one. */
const MAX_PAGES = 40;
const MEDIA_SERVERS = ["me", "media-servers"] as const;

const cursorKey = (userId: string) => `sync-cursor:${userId}`;

/** Asks again for everything that shows my viewings, statuses and opinions. */
export function refreshTracked(client: QueryClient, titleKeys: Iterable<string> = []) {
  const titles = [...titleKeys];
  if (titles.length > 0) {
    for (const key of titles) void client.invalidateQueries({ queryKey: keys.titleState(key) });
  } else {
    void client.invalidateQueries({ queryKey: ["title-state"] });
  }
  void client.invalidateQueries({ queryKey: keys.upNext });
  void client.invalidateQueries({ queryKey: keys.library });
  void client.invalidateQueries({ queryKey: keys.diary });
  void client.invalidateQueries({ queryKey: ["calendar"] });
  void client.invalidateQueries({ queryKey: ["stats"] });
}

/** Whether a mark, undo or status change of mine waits to be sent or is on its way. */
const writesWaiting = (client: QueryClient) =>
  client.isMutating({ predicate: (m) => isQueuedWrite(m.options.mutationKey) }) > 0;

/** Whether the media-server list says a history is being read. */
const importing = (data: unknown) =>
  !!(
    data as { servers?: { link: { importedAt: string | null } | null }[] } | undefined
  )?.servers?.some((s) => s.link && s.link.importedAt === null);

export interface ServerChanges {
  /** Looks for changes now; true when there were some and the screens were refreshed. */
  check(force?: boolean): Promise<boolean>;
  /** Starts looking on the interval, on return to the page and after an import; returns the stop. */
  start(): () => void;
}

/**
 * Follows the server's changes for one account. The cursor is kept per account on the device, so
 * the first look walks to the end once and later looks only fetch what is new. Nothing is asked
 * while the page is hidden or offline, and nothing is refetched over writes that still wait in the
 * queue: the cursor stays put and the next look picks the changes up.
 */
export function createServerChanges(
  client: QueryClient,
  userId: string,
  opts: { every?: number } = {},
): ServerChanges {
  const every = opts.every ?? CHECK_EVERY;
  let cursor: string | undefined;
  let loaded = false;
  let running: Promise<boolean> | null = null;
  let last = Number.NEGATIVE_INFINITY;
  // Set when the follower stops (sign-out, account switch): a look still under way then must not
  // save a cursor or refresh, because the session may already be someone else's.
  let stopped = false;

  async function run(): Promise<boolean> {
    if (!loaded) {
      cursor = (await kv.get<string>(cursorKey(userId))) ?? undefined;
      loaded = true;
    }
    // No cursor on this device yet: ask only where the server is, not for the whole history.
    if (cursor === undefined) {
      const head = unwrap(await api.GET("/sync", { params: { query: { head: "true" } } }));
      if (stopped) return false;
      cursor = head.nextCursor;
      await kv.set(cursorKey(userId), cursor);
      return false;
    }
    let next = cursor;
    let changed = false;
    let prefs = false;
    const titles = new Set<string>();
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = unwrap(
        await api.GET("/sync", { params: { query: next ? { cursor: next } : {} } }),
      );
      for (const row of [...page.events, ...page.titles, ...page.opinions])
        titles.add(row.titleKey);
      if (page.preferences) prefs = true;
      if (titles.size > 0 || prefs) changed = true;
      next = page.nextCursor;
      if (!page.more) break;
    }
    // A write started meanwhile: its optimistic state must not be overwritten. Look again later.
    if (stopped || writesWaiting(client)) return false;
    cursor = next;
    await kv.set(cursorKey(userId), cursor);
    if (!changed) return false;
    refreshTracked(client, titles);
    if (prefs) void client.invalidateQueries({ queryKey: keys.preferences });
    return true;
  }

  function check(force = false): Promise<boolean> {
    if (running) return running;
    if (!pageVisible() || !onlineManager.isOnline() || writesWaiting(client)) {
      return Promise.resolve(false);
    }
    if (!force && Date.now() - last < MIN_GAP) return Promise.resolve(false);
    last = Date.now();
    running = run()
      .catch(() => false)
      .finally(() => {
        running = null;
      });
    return running;
  }

  function start() {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stopTimer = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const arm = () => {
      stopTimer();
      if (pageVisible()) timer = setInterval(() => void check(), every);
    };
    arm();
    void check(true);
    const offShown = onPageShown(() => {
      arm();
      void check();
    });
    const offHidden = onPageHide(stopTimer);
    // An import the server runs (linking a server, Import again) ends when the media-server list
    // no longer says it is reading: look at once instead of on the next tick.
    let wasImporting = importing(client.getQueryData(MEDIA_SERVERS));
    const offCache = client.getQueryCache().subscribe((e) => {
      if (e.type !== "updated" || e.action.type !== "success") return;
      const k = e.query.queryKey;
      if (k[0] !== MEDIA_SERVERS[0] || k[1] !== MEDIA_SERVERS[1] || k.length !== 2) return;
      const now = importing(e.query.state.data);
      if (wasImporting && !now) void check(true);
      wasImporting = now;
    });
    return () => {
      stopped = true;
      stopTimer();
      offShown();
      offHidden();
      offCache();
    };
  }

  return { check, start };
}

/** Follows the server's changes while someone is signed in. */
export function useServerChanges(userId: string | undefined) {
  const client = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    return createServerChanges(client, userId).start();
  }, [client, userId]);
}
