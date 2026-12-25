// Who I watched with last, so that friend comes first the next time. Kept on this device only.
import { storage } from "../../platform/index.ts";

const KEY = "watched-with";
/** Titles remembered; the oldest go first. */
const MOST = 200;

function read(): { last?: string; titles: [string, string][] } {
  try {
    const v = JSON.parse(storage.get(KEY) ?? "") as { last?: unknown; titles?: unknown };
    return {
      ...(typeof v.last === "string" ? { last: v.last } : {}),
      titles: Array.isArray(v.titles) ? (v.titles as [string, string][]) : [],
    };
  } catch {
    return { titles: [] };
  }
}

/** Remembers a friend for this title, and as the last one overall. */
export function rememberWith(titleKey: string, friendId: string) {
  const titles = read().titles.filter(([key]) => key !== titleKey);
  titles.push([titleKey, friendId]);
  storage.set(KEY, JSON.stringify({ last: friendId, titles: titles.slice(-MOST) }));
}

/** My friends with the one I watched this title with first, or else the last one I watched with. */
export function lastFirst<T extends { id: string }>(titleKey: string, friends: T[]) {
  const { last, titles } = read();
  const id = titles.find(([key]) => key === titleKey)?.[1] ?? last;
  const first = friends.find((f) => f.id === id);
  return { first, friends: first ? [first, ...friends.filter((f) => f !== first)] : friends };
}
