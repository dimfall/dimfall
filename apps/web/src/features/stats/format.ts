// Number and duration formatting for statistics.
import { m } from "../../i18n.ts";

const numbers = new Intl.NumberFormat();
/** A count with the locale's digit grouping ("12,345"). */
export const count = (n: number) => numbers.format(n);

/** "128 h" for a long time, "45 min" for a short one. */
export function duration(minutes: number): string {
  return minutes >= 120
    ? m.stats_hours({ hours: Math.round(minutes / 60) })
    : m.stats_minutes({ minutes });
}

/** A month as "Oct". */
export function monthName(month: string) {
  const d = new Date(`${month}-01T12:00:00Z`);
  return new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" }).format(d);
}
