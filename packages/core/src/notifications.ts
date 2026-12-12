/**
 * Notification rules (ADR 0018): what kind of news an aired episode is, when it counts
 * as aired, and when a notification is due under a person's timing. Pure: no clocks, no text.
 */

/** What an aired episode means to the person: more of a running show, a new season or a return. */
export type NotificationKind = "new_episode" | "new_season" | "returning";
/** Every kind, for settings screens. */
export const NOTIFICATION_KINDS: NotificationKind[] = ["new_episode", "new_season", "returning"];

/** When a person wants to hear about it, or never. */
export type Timing = "instant" | "time_of_day" | "digest" | "off";

const DAY = 86_400_000;
/** A gap this long between two episodes makes the later one a return from a break. */
export const BREAK_DAYS = 60;

interface Ep {
  season: number;
  number: number;
  airDate: string | null;
}

const order = (a: Ep, b: Ep) => a.season - b.season || a.number - b.number;
const dayMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

/** A later season's first episode is a new season; after a long break it is a return. */
export function classifyAired(e: Ep, all: Ep[]): NotificationKind {
  const regular = all.filter((x) => x.season > 0).sort(order);
  const firstOfSeason = regular.find((x) => x.season === e.season);
  const firstOfSeries = regular[0];
  if (
    e.season > 0 &&
    firstOfSeason?.number === e.number &&
    !(firstOfSeries?.season === e.season && firstOfSeries.number === e.number)
  ) {
    return "new_season";
  }
  const before = regular.filter((x) => order(x, e) < 0 && x.airDate !== null).at(-1);
  if (before?.airDate && e.airDate && dayMs(e.airDate) - dayMs(before.airDate) > BREAK_DAYS * DAY) {
    return "returning";
  }
  return "new_episode";
}

/** Milliseconds a time zone is ahead of UTC at a moment. */
function offsetAt(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(ms);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The UTC moment a wall clock in a time zone shows `HH:MM` on a day. Around a clock change the
 * answer is the same everywhere: a time that does not exist (spring forward) moves past the
 * change, and a time that happens twice (fall back) is taken the second time.
 */
export function wallTimeToUtc(
  day: string,
  time: string,
  timeZone: string | null | undefined,
): number {
  const [y, mo, d] = day.split("-").map(Number) as [number, number, number];
  const [h, mi] = time.split(":").map(Number) as [number, number];
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  if (!timeZone) return naive;
  try {
    // The offsets a day before and a day after: equal on ordinary days, different on a change.
    const candidates = [
      naive - offsetAt(naive - DAY, timeZone),
      naive - offsetAt(naive + DAY, timeZone),
    ];
    // Real moments show this wall time; in the skipped hour none does, so take the later one.
    const real = candidates.filter((c) => c + offsetAt(c, timeZone) === naive);
    return Math.max(...(real.length ? real : candidates));
  } catch {
    return naive;
  }
}

function dayIn(ms: number, timeZone: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/** The moment an episode counts as aired: its exact time, or noon of its air date. */
export function airedAt(
  e: { airstamp: number | null; airDate: string | null },
  timeZone: string | null | undefined,
): number | null {
  if (e.airstamp !== null) return e.airstamp;
  if (!e.airDate) return null;
  return wallTimeToUtc(e.airDate, "12:00", timeZone);
}

/** Evening, when a time-of-day rule has no time yet. */
export const DEFAULT_LOCAL_TIME = "19:00";

/** When a notification made at `createdAt` is due under a rule; null when switched off. */
export function nextDelivery(
  rule: { timing: Timing; localTime: string | null },
  createdAt: number,
  timeZone: string | null | undefined,
): number | null {
  if (rule.timing === "off") return null;
  if (rule.timing === "instant") return createdAt;
  const time = rule.localTime ?? DEFAULT_LOCAL_TIME;
  const today = dayIn(createdAt, timeZone);
  const at = wallTimeToUtc(today, time, timeZone);
  if (at >= createdAt) return at;
  const tomorrow = new Date(dayMs(today) + DAY).toISOString().slice(0, 10);
  return wallTimeToUtc(tomorrow, time, timeZone);
}

/** What `dueAnnouncements` needs to know about one series. */
export interface AnnounceInput {
  episodes: {
    id: number;
    season: number;
    number: number;
    airDate: string | null;
    airstamp: number | null;
  }[];
  watched: Set<number>;
  includeSpecials: boolean;
  /** The window: aired after `from`, up to and including `to`. */
  from: number;
  to: number;
  timeZone: string | null | undefined;
}

/** The episodes of one series to announce: aired in the window, unwatched, with their kind. */
export function dueAnnouncements<E extends AnnounceInput["episodes"][number]>(
  i: Omit<AnnounceInput, "episodes"> & { episodes: E[] },
): { episode: E; kind: NotificationKind }[] {
  const out: { episode: E; kind: NotificationKind }[] = [];
  for (const e of i.episodes) {
    if (e.season === 0 && !i.includeSpecials) continue;
    if (i.watched.has(e.id)) continue;
    const at = airedAt(e, i.timeZone);
    if (at === null || at <= i.from || at > i.to) continue;
    out.push({ episode: e, kind: classifyAired(e, i.episodes) });
  }
  return out;
}

/** More than this many messages due at once become one summary. */
export const MAX_SINGLE_MESSAGES = 3;

/** One summary message instead of single ones: always for a digest, or when many are due. */
export const asSummary = (count: number, timing: Timing) =>
  timing === "digest" || count > MAX_SINGLE_MESSAGES;
