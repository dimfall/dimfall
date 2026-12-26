import { Link } from "@tanstack/react-router";
import { problemCode } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { useSession } from "../tracking/queries.ts";

/** Whether I run this server: then "ask the person who runs it" means me. */
export function useIsAdmin(): boolean {
  const session = useSession();
  const role = (session.data?.user as { role?: string } | undefined)?.role ?? "";
  return role.split(",").includes("admin");
}

/**
 * What to say when there is no usable TMDB key: to the admin, that it is theirs to add; to anyone
 * else, to ask the admin. `what` is the feature: search, Discover or the welcome picks.
 */
export function useNeedsKey(what: "search" | "discover" | "welcome"): string {
  const admin = useIsAdmin();
  if (admin) {
    return what === "search"
      ? m.search_needs_key_admin()
      : what === "discover"
        ? m.discover_needs_key_admin()
        : m.welcome_needs_key_admin();
  }
  return what === "search"
    ? m.search_needs_key()
    : what === "discover"
      ? m.discover_needs_key()
      : m.welcome_needs_key();
}

/**
 * Under "search needs a TMDB key": the admin, who can fix it, gets a way straight to the place
 * where the key is set. Everyone else keeps "ask the person who runs this server".
 */
export function KeyHint({ error }: { error: unknown }) {
  const admin = useIsAdmin();
  if (problemCode(error) !== "tmdb_key_unusable" || !admin) return null;
  return (
    <Link
      to="/settings/$page"
      params={{ page: "titles" }}
      className="inline-flex min-h-[var(--size-tap)] items-center t-label text-accent outline-hidden hover:underline focus-visible:underline"
    >
      {m.key_hint_admin()}
    </Link>
  );
}
