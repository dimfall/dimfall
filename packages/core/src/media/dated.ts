import { importId } from "../import/ids.ts";
import type { PendingEvent } from "../import/matched.ts";
import { DEDUP_WINDOW_MS, type Precision } from "../tracking/tracking.ts";
import { type MediaItem, type MediaPart, type MediaSeries, mediaPartOf } from "./server.ts";

/**
 * A complete, dated play history (Tautulli for Plex, ADR 0008) merged into what an
 * earlier import or the poll already recorded. Pure: the adapter fetches and stores, this decides.
 */

/** Where the IDs of dated plays come from: kept apart from the slots of a play-count import. */
export const DATED_SOURCE = "tautulli";

/**
 * One viewing per dated play, each with an ID made of the server, the app user, the item and the
 * play's moment, so importing the same history again gives the same IDs.
 */
export function datedParts(
  items: MediaItem[],
  series: Map<string, MediaSeries>,
  o: { serverId: string; userId: string; plays: Map<string, number[]> },
): MediaPart[] {
  const parts: MediaPart[] = [];
  for (const it of items) {
    const times = [...new Set(o.plays.get(it.id) ?? [])].sort((a, b) => b - a);
    if (times.length === 0) continue;
    const part = mediaPartOf(it, series, o.serverId);
    const ref = part.lookup?.ref ?? `media:${o.serverId}:item:${it.id}`;
    const events: PendingEvent[] = times.map((at) => ({
      id: importId(DATED_SOURCE, `${o.serverId}:${o.userId}:${it.id}`, at),
      ref,
      watchedAt: new Date(at).toISOString(),
      precision: "exact",
      ...(part.episode ? { episode: part.episode } : {}),
    }));
    parts.push({ ...part, events });
  }
  return parts;
}

/**
 * The IDs `mediaParts` gives the viewings of one item that may have no date: the slots of a
 * play-count import up to `slots`, and the poll's undated viewing. Only these are given a
 * date by a dated history; viewings from anywhere else are never changed.
 */
export function fillInIds(
  source: string,
  o: { serverId: string; userId: string; itemId: string; slots: number },
): string[] {
  const key = `${o.serverId}:${o.userId}:${o.itemId}`;
  const ids = [importId(source, `${key}:undated`, null)];
  for (let n = 0; n < Math.max(1, o.slots); n++) ids.push(importId(source, `${key}:${n}`, null));
  return ids;
}

/** A dated play, with the watch-event item it matched (`episode:<id>` or a film's title key). */
export interface DatedPlay {
  id: string;
  item: string;
  at: number;
}

/** What is stored for that item already, deleted viewings too. */
export interface StoredViewing {
  id: string;
  item: string;
  watchedAt: number | null;
  precision: Precision;
  deleted: boolean;
}

/**
 * What a dated history adds, and which undated viewings it dates, item by item, oldest play first:
 *
 * - a play whose ID is stored is already in (or was deleted): nothing;
 * - a play at exactly the moment of a stored viewing is that viewing (one an earlier run dated);
 * - a play within six hours of a viewing the person deleted stays deleted;
 * - a play within six hours of a stored dated viewing is the same viewing: it is added, and
 *   the fold makes it one viewing with that one, at the exact time;
 * - otherwise it dates one of the undated fill-ins of this link (`fillIns`), so the play count is
 *   not counted twice; when only fill-ins the person deleted are left, it takes the place of one
 *   of those and stays out; with none left at all, it is added.
 *
 * Running it again with the same plays changes nothing.
 */
export function reconcileDated(
  plays: DatedPlay[],
  stored: StoredViewing[],
  fillIns: Set<string>,
): { add: string[]; date: { id: string; at: number }[] } {
  const add: string[] = [];
  const date: { id: string; at: number }[] = [];
  const byItem = new Map<string, StoredViewing[]>();
  // Copies: a fill-in dated here is dated for the plays after it, not in the caller's list.
  for (const s of stored) byItem.set(s.item, [...(byItem.get(s.item) ?? []), { ...s }]);
  const ids = new Set(stored.map((s) => s.id));
  const sorted = [...plays].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const done = new Set<string>();
  /** Deleted fill-ins a play has stood for already. */
  const used = new Set<string>();
  for (const p of sorted) {
    if (ids.has(p.id) || done.has(p.id)) continue;
    done.add(p.id);
    const list = byItem.get(p.item) ?? [];
    const near = (s: StoredViewing) =>
      s.watchedAt !== null && Math.abs(s.watchedAt - p.at) < DEDUP_WINDOW_MS;
    if (list.some((s) => !s.deleted && s.watchedAt === p.at)) continue;
    if (list.some((s) => s.deleted && near(s))) continue;
    if (list.some((s) => !s.deleted && near(s))) {
      add.push(p.id);
      continue;
    }
    const open = list
      .filter((s) => s.watchedAt === null && fillIns.has(s.id) && !used.has(s.id))
      .sort((a, b) => Number(a.deleted) - Number(b.deleted) || a.id.localeCompare(b.id));
    const free = open[0];
    if (free?.deleted) {
      // A fill-in the person deleted: this play is the viewing they removed, so it stays out.
      used.add(free.id);
      continue;
    }
    if (free) {
      date.push({ id: free.id, at: p.at });
      // Dated now: a later play near this one folds into it.
      free.watchedAt = p.at;
      free.precision = "exact";
      continue;
    }
    add.push(p.id);
    // A play added here is stored as far as the next plays are concerned.
    const added: StoredViewing = {
      id: p.id,
      item: p.item,
      watchedAt: p.at,
      precision: "exact",
      deleted: false,
    };
    byItem.set(p.item, [...list, added]);
  }
  return { add, date };
}
