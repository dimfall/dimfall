import { useMemo, useSyncExternalStore } from "react";
import { watchMedia } from "../platform/index.ts";

/** Whether a media query matches now, followed as it changes. */
export function useMedia(query: string): boolean {
  const media = useMemo(() => watchMedia(query), [query]);
  return useSyncExternalStore(media.subscribe, media.matches, () => false);
}
