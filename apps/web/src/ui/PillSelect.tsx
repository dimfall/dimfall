import { ChevronDown } from "lucide-react";
import type { SelectHTMLAttributes } from "react";

/**
 * A compact choice in a toolbar (sort, filters): the native select, so a phone shows its own
 * picker, dressed as a pill with our chevron. `active` marks a filter that narrows the list, so it
 * is clear at a glance why fewer titles show.
 */
export function PillSelect({
  active = false,
  className = "",
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { active?: boolean }) {
  return (
    <span className={`relative inline-flex max-w-full ${className}`}>
      <select
        {...props}
        className={`min-h-[var(--size-tap)] max-w-full cursor-pointer appearance-none truncate rounded-full border py-0 pr-10 pl-4 t-label outline-hidden hover:border-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "border-accent bg-raised text-accent" : "border-transparent bg-raised text-ink"}`}
      >
        {children}
      </select>
      <ChevronDown
        size={16}
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 ${active ? "text-accent" : "text-ink-muted"}`}
      />
    </span>
  );
}
