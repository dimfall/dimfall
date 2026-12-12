/**
 * The Advanced view's filters: what they are, how they live in the URL search params of the
 * route (so back and a shared link keep them), and the dates the server is asked for. The server
 * does not compute the comparison period; it is worked out here (brief: stats-advanced).
 */

/** The period: everything, the last 12 months, a year, or custom dates. */
export type PeriodKind = "all" | "12m" | "custom" | `${number}`;
/** What the period is compared with. */
export type CompareKind = "none" | "prev" | "custom";

/** The Advanced filters as they live in the address. */
export interface Filters {
  /** `all`, `12m`, `custom` or a year such as `2026`. */
  period: PeriodKind;
  from: string;
  to: string;
  compare: CompareKind;
  compareFrom: string;
  compareTo: string;
  type: "all" | "movie" | "tv";
  sources: string[];
  genres: number[];
  networks: string[];
  language: string;
  withId: string;
  rewatches: boolean;
  measure: "hours" | "plays";
}

/** The filters when nothing is chosen. */
export const defaults: Filters = {
  period: "all",
  from: "",
  to: "",
  compare: "prev",
  compareFrom: "",
  compareTo: "",
  type: "all",
  sources: [],
  genres: [],
  networks: [],
  language: "",
  withId: "",
  rewatches: true,
  measure: "hours",
};

/** The search params as the router hands them over (numbers and booleans already parsed). */
export type RawSearch = Record<string, unknown>;

const text = (v: unknown) =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "";
const list = (v: unknown) =>
  text(v)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Every search key this view owns. */
export const FILTER_KEYS = [
  "period",
  "from",
  "to",
  "vs",
  "vsFrom",
  "vsTo",
  "type",
  "src",
  "genre",
  "net",
  "lang",
  "with",
  "rw",
  "by",
] as const;

/** Reads filters from the address, ignoring what is not valid. */
export function parseFilters(s: RawSearch): Filters {
  const p = text(s.period);
  const period: PeriodKind =
    p === "12m" || p === "custom" ? p : /^\d{4}$/.test(p) ? (p as PeriodKind) : "all";
  const vs = text(s.vs);
  const type = text(s.type);
  const from = text(s.from);
  const to = text(s.to);
  const vsFrom = text(s.vsFrom);
  const vsTo = text(s.vsTo);
  return {
    period,
    from: isDay(from) ? from : "",
    to: isDay(to) ? to : "",
    compare: vs === "none" || vs === "custom" ? vs : "prev",
    compareFrom: isDay(vsFrom) ? vsFrom : "",
    compareTo: isDay(vsTo) ? vsTo : "",
    type: type === "movie" || type === "tv" ? type : "all",
    sources: list(s.src),
    genres: list(s.genre)
      .map(Number)
      .filter((n) => Number.isInteger(n)),
    networks: list(s.net),
    language: text(s.lang),
    withId: text(s.with),
    rewatches: text(s.rw) !== "false" && text(s.rw) !== "0",
    measure: text(s.by) === "plays" ? "plays" : "hours",
  };
}

/** Only what differs from the defaults goes into the URL. */
export function toSearch(f: Filters): Record<string, string> {
  const o: Record<string, string> = {};
  if (f.period !== "all") o.period = f.period;
  if (f.period === "custom") {
    if (f.from) o.from = f.from;
    if (f.to) o.to = f.to;
  }
  if (f.compare !== "prev") o.vs = f.compare;
  if (f.compare === "custom") {
    if (f.compareFrom) o.vsFrom = f.compareFrom;
    if (f.compareTo) o.vsTo = f.compareTo;
  }
  if (f.type !== "all") o.type = f.type;
  if (f.sources.length) o.src = f.sources.join(",");
  if (f.genres.length) o.genre = f.genres.join(",");
  if (f.networks.length) o.net = f.networks.join(",");
  if (f.language) o.lang = f.language;
  if (f.withId) o.with = f.withId;
  if (!f.rewatches) o.rw = "false";
  if (f.measure !== "hours") o.by = f.measure;
  return o;
}

/** Whether the URL carries any filter at all. */
export const hasFilterParams = (s: RawSearch) => FILTER_KEYS.some((k) => s[k] !== undefined);

/** How many filters narrow the numbers (the count on the phone's Filters button). The period,
 * comparison and measure have their own controls and are not counted. */
export function activeCount(f: Filters): number {
  return (
    (f.type !== "all" ? 1 : 0) +
    (f.sources.length ? 1 : 0) +
    (f.genres.length ? 1 : 0) +
    (f.networks.length ? 1 : 0) +
    (f.language ? 1 : 0) +
    (f.withId ? 1 : 0) +
    (f.rewatches ? 0 : 1)
  );
}

/** Whether anything differs from a fresh Advanced view (shows Clear). */
export const isChanged = (f: Filters) => Object.keys(toSearch(f)).length > 0;

/** A span of days. */
export interface Range {
  from: string;
  to: string;
}

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** `today` minus twelve months, plus a day: twelve months ending today. */
function twelveMonthsBack(end: string): string {
  const d = new Date(`${end}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return iso(d.getTime() + DAY);
}

/** The days the period covers; null for all time (or a custom period still missing a date). */
export function periodRange(f: Filters, today: string): Range | null {
  if (f.period === "12m") return { from: twelveMonthsBack(today), to: today };
  if (f.period === "custom") return f.from && f.to ? { from: f.from, to: f.to } : null;
  if (f.period === "all") return null;
  return { from: `${f.period}-01-01`, to: `${f.period}-12-31` };
}

/** The comparison period: the one just before, of the same length, or the one chosen. */
export function compareRange(f: Filters, today: string): Range | null {
  if (f.compare === "none") return null;
  if (f.compare === "custom") {
    return f.compareFrom && f.compareTo ? { from: f.compareFrom, to: f.compareTo } : null;
  }
  if (/^\d{4}$/.test(f.period)) {
    const y = Number(f.period) - 1;
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  const r = periodRange(f, today);
  if (!r) return null;
  if (f.period === "12m") {
    const to = iso(ms(r.from) - DAY);
    return { from: twelveMonthsBack(to), to };
  }
  const days = Math.round((ms(r.to) - ms(r.from)) / DAY) + 1;
  const to = iso(ms(r.from) - DAY);
  return { from: iso(ms(to) - (days - 1) * DAY), to };
}

/** The sources that are not a file import; every other raw name is shown as "Import". */
export const NAMED_SOURCES = ["manual", "jellyfin", "emby", "plex"];

/** The filter's source keys (`import` stands for every file import) as the raw names the server knows. */
export function rawSources(keys: string[], facets: string[]): string[] {
  const out = keys.filter((k) => k !== "import");
  if (keys.includes("import")) out.push(...facets.filter((s) => !NAMED_SOURCES.includes(s)));
  return out;
}

/** The query the server is asked. `known` are the raw source names the server listed. */
export function toQuery(f: Filters, today: string, known: string[] = []) {
  const sources = rawSources(f.sources, known);
  const r = periodRange(f, today);
  const c = compareRange(f, today);
  return {
    advanced: "true" as const,
    ...(r ? { from: r.from, to: r.to } : {}),
    ...(c ? { compareFrom: c.from, compareTo: c.to } : {}),
    ...(f.type !== "all" ? { type: f.type } : {}),
    ...(sources.length ? { sources: sources.join(",") } : {}),
    ...(f.genres.length ? { genres: f.genres.join(",") } : {}),
    ...(f.networks.length ? { networks: f.networks.join(",") } : {}),
    ...(f.language ? { language: f.language } : {}),
    ...(f.withId ? { with: f.withId } : {}),
    ...(f.rewatches ? {} : { rewatches: "false" as const }),
  };
}
