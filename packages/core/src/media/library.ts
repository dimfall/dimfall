import type { Lookup } from "../import/matched.ts";
import { lookupFor } from "./server.ts";

/**
 * What is on a media server and who may see it: the rules of the index. Pure: the adapter lists the
 * server through each person's own access, this decides what is kept.
 */

const DAY = 86_400_000;
/** Between two looks at one person's libraries, whatever the outcome of the last one. */
export const LOOK_EVERY_MS = 30 * 60_000;

/** A film or series as a media server lists it. */
export interface LibraryItem {
  id: string;
  kind: "movie" | "tv";
  name: string;
  year: number | null;
  providerIds: Record<string, string>;
}

/** What to ask the matcher for an item, under the same reference its viewings use. */
export function libraryLookup(serverId: string, item: LibraryItem): Lookup {
  const what = item.kind === "movie" ? "item" : "series";
  return lookupFor(`media:${serverId}:${what}:${item.id}`, item.kind, item);
}

/** A steady time of day per server, so servers are not all read at once. */
function timeOfDay(serverId: string) {
  let h = 0;
  for (const c of serverId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % DAY;
}

/** The latest moment before `now` at which this server's daily look became due. */
export function lookSlot(serverId: string, now: number): number {
  const offset = timeOfDay(serverId);
  return Math.floor((now - offset) / DAY) * DAY + offset;
}

/** Whether a person's libraries on a server are due: all of them, only what was added, or not yet. */
export function lookDue(o: {
  serverId: string;
  now: number;
  /** The last complete look. */
  fullAt: number | null;
  /** The last try of any kind. */
  lookedAt: number | null;
  /** The last full look that came back empty and was not believed. */
  emptyAt?: number | null;
}): "full" | "added" | null {
  if (o.lookedAt !== null && o.now - o.lookedAt < LOOK_EVERY_MS) return null;
  // An empty answer counts as that day's full look: asking again in half an hour says little.
  const last = Math.max(o.fullAt ?? -1, o.emptyAt ?? -1);
  return last < 0 || last < lookSlot(o.serverId, o.now) ? "full" : "added";
}

/** Empty answers in a row before an empty library is believed, and over how long. */
const EMPTY_LOOKS = 3;
const EMPTY_SPAN_MS = DAY;

/** Complete looks in a row that found nothing where there was something. */
export interface EmptyLooks {
  count: number;
  since: number;
}

/** A look that came up short, and one that was not believed: the server did answer. */
export const INCOMPLETE_LOOK = "The list from the server ended early";
export const EMPTY_LOOK = "The server answered with an empty library";

/** What a look at everything may remove from what a person could see before. */
export function removedByFullLook(
  had: string[],
  seen: ReadonlySet<string>,
  o: { complete: boolean; now: number; noLibraries?: boolean; empty?: EmptyLooks | null },
): { remove: string[]; error: string | null; empty: EmptyLooks | null } {
  if (!o.complete) {
    return { remove: [], error: INCOMPLETE_LOOK, empty: o.empty ?? null };
  }
  // More likely a disk that is away or a server still starting than a library emptied, unless the
  // server keeps saying so.
  if (seen.size === 0 && had.length > 0 && !o.noLibraries) {
    const empty = { count: (o.empty?.count ?? 0) + 1, since: o.empty?.since ?? o.now };
    if (empty.count < EMPTY_LOOKS || o.now - empty.since < EMPTY_SPAN_MS) {
      return { remove: [], error: EMPTY_LOOK, empty };
    }
  }
  return { remove: had.filter((id) => !seen.has(id)), error: null, empty: null };
}

/** One item a person can see, as the index has it. */
export interface LibraryRow {
  titleKey: string;
  addedAt: number | null;
  seasons: number[];
  serverId: string;
  serverName: string;
}

/** A title on one or more of a person's servers. */
export interface LibraryTitle {
  titleKey: string;
  /** The earliest date it was added; null when no server says. */
  addedAt: number | null;
  seasons: number[];
  servers: { id: string; name: string }[];
}

/** Several versions, libraries or servers of one film or series make one title. */
export function libraryTitles(rows: LibraryRow[]): LibraryTitle[] {
  const titles = new Map<string, LibraryTitle>();
  for (const r of rows) {
    const t = titles.get(r.titleKey) ?? {
      titleKey: r.titleKey,
      addedAt: null,
      seasons: [],
      servers: [],
    };
    if (r.addedAt !== null) t.addedAt = Math.min(t.addedAt ?? r.addedAt, r.addedAt);
    t.seasons = [...new Set([...t.seasons, ...r.seasons])].sort((a, b) => a - b);
    if (!t.servers.some((s) => s.id === r.serverId)) {
      t.servers.push({ id: r.serverId, name: r.serverName });
    }
    titles.set(r.titleKey, t);
  }
  return [...titles.values()];
}

/**
 * Poster labels with a person's own libraries added. "available" means it can be watched on the
 * server; what Seerr or an *arr knows beyond that (partly there, being fetched) stays.
 */
export function onServerLabels<L extends string>(
  others: Record<string, L>,
  mine: ReadonlySet<string>,
): Record<string, L | "available"> {
  const out: Record<string, L | "available"> = { ...others };
  for (const key of mine) out[key] ??= "available";
  return out;
}
