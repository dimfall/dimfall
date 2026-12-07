import { type PlaybackRow, pluginId } from "./playback.ts";

/**
 * Jellystat (ADR 0007): a Jellyfin statistics server that records every session from the day it
 * was installed, often long before the Playback Reporting plugin. Its sessions join that plugin's
 * log as the person's session log. Pure: the adapter fetches, this shapes.
 */

/** The same session in both logs when the end times of one item lie this close. */
export const SAME_SESSION_MS = 10 * 60_000;

/** One Jellystat row (`getUserHistory`) as far as sessions go. */
export interface JellystatRow {
  itemId: string;
  /** `ActivityDateInserted`: the end of the session, a real instant. */
  end: string;
  /** `PlaybackDuration`, seconds. */
  seconds: number;
}

/**
 * Jellystat's sessions of the given items as playback rows (stamped with the start, in UTC, so no
 * clock guessing applies), without any the other log already has: the same item, ending within
 * `SAME_SESSION_MS` of a session there. `logged` is the other log's sessions by item as end times.
 * Sessions of items outside `known` (items the person has not played) are left out.
 */
export function jellystatRows(
  rows: JellystatRow[],
  known: Map<string, string>,
  logged: { itemId: string; end: number }[] = [],
): PlaybackRow[] {
  const ends = new Map<string, number[]>();
  for (const l of logged) ends.set(l.itemId, [...(ends.get(l.itemId) ?? []), l.end]);
  const out: PlaybackRow[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const key = pluginId(r.itemId);
    const itemId = key ? known.get(key) : undefined;
    const end = Date.parse(r.end);
    if (itemId === undefined || !Number.isFinite(end)) continue;
    if (!Number.isFinite(r.seconds) || r.seconds <= 0) continue;
    if ((ends.get(itemId) ?? []).some((e) => Math.abs(e - end) <= SAME_SESSION_MS)) continue;
    // The same row twice (a page read again) is one session.
    const id = `${itemId}|${end}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ itemId, stamp: new Date(end - r.seconds * 1000).toISOString(), seconds: r.seconds });
  }
  return out;
}
