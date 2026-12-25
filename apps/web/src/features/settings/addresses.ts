// Where the addresses of the old Settings and Manage screens lead now.
import { redirect } from "@tanstack/react-router";

/** Section ids of the old Settings screen, to their page ("" is the list). */
const FROM_SETTINGS: Record<string, string> = {
  account: "account",
  viewing: "viewing",
  friends: "friends",
  notifications: "notifications",
  calendar: "calendar",
  import: "import",
  requests: "my-requests",
  admin: "",
  about: "about",
};

/** Section ids of the old Manage screen. `#friends` there was about everyone on the server. */
const FROM_MANAGE: Record<string, string> = {
  stats: "numbers",
  signup: "signing-up",
  legal: "legal",
  comments: "comments",
  reports: "reports",
  system: "system",
  accounts: "accounts",
  invitations: "accounts",
  server: "address",
  tmdb: "titles",
  "sign-in": "sign-in",
  friends: "accounts",
  media: "media-servers",
  requests: "requests",
  updates: "updates",
  backups: "backups",
};

export type OldAddress = { to: "/settings" } | { to: "/settings/$page"; params: { page: string } };

/** The new address for an old section, or null when the address is not an old one. */
export function oldAddress(path: "/settings" | "/manage", hash: string): OldAddress | null {
  const table = path === "/manage" ? FROM_MANAGE : FROM_SETTINGS;
  const page = Object.hasOwn(table, hash) ? table[hash] : undefined;
  if (page) return { to: "/settings/$page", params: { page } };
  if (path === "/manage" || page === "") return { to: "/settings" };
  return null;
}

/** For a route's `beforeLoad`: sends an old address to its new place, keeping the query. */
export function redirectOld(
  path: "/settings" | "/manage",
  location: { hash: string; search: unknown },
): void {
  const target = oldAddress(path, location.hash);
  if (!target) return;
  throw redirect({ ...target, search: location.search as never, replace: true });
}
