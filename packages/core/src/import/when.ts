/**
 * Dates the way exports write them. `2021-01-01 18:33:17` (UTC), ISO 8601, epoch seconds or
 * milliseconds (TV Time even writes `1.615156952e+09`), and the local day formats of a Netflix or
 * spreadsheet CSV. Anything outside 1950 to tomorrow is no date.
 */

const MIN = Date.UTC(1950, 0, 1);
const sane = (ms: number) => (ms >= MIN && ms <= Date.now() + 86_400_000 ? ms : null);

/** A moment: a date and time, an ISO string or an epoch number. Null when it is none of those. */
export function parseMoment(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  // A compact day, 20261105: not an epoch.
  const compact = /^((?:19|20)\d{2})(\d{2})(\d{2})$/.exec(s);
  if (compact) return ymd(Number(compact[1]), Number(compact[2]), Number(compact[3]));
  if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s)) {
    const n = Number(s);
    // Below 1e8 seconds (1973) it is no time stamp: a year such as 2026, or a count.
    if (!Number.isFinite(n) || n < 1e8) return null;
    // Seconds, milliseconds or microseconds since 1970, by size.
    return sane(Math.round(n < 1e11 ? n * 1000 : n < 1e14 ? n : n / 1000));
  }
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      s.replace(/ ?UTC$/i, "Z").replace(/ (?=Z$)/, ""),
    );
  if (!m) return null;
  if (m[7])
    return sane(
      Date.parse(
        `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "12"}:${m[5] ?? "00"}:${m[6] ?? "00"}${m[7] === "Z" ? "Z" : m[7]}`,
      ),
    );
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map((x) => Number(x ?? 0)) as number[];
  // A date without a time is noon, so no time zone moves it to another day.
  const ms = Date.UTC(y as number, (mo as number) - 1, d, m[4] ? h : 12, mi, se);
  return Number.isNaN(ms) ? null : sane(ms);
}

/** Noon UTC on a day, when that day exists. */
function ymd(y: number, mo: number, d: number): number | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, mo - 1, d, 12);
  return new Date(ms).getUTCDate() === d ? sane(ms) : null;
}

/** Whether a local date such as 03/04/2026 is day first or month first. */
export type DayOrder = "dmy" | "mdy";
// A time after the day, as spreadsheets write it, is left off: its time zone is not known.
const TIME = String.raw`(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?)?`;
const LOCAL = new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})${TIME}$`, "i");
const YMD = new RegExp(String.raw`^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})${TIME}$`, "i");
const MONTHS = [
  ["jan"],
  ["feb"],
  ["mar", "maa", "mrt", "mär"],
  ["apr"],
  ["may", "mei", "mai"],
  ["jun"],
  ["jul"],
  ["aug"],
  ["sep"],
  ["oct", "okt"],
  ["nov"],
  ["dec", "dez"],
];
const monthOf = (word: string) => {
  const w = word.toLowerCase().slice(0, 3);
  const i = MONTHS.findIndex((names) => names.includes(w));
  return i < 0 ? null : i + 1;
};
// "5 Nov 2026", "05-Nov-2026", "5 november 2026", and "November 5, 2026".
const DAY_NAMED = /^(\d{1,2})[ .-]+([a-zé\u00e4]{3,})\.?[ .-]+(\d{4})$/i;
const NAMED_DAY = /^([a-z\u00e4]{3,})\.? (\d{1,2}),? (\d{4})$/i;

/**
 * Whether a column of local dates is day first or month first: a first part above 12 says day
 * first, a second part above 12 says month first. Undecided is the order the person's own locale
 * writes, month first when that is not known (Netflix in English).
 */
export function dayOrder(values: string[], undecided: DayOrder = "mdy"): DayOrder {
  for (const v of values) {
    const m = LOCAL.exec(v.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) return "dmy";
    if (Number(m[2]) > 12) return "mdy";
  }
  return undecided;
}

/**
 * A day (`2024-01-23`, `23/01/2024`, `1/23/24`, `23.01.2024`, `2024/1/23`, `23 Jan 2024`,
 * `January 23, 2024`, with or without a time after it) at noon UTC, or a moment.
 */
export function parseDay(raw: string, order: DayOrder = "mdy"): number | null {
  const s = raw.trim();
  const moment = parseMoment(s);
  if (moment !== null) return moment;
  const iso = YMD.exec(s);
  if (iso) return ymd(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dn = DAY_NAMED.exec(s);
  if (dn) {
    const mo = monthOf(dn[2] ?? "");
    return mo ? ymd(Number(dn[3]), mo, Number(dn[1])) : null;
  }
  const nd = NAMED_DAY.exec(s);
  if (nd) {
    const mo = monthOf(nd[1] ?? "");
    return mo ? ymd(Number(nd[3]), mo, Number(nd[2])) : null;
  }
  const m = LOCAL.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  let y = Number(m[3]);
  if (m[3]?.length === 2) y += y > (new Date().getUTCFullYear() % 100) + 1 ? 1900 : 2000;
  const [d, mo] = order === "dmy" ? [a, b] : [b, a];
  return ymd(y, mo, d);
}
