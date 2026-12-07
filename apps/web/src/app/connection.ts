import { onlineManager } from "@tanstack/react-query";
import { isOnline, onConnectionChange, ping } from "../platform/index.ts";

const PROBE_MS = 10_000;
let probe: ReturnType<typeof setInterval> | undefined;

function startProbing(check: () => Promise<boolean>) {
  if (probe) return;
  probe = setInterval(async () => {
    if (await check()) {
      clearInterval(probe);
      probe = undefined;
      onlineManager.setOnline(true);
    }
  }, PROBE_MS);
}

/**
 * Keeps TanStack Query's idea of "online" honest: the browser's flag, plus what we learn from a
 * request that could not reach the server (then we probe the health check until it answers).
 * While offline, writes wait in the queue instead of failing.
 */
export function watchConnection(check: () => Promise<boolean> = () => ping()): () => void {
  onlineManager.setOnline(isOnline());
  const off = onConnectionChange((online) => {
    onlineManager.setOnline(online);
    if (!online) startProbing(check);
  });
  return () => {
    off();
    clearInterval(probe);
    probe = undefined;
  };
}

/** A request failed before it reached the server. */
export function markUnreachable(check: () => Promise<boolean> = () => ping()) {
  onlineManager.setOnline(false);
  startProbing(check);
}
