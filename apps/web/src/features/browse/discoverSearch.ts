// The Discover page's address: which tab is open, and the filters of the grid.

/** The Discover page's tab and filters as they appear in the URL. */
export interface DiscoverSearch {
  /** Left out for Everything. Requests ignores the filters. */
  tab?: "requests" | "server";
  /** On my server: all of it in one grid, a mood, the longest length, and the order. */
  all?: 1;
  mood?: string;
  max?: number;
  sort?: "top" | "new" | "shortest" | "name";
  list?: "trending" | "popular" | "upcoming" | "anticipated" | "top_rated";
  kind?: "all" | "movie" | "tv";
  genre?: number;
  where?: string;
  year?: number;
  rating?: number;
  lang?: string;
  hide?: 1;
  /** A network or studio: its TMDB ID and name (for the chip). */
  nid?: number;
  nname?: string;
}

const LISTS = new Set(["trending", "popular", "upcoming", "anticipated", "top_rated"]);
const SORTS = new Set(["new", "shortest", "name"]);
// The server's list of moods (packages/core media/choose.ts).
const MOODS = new Set([
  "funny",
  "exciting",
  "tense",
  "scary",
  "touching",
  "otherWorlds",
  "family",
  "trueStories",
]);
const str = (v: unknown) => (typeof v === "string" && v.length < 2000 ? v : undefined);
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/**
 * The grid and its filters live in the address, so going back from a title lands on the same
 * grid; a genre alone (a chip on a title page) opens Popular on that genre.
 */
export function discoverSearch(s: Record<string, unknown>): DiscoverSearch {
  const out: DiscoverSearch = {};
  if (s.tab === "requests" || s.tab === "server") out.tab = s.tab;
  if (String(s.all) === "1") out.all = 1;
  if (MOODS.has(String(s.mood))) out.mood = String(s.mood);
  const max = num(s.max);
  if (max && Number.isInteger(max) && max <= 1000) out.max = max;
  if (SORTS.has(String(s.sort))) out.sort = s.sort as DiscoverSearch["sort"];
  if (LISTS.has(String(s.list))) out.list = s.list as DiscoverSearch["list"];
  if (s.kind === "movie" || s.kind === "tv" || s.kind === "all") out.kind = s.kind;
  const genre = num(s.genre);
  if (genre && Number.isInteger(genre)) out.genre = genre;
  const where = str(s.where);
  if (where && /^(mine|\d{1,6})$/.test(where)) out.where = where;
  const year = num(s.year);
  if (year && Number.isInteger(year)) out.year = year;
  const rating = num(s.rating);
  if (rating && rating <= 10) out.rating = rating;
  const lang = str(s.lang);
  if (lang && /^[a-z]{2}$/.test(lang)) out.lang = lang;
  if (String(s.hide) === "1") out.hide = 1;
  const nid = num(s.nid);
  const nname = str(s.nname);
  if (nid && Number.isInteger(nid) && nname) {
    out.nid = nid;
    out.nname = nname.slice(0, 80);
  }
  return out;
}
