// The reason codes for reporting a comment, and their words.
import { m } from "../../i18n.ts";

/** The reasons a comment can be reported for. */
export const REASONS = ["spam", "abuse", "spoiler", "illegal", "other"] as const;
/** One of the report reasons. */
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
