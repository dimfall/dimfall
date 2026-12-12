// CSV export for statistics tables.
import { downloadFile } from "../../platform/index.ts";

const cell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  // A leading = + - @ would run as a formula in a spreadsheet: keep it text.
  const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** Rows as CSV text, quoted where needed. */
export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

/** Saves the rows as a CSV file through the platform's download. */
export function downloadCsv(name: string, header: string[], rows: (string | number | null)[][]) {
  downloadFile(`${name}.csv`, new Blob([toCsv(header, rows)], { type: "text/csv;charset=utf-8" }));
}
