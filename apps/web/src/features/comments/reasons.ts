import { m } from "../../i18n.ts";

export const REASONS = ["spam", "abuse", "spoiler", "illegal", "other"] as const;
export type Reason = (typeof REASONS)[number];

/** The words for a report or moderation reason code (ADR 0022). */
export function reasonLabel(code: string): string {
  switch (code) {
    case "spam":
      return m.reason_spam();
    case "abuse":
      return m.reason_abuse();
    case "spoiler":
      return m.reason_spoiler();
    case "illegal":
      return m.reason_illegal();
    default:
      return m.reason_other();
  }
}
