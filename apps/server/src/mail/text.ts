import { PRODUCT_NAME } from "@dimfall/core";

/**
 * The words in account e-mails. The server writes them; English, like the app (engineering §6).
 * Plain text: it reads everywhere and is less likely to be taken for spam.
 */

/** The e-mail with the link to confirm an address. */
export const verifyMail = (to: string, url: string) => ({
  to,
  subject: `Confirm your e-mail address for ${PRODUCT_NAME}`,
  text: `Welcome to ${PRODUCT_NAME}.\n\nConfirm your e-mail address with this link:\n${url}\n\nIf you did not sign up, ignore this mail; nothing happens without the link.\n`,
});

/** The e-mail with the link to reset a password. */
export const resetMail = (to: string, url: string) => ({
  to,
  subject: `Reset your ${PRODUCT_NAME} password`,
  text: `Someone asked to reset the password of your ${PRODUCT_NAME} account.\n\nChoose a new password with this link (valid for one hour):\n${url}\n\nIf it was not you, ignore this mail; your password stays as it is.\n`,
});

const ACTIONS: Record<string, string> = {
  hide: "hid",
  remove: "removed",
  warn: "has a warning about",
  ban: "stopped you from writing public comments because of",
};
const REASONS: Record<string, string> = {
  spam: "spam",
  abuse: "abuse or insults",
  spoiler: "a spoiler without the mark",
  illegal: "illegal content",
  other: "something else",
};

/**
 * The statement of reasons for a moderator's action on a public comment (ADR 0022 §5): what was
 * done, why, and how to object. No text of the comment: the person can read it in the app.
 */
export const moderationMail = (
  to: string,
  action: string,
  title: string,
  reason: string,
  contact: string | null,
) => {
  const object = `If you think this was a mistake, you can object by replying to this address${contact ? ` or writing to ${contact}` : ""}.`;
  const next =
    action === "warn" ? "Nothing was changed, but please keep the rules in mind." : object;
  return {
    to,
    subject: `About your comment on ${title}`,
    text: `A moderator of ${PRODUCT_NAME} ${ACTIONS[action] ?? "acted on"} your comment on ${title}.

Reason: ${REASONS[reason] ?? reason}.

${next}
`,
  };
};

/** The exact moment, in the person's own time zone: a bare date would be a day off for some. */
const when = (due: Date, zone: string) => {
  try {
    return `${new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: zone }).format(due)} (${zone})`;
  } catch {
    return `${due.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  }
};

/** The e-mail that confirms a deletion is scheduled, and says when it happens. */
export const deletionMail = (to: string, due: Date, days: number, zone = "UTC") => ({
  to,
  subject: `Your ${PRODUCT_NAME} account will be deleted`,
  text: `You asked to delete your ${PRODUCT_NAME} account.\n\nIt and everything in it will be erased on ${when(due, zone)}, ${days} days from now. Until then nothing is lost: sign in again before that moment and the deletion is cancelled.\n\nIf you did not ask for this, sign in now and change your password.\n`,
});
