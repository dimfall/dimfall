/** Small formatting helpers shared by the screens. */
import { m } from "./i18n.ts";

/** "S2E5" for season 2, episode 5. */
export const episodeCode = (season: number, number: number) => `S${season}E${number}`;

/** "16 Oct 2026" in the reader's language; null stays empty. */
export function formatDate(iso: string | null | undefined, locale?: string): string {
  if (!iso) return "";
  const dayOnly = iso.length === 10;
  const d = new Date(dayOnly ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    // A day without a time is that day everywhere, not the day noon UTC falls on here.
    ...(dayOnly ? { timeZone: "UTC" } : {}),
  }).format(d);
}

/** "in 3 days", "tomorrow", "2 days ago" from an ISO day. */
export function relativeDay(
  iso: string | null | undefined,
  today = new Date(),
  locale?: string,
): string {
  if (!iso) return "";
  const day = Date.parse(`${iso}T12:00:00Z`);
  const base = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  const diff = Math.round((day - base) / 86_400_000);
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(diff, "day");
}

/** How long ago, for recent things ("5 minutes ago", "yesterday"); the date after a week. */
export function agoLabel(iso: string, now = Date.now(), locale?: string): string {
  const s = Math.round((Date.parse(iso) - now) / 1000);
  const f = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (s > -60) return f.format(0, "second");
  if (s > -3600) return f.format(Math.round(s / 60), "minute");
  if (s > -86_400) return f.format(Math.round(s / 3600), "hour");
  if (s > -7 * 86_400) return f.format(Math.round(s / 86_400), "day");
  return formatDate(iso.slice(0, 10));
}

/** A runtime as "2 h 5 min" or "45 min" in the reader's language; empty when unknown. */
export const minutesLabel = (min: number | null | undefined) => {
  if (!min) return "";
  const h = Math.floor(min / 60);
  return h
    ? m.duration_hours_minutes({ hours: h, minutes: min % 60 })
    : m.duration_minutes({ minutes: min });
};

/** Today's date (YYYY-MM-DD) in a time zone; the device's own when none is set. */
export function todayIn(timeZone?: string | null, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || undefined,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Noon UTC of an ISO date, as the ISO timestamp the API takes for day-precision dates. */
export const dayToIso = (day: string) => `${day}T12:00:00.000Z`;

/**
 * The day a viewing belongs to: an exact time falls on a day in my time zone; a viewing known only
 * by its day (stored as noon UTC, `dayToIso`) is that day wherever I am.
 */
export const viewingDay = (watchedAt: string, precision: string, tz: string | null) =>
  precision === "exact" ? todayIn(tz, new Date(watchedAt)) : watchedAt.slice(0, 10);

const SHOW_STATE_LABEL: Record<string, () => string> = {
  returning: () => m.state_returning(),
  ended: () => m.state_ended(),
  cancelled: () => m.state_cancelled(),
  upcoming: () => m.state_upcoming(),
  released: () => m.state_released(),
};

/** "Returning", "Ended", … for the state of a show or film. */
export const showStateLabel = (state: string | undefined) =>
  state ? (SHOW_STATE_LABEL[state]?.() ?? "") : "";

/** "Today", "Tomorrow", "Yesterday", otherwise "Friday, 23 Oct": the heading of a calendar day. */
export function dayLabel(day: string, today: string, locale?: string): string {
  const diff = Math.round(
    (Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000,
  );
  if (diff === 0) return m.day_today();
  if (diff === 1) return m.day_tomorrow();
  if (diff === -1) return m.day_yesterday();
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(Date.parse(`${day}T12:00:00Z`));
}

/** The local time of an exact air time, 24-hour ("21:00"), in a time zone. */
export function timeLabel(ms: number, timeZone?: string | null, locale?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: timeZone || undefined,
    }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

/** Whether the person's own locale writes the day before the month (23/01) or after (01/23). */
export function localDayOrder(locale?: string): "dmy" | "mdy" {
  const parts = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "numeric",
    year: "numeric",
  }).formatToParts(new Date(Date.UTC(2000, 0, 2, 12)));
  const at = (t: string) => parts.findIndex((p) => p.type === t);
  return at("day") < at("month") ? "dmy" : "mdy";
}
