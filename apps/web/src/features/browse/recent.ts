import { storage } from "../../platform/index.ts";

/** A title opened from search, kept on this device so the empty search field can offer it again. */
export interface RecentTitle {
  key: string;
  title: string;
  posterPath: string | null;
  year: number | null;
  kind: "movie" | "tv";
}

const KEY = "dimfall.recent-titles";
const MAX = 6;

const isRecent = (x: unknown): x is RecentTitle => {
  const r = x as RecentTitle;
  return (
    typeof r === "object" &&
    r !== null &&
    typeof r.key === "string" &&
    typeof r.title === "string" &&
    (r.kind === "movie" || r.kind === "tv")
  );
};

/** The titles opened from search on this device, newest first. */
export function recentTitles(): RecentTitle[] {
  try {
    const list: unknown = JSON.parse(storage.get(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter(isRecent).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

/** Puts a title first in the recent list. */
export function rememberTitle(t: RecentTitle): void {
  const list = [t, ...recentTitles().filter((x) => x.key !== t.key)].slice(0, MAX);
  storage.set(KEY, JSON.stringify(list));
}

/** Empties the recent list. */
export function forgetRecentTitles(): void {
  storage.set(KEY, "[]");
}
