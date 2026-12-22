/**
 * Jellyfin's Playback Reporting plugin (ADR 0007): its log holds one row per playback
 * session, with the start (`DateCreated`, the server's local time, no offset) and the seconds
 * actually played (`PlayDuration`, pauses not counted). This turns those rows into viewings: when
 * each film or episode was watched, one date per viewing. Pure: the adapter fetches, this decides.
 */

/**
 * Jellyfin marks an item played at nine tenths of its position (its default `MaxResumePct`), but a
 * log counts the time played: a skipped intro, recap and credits make a full viewing 80 to 90 %.
 */
export const WATCHED_SHARE = 0.8;
/** A runtime the server does not know needs this much, so a skipped intro still counts but a glance does not. */
export const UNKNOWN_RUNTIME_MIN_SECONDS = 20 * 60;
/** Nothing counts as watched in less than this, however short the item. */
export const SHORTEST_SECONDS = 60;
/**
 * Sessions of one item belong to one viewing while each starts within this long after the
 * previous one ended: a film paused, stopped and resumed the same evening, also past midnight.
 */
export const SESSION_GAP_MS = 6 * 3_600_000;

/** One session of the Playback Reporting log. */
export interface PlaybackRow {
  itemId: string;
  /** `DateCreated` as the plugin stores it: `2026-09-01 20:00:00.1234567`, the server's local time. */
  stamp: string;
  /** `PlayDuration`. */
  seconds: number;
}

/** The seconds a viewing of an item needs to count as watched. */
export function watchedSeconds(runtimeMs: number | null | undefined): number {
  if (!runtimeMs || runtimeMs <= 0) return UNKNOWN_RUNTIME_MIN_SECONDS;
  return Math.max(SHORTEST_SECONDS, (runtimeMs / 1000) * WATCHED_SHARE);
}

/**
 * A Jellyfin ID as the plugin stores it (32 hex digits, no dashes, lower case). The plugin's only
 * query endpoint takes SQL text, so anything that is not plain letters and digits is refused
 * rather than escaped: null.
 */
export function pluginId(id: string): string | null {
  const plain = id.replace(/-/g, "").toLowerCase();
  return /^[0-9a-z]{1,64}$/.test(plain) ? plain : null;
}

const STAMP =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/** The offset of a zone at an instant, in milliseconds; 0 for a zone Intl does not know. */
function zoneOffset(timeZone: string, at: number): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    }).formatToParts(at);
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const local = Date.UTC(
      n("year"),
      n("month") - 1,
      n("day"),
      n("hour"),
      n("minute"),
      n("second"),
    );
    return local - Math.floor(at / 1000) * 1000;
  } catch {
    return 0;
  }
}

/** A stamp read as written: the date and time as if UTC, and the offset it carries, if any. */
function readStamp(stamp: string): { asUtc: number; offsetMs: number | null } | null {
  const m = STAMP.exec(stamp.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, frac, off] = m;
  const asUtc = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s ?? 0),
    frac ? Number(frac.slice(0, 3).padEnd(3, "0")) : 0,
  );
  const back = new Date(asUtc);
  // Date.UTC rolls 13/45 over instead of refusing: such a stamp is not a date.
  if (back.getUTCFullYear() !== Number(y) || back.getUTCMonth() !== Number(mo) - 1) return null;
  if (back.getUTCDate() !== Number(d) || Number(h) > 23 || Number(mi) > 59 || Number(s ?? 0) > 59) {
    return null;
  }
  if (!off) return { asUtc, offsetMs: null };
  if (off.toUpperCase() === "Z") return { asUtc, offsetMs: 0 };
  const sign = off.startsWith("-") ? -1 : 1;
  const digits = off.replace(/[^0-9]/g, "");
  return {
    asUtc,
    offsetMs: sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))) * 60_000,
  };
}

/**
 * The moment of a stamp, in milliseconds since the epoch. The plugin writes the Jellyfin
 * process's local time without an offset, so the server's clock says where that was: a fixed
 * offset (`offsetMinutes`, east of UTC) or else a zone; neither means UTC. An offset or `Z` in the
 * stamp itself (a restored backup can carry one) needs no clock. Null when it is not a date.
 */
export function parseStamp(
  stamp: string,
  timeZone: string | null,
  offsetMinutes: number | null = null,
): number | null {
  const r = readStamp(stamp);
  if (!r) return null;
  if (r.offsetMs !== null) return r.asUtc - r.offsetMs;
  if (offsetMinutes !== null) return r.asUtc - offsetMinutes * 60_000;
  if (!timeZone) return r.asUtc;
  // The offset depends on the instant, which is what we are looking for: ask twice.
  const guess = r.asUtc - zoneOffset(timeZone, r.asUtc);
  return r.asUtc - zoneOffset(timeZone, guess);
}

/** How the stamps of one server are to be read: by zone (it changes with summer time) or by offset. */
export interface ServerClock {
  timeZone: string | null;
  offsetMinutes: number | null;
}

const QUARTER_MS = 15 * 60_000;
/** Offsets on Earth run from UTC-12 to UTC+14; anything else is not a clock. */
const MAX_OFFSET_MS = 14 * 3_600_000;

/** Zones tried, after the ones given, when the offsets of one history differ (summer time). */
const COMMON_ZONES = [
  "UTC",
  "Europe/London",
  "Europe/Lisbon",
  "Europe/Brussels",
  "Europe/Berlin",
  "Europe/Athens",
  "Europe/Moscow",
  "America/Sao_Paulo",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Asia/Kolkata",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];
/** A pair fits a zone within this: the pauses of a session make each pair a little too low. */
const FIT_MS = 30 * 60_000;

/**
 * When the pairs of log time and the server's UTC play date show different offsets (the clock moved
 * for summer time), one fixed offset is an hour off for part of the history. The zone that fits more
 * pairs than that offset does, and nearly all of them, is the server's: tried in order, so the
 * person's zone and the instance's win over the common ones. Null when none does.
 */
function fittingZone(
  pairs: { offset: number; played: number }[],
  median: number,
  tried: (string | null | undefined)[],
): string | null {
  if (new Set(pairs.map((p) => p.offset)).size < 2) return null;
  const fits = (zone: string) =>
    pairs.filter((p) => Math.abs(zoneOffset(zone, p.played) - p.offset) <= FIT_MS).length;
  const fixed = pairs.filter((p) => Math.abs(median - p.offset) <= FIT_MS).length;
  let best: { zone: string; fit: number } | null = null;
  for (const zone of new Set(
    [...tried, ...COMMON_ZONES].filter((z): z is string => typeof z === "string" && z !== ""),
  )) {
    const fit = fits(zone);
    if (!best || fit > best.fit) best = { zone, fit };
  }
  return best && best.fit > fixed && best.fit >= pairs.length * 0.8 ? best.zone : null;
}

/** A date the server saved at the same moment as the log is this close to it. */
const SAME_MOMENT_MS = 60_000;

/**
 * The offset each pair of a log stamp and the server's played date shows, in whole quarter hours.
 * Jellyfin saves that date when playback starts (up to 10.11) or while it goes on until the stop
 * (12), and a server that was upgraded has both. Only the right reading lands on a quarter hour
 * time after time, so the reading most pairs agree on is taken; when neither does, it was a stop
 * with pauses before it.
 */
function pairOffsets(pairs: { started: number; stopped: number }[]): number[] {
  const quarter = (ms: number) => Math.round(ms / QUARTER_MS) * QUARTER_MS;
  const read = pairs.map((p) =>
    [p.started, p.stopped].map((ms) => ({ offset: quarter(ms), miss: Math.abs(ms - quarter(ms)) })),
  );
  const votes = new Map<number, number>();
  for (const both of read)
    for (const offset of new Set(both.filter((r) => r.miss <= SAME_MOMENT_MS).map((r) => r.offset)))
      votes.set(offset, (votes.get(offset) ?? 0) + 1);
  return read.map((both, i) => {
    const best = both
      .filter((r) => r.miss <= SAME_MOMENT_MS)
      .sort(
        (a, b) => (votes.get(b.offset) ?? 0) - (votes.get(a.offset) ?? 0) || a.miss - b.miss,
      )[0];
    return best?.offset ?? quarter(pairs[i]?.stopped ?? 0);
  });
}

/**
 * What the server's clock is. A stamp is the local time of the Jellyfin process, which in the
 * official Docker image is UTC unless `TZ` is set, so the person's zone is only a guess. The
 * server's own `LastPlayedDate` is UTC, so for an item whose newest logged session is its last play,
 * the start or the end of that session (local) minus `LastPlayedDate` is the offset
 * (`pairOffsets` says which), give or take the time paused. The median of those over the items,
 * rounded to a quarter hour, is the server's offset. If the guessed zone has that very offset when those items
 * were played, the zone stays (so winter and summer time come out right), else the offset is used
 * as it is. With nothing to pair, the guess stands.
 */
export function serverClock(
  rows: PlaybackRow[],
  lastPlayedAt: (itemId: string) => number | null | undefined,
  guessZone: string | null,
  /** Zones to try before the common ones when the offset changes across the history (the instance's `TZ`). */
  tryZones: (string | null | undefined)[] = [],
): ServerClock {
  const newest = new Map<string, { asUtc: number; seconds: number }>();
  for (const r of rows) {
    const read = readStamp(r.stamp);
    if (!read || read.offsetMs !== null || !Number.isFinite(r.seconds) || r.seconds <= 0) continue;
    const before = newest.get(r.itemId);
    if (!before || read.asUtc > before.asUtc)
      newest.set(r.itemId, { asUtc: read.asUtc, seconds: r.seconds });
  }
  const found: { started: number; stopped: number; played: number }[] = [];
  for (const [itemId, n] of newest) {
    const played = lastPlayedAt(itemId);
    if (played === null || played === undefined || !Number.isFinite(played)) continue;
    const started = n.asUtc - played;
    found.push({ started, stopped: started + n.seconds * 1000, played });
  }
  const offsets = pairOffsets(found);
  const pairs = found
    .map((p, i) => ({ offset: offsets[i] ?? 0, played: p.played }))
    .filter((p) => Math.abs(p.offset) <= MAX_OFFSET_MS);
  const guess: ServerClock = { timeZone: guessZone, offsetMinutes: null };
  if (pairs.length === 0) return guess;
  const sorted = pairs.map((p) => p.offset).sort((a, b) => a - b);
  const offset = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
  const latest = Math.max(...pairs.filter((p) => p.offset === offset).map((p) => p.played));
  const zone = fittingZone(pairs, offset, [guessZone, ...tryZones]);
  if (zone) return { timeZone: zone, offsetMinutes: null };
  if (guessZone && zoneOffset(guessZone, latest) === offset) return guess;
  return { timeZone: null, offsetMinutes: offset / 60_000 || 0 };
}

/**
 * The viewings in a playback log, per item, newest first (the start of each). Sessions of one item
 * in time order add up while they are close together (`SESSION_GAP_MS`); a run that reaches
 * `watchedSeconds` is one viewing, dated by its first session, and closes (a rewatch starts a new
 * run). A run that never gets there is a partial watch and counts for nothing: the play count of
 * the server still gives the viewing, undated. No viewing lies after `now`.
 */
export function playsOf(
  rows: PlaybackRow[],
  runtimeMs: (itemId: string) => number | null | undefined,
  o: { timeZone: string | null; offsetMinutes?: number | null; now: number },
): Map<string, number[]> {
  const sessions = new Map<string, { at: number; ms: number }[]>();
  for (const r of rows) {
    const at = parseStamp(r.stamp, o.timeZone, o.offsetMinutes ?? null);
    if (at === null || !Number.isFinite(r.seconds) || r.seconds <= 0) continue;
    const list = sessions.get(r.itemId) ?? [];
    list.push({ at, ms: r.seconds * 1000 });
    sessions.set(r.itemId, list);
  }
  const out = new Map<string, number[]>();
  for (const [itemId, list] of sessions) {
    const need = watchedSeconds(runtimeMs(itemId)) * 1000;
    const found: number[] = [];
    let run: { start: number; played: number; end: number } | null = null;
    for (const s of [...list].sort((a, b) => a.at - b.at)) {
      if (run && run.played < need && s.at - run.end <= SESSION_GAP_MS) {
        run.played += s.ms;
        run.end = Math.max(run.end, s.at + s.ms);
        continue;
      }
      if (run && run.played >= need) found.push(run.start);
      run = { start: s.at, played: s.ms, end: s.at + s.ms };
    }
    if (run && run.played >= need) found.push(run.start);
    if (found.length) out.set(itemId, found.map((t) => Math.min(t, o.now)).reverse());
  }
  return out;
}
