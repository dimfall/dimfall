import { importId } from "../import/ids.ts";
import type { PendingEvent } from "../import/matched.ts";
import type { MediaPart } from "./server.ts";

/**
 * A series kept in two folders on one server gives two items for the same TMDB episode (or film),
 * both played. Once they are matched, the viewings of such items are made one set: the item played
 * last keeps its viewings, and the other's go, except that the highest play count wins (the
 * missing viewings are added undated, under the IDs `mediaParts` gives that item's slots). So a
 * second import, with or without viewings from before, makes nothing twice. Pure.
 */
export function mergeSameTarget(
  parts: MediaPart[],
  /** The TMDB title and episode an event ended up on, or null when it has none. */
  targetOf: (p: MediaPart, e: PendingEvent) => string | null,
  o: { source: string; serverId: string; userId: string },
): MediaPart[] {
  interface Who {
    part: number;
    events: PendingEvent[];
  }
  const byTarget = new Map<string, Who[]>();
  parts.forEach((p, part) => {
    const mine = new Map<string, PendingEvent[]>();
    for (const e of p.events) {
      const t = targetOf(p, e);
      if (t !== null) mine.set(t, [...(mine.get(t) ?? []), e]);
    }
    for (const [t, events] of mine) byTarget.set(t, [...(byTarget.get(t) ?? []), { part, events }]);
  });

  const latest = (w: Who) =>
    Math.max(-1, ...w.events.map((e) => (e.watchedAt === null ? -1 : Date.parse(e.watchedAt))));
  const drop = parts.map(() => new Set<string>());
  const add = parts.map(() => [] as PendingEvent[]);
  for (const who of byTarget.values()) {
    if (who.length < 2) continue;
    const ranked = [...who].sort(
      (a, b) =>
        latest(b) - latest(a) ||
        b.events.length - a.events.length ||
        (parts[a.part]?.itemId ?? "").localeCompare(parts[b.part]?.itemId ?? ""),
    );
    const keep = ranked[0] as Who;
    const most = Math.max(...who.map((w) => w.events.length));
    for (const w of who) {
      if (w === keep) continue;
      for (const e of w.events) drop[w.part]?.add(e.id);
    }
    const owner = parts[keep.part] as MediaPart;
    const template = keep.events[0] as PendingEvent;
    for (let n = keep.events.length; n < most; n++) {
      const slot = importId(o.source, `${o.serverId}:${o.userId}:${owner.itemId}:${n}`, null);
      add[keep.part]?.push({ ...template, id: slot, watchedAt: null, precision: "unknown" });
    }
  }
  return parts.map((p, i) => ({
    ...p,
    events: [...p.events.filter((e) => !drop[i]?.has(e.id)), ...(add[i] ?? [])],
  }));
}
