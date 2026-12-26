import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { m } from "../../i18n.ts";

/** The screens people arrive at from the tab bar or the sidebar: no back button there. */
const ROOTS = new Set(["/", "/calendar", "/discover", "/library", "/profile", "/notifications"]);

/**
 * "Back" on every screen that is not one of the main ones (a title, a person, statistics, About,
 * the import, a list). It goes back in the history; when there is none to go back to (a link
 * opened in a new tab, an installed app started on this page) it goes to Up Next.
 */
export function BackButton() {
  const router = useRouter();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  // A settings page has its own way back to the list.
  if (ROOTS.has(path) || path.startsWith("/settings/")) return null;
  return (
    // Not beside the settings list, where there is nothing to step back out of.
    <div className="mb-4 lg:mb-6 [main:has([data-list-beside])_&]:hidden">
      <button
        type="button"
        onClick={() => {
          if (router.history.canGoBack()) router.history.back();
          else void navigate({ to: "/" });
        }}
        className="back-button -ml-3 inline-flex min-h-[var(--size-tap)] items-center gap-1 rounded-full pl-2 pr-4 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        <ChevronLeft size={20} aria-hidden="true" />
        {m.nav_back()}
      </button>
    </div>
  );
}
