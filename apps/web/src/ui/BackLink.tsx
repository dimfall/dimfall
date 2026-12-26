// The way back from a screen within a tab: a chevron and where it goes.
import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import type { DiscoverSearch } from "../features/browse/discoverSearch.ts";

export function BackLink({
  search,
  label,
  children,
}: {
  search: DiscoverSearch;
  /** A fuller spoken name; it holds the visible words. */
  label?: string;
  children: ReactNode;
}) {
  return (
    <Link
      to="/discover"
      search={search}
      aria-label={label}
      className="-ml-2 inline-flex min-h-[var(--size-tap)] items-center gap-1 rounded-full pr-4 pl-2 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
    >
      <ChevronLeft size={20} aria-hidden="true" />
      {children}
    </Link>
  );
}
