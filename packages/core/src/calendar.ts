/**
 * The calendar: upcoming episodes and premieres by day in my time zone, and the iCal
 * feed that shows them in other calendar apps (ADR 0019). Pure: the server finds the entries, the
 * web app groups them, the feed builds the text.
 */

/** One episode or film on the calendar. */
export interface CalendarEntry {
  kind: "episode" | "film";
  titleKey: string;
  title: string;
  episodeId: number | null;
  season?: number;
  number?: number;
  episodeName?: string;
  /** Exact UTC air time (TVmaze), when known. */
  airstamp: number | null;
  /** TMDB's air or release date; the day to show when there is no exact time. */
  airDate: string;
  /** Minutes, for the length of the feed event. */
  runtime: number | null;
  premiere: "series" | "season" | null;
  finale: boolean;
}

/** The calendar day an entry falls on in a time zone; an entry without a time keeps its date. */
export function entryDay(e: CalendarEntry, timeZone: string | null | undefined): string {
  if (e.airstamp === null) return e.airDate;
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(e.airstamp);
  } catch {
    return new Date(e.airstamp).toISOString().slice(0, 10);
  }
}

/** Days in order; within a day timed entries by time, then entries without a time by title. */
export function groupByDay<T extends CalendarEntry>(
  entries: T[],
  timeZone: string | null | undefined,
): { day: string; entries: T[] }[] {
  const byDay = new Map<string, T[]>();
  for (const e of entries) {
    const day = entryDay(e, timeZone);
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  const order = (a: T, b: T) => {
    if (a.airstamp !== null && b.airstamp !== null) return a.airstamp - b.airstamp;
    if (a.airstamp !== null) return -1;
    if (b.airstamp !== null) return 1;
    return a.title.localeCompare(b.title) || (a.number ?? 0) - (b.number ?? 0);
  };
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, list]) => ({ day, entries: [...list].sort(order) }));
}

/**
 * One day's entries with the episodes of each series together: a season dropped at once is one
 * row, not eight. The first entry of a series keeps its place in the day's order; films stay apart.
 */
export function bundleBySeries<T extends CalendarEntry>(
  entries: T[],
): { key: string; entries: T[] }[] {
  const out: { key: string; entries: T[] }[] = [];
  const at = new Map<string, number>();
  for (const e of entries) {
    if (e.kind !== "episode") {
      out.push({ key: `${e.titleKey}:film`, entries: [e] });
      continue;
    }
    const i = at.get(e.titleKey);
    const bundle = i === undefined ? undefined : out[i];
    if (bundle) bundle.entries.push(e);
    else {
      at.set(e.titleKey, out.length);
      out.push({ key: e.titleKey, entries: [e] });
    }
  }
  for (const b of out) {
    b.entries.sort(
      (x, y) => (x.season ?? 0) - (y.season ?? 0) || (x.number ?? 0) - (y.number ?? 0),
    );
  }
  return out;
}

/** "S2E3", "S2E1–E8" for a run in one season, "S1E10–S2E1" across seasons. */
export function episodeRange(entries: { season?: number; number?: number }[]): string {
  const code = (e: { season?: number; number?: number }) => `S${e.season ?? 0}E${e.number ?? 0}`;
  const first = entries[0];
  const last = entries.at(-1);
  if (!first || !last) return "";
  if (entries.length === 1) return code(first);
  return first.season === last.season
    ? `${code(first)}–E${last.number ?? 0}`
    : `${code(first)}–${code(last)}`;
}

/** Premiere and finale of an episode among the known episodes of its series. */
export function flagEpisodes(
  e: { season: number; number: number },
  all: { season: number; number: number }[],
): { premiere: CalendarEntry["premiere"]; finale: boolean } {
  const regular = all.filter((x) => x.season > 0);
  const first = regular.reduce<{ season: number; number: number } | null>(
    (m, x) =>
      m === null || x.season < m.season || (x.season === m.season && x.number < m.number) ? x : m,
    null,
  );
  const inSeason = all.filter((x) => x.season === e.season);
  const lastInSeason = Math.max(...inSeason.map((x) => x.number));
  const firstInSeason = Math.min(...inSeason.map((x) => x.number));
  const premiere =
    e.season === 0 || e.number !== firstInSeason
      ? null
      : first !== null && first.season === e.season
        ? "series"
        : "season";
  return { premiere, finale: e.season > 0 && e.number === lastInSeason };
}

const escapeText = (s: string) =>
  s
    .replaceAll("\\", "\\\\")
    .replaceAll(";", "\\;")
    .replaceAll(",", "\\,")
    .replaceAll("\r", "")
    .replaceAll("\n", "\\n");

/** Folds a content line at 75 octets, never inside a character; continuations start with a space. */
function fold(line: string): string[] {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // a continuation line's leading space counts
    if (bytes + n > limit) {
      out.push(out.length === 0 ? cur : ` ${cur}`);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(out.length === 0 ? cur : ` ${cur}`);
  return out;
}

const utc = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const dateValue = (iso: string) => iso.replaceAll("-", "");
const nextDay = (iso: string) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const DEFAULT_MINUTES = 45;

/** What `buildIcs` needs besides the entries. */
export interface IcsOptions {
  now: number;
  /** Spoiler shield on: the summary has no episode title (ADR 0019). */
  shield: boolean;
  name?: string;
}

/** The feed text: one event per entry, exact UTC times where known, all-day events otherwise. */
export function buildIcs(entries: CalendarEntry[], o: IcsOptions): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Dimfall//Calendar//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeText(o.name ?? "Dimfall")}`,
  ];
  for (const e of entries) {
    const code =
      e.season === undefined || e.number === undefined ? null : `S${e.season}E${e.number}`;
    const summary =
      e.kind === "film"
        ? e.title
        : [e.title, code, o.shield ? null : e.episodeName].filter(Boolean).join(" · ");
    const note = [
      e.premiere === "series"
        ? "Series premiere"
        : e.premiere === "season"
          ? "Season premiere"
          : null,
      e.finale ? "Season finale" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push("BEGIN:VEVENT");
    lines.push(
      `UID:${e.kind === "film" ? `film-${e.titleKey}` : `episode-${e.episodeId}`}@dimfall`,
    );
    lines.push(`DTSTAMP:${utc(o.now)}`);
    if (e.airstamp !== null) {
      lines.push(`DTSTART:${utc(e.airstamp)}`);
      lines.push(`DTEND:${utc(e.airstamp + (e.runtime ?? DEFAULT_MINUTES) * 60_000)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${dateValue(e.airDate)}`);
      lines.push(`DTEND;VALUE=DATE:${dateValue(nextDay(e.airDate))}`);
    }
    lines.push(`SUMMARY:${escapeText(summary)}`);
    if (note) lines.push(`DESCRIPTION:${escapeText(note)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.flatMap(fold).join("\r\n")}\r\n`;
}
