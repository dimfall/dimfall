import { ChevronDown } from "lucide-react";
import type { ReactNode, SelectHTMLAttributes } from "react";

/**
 * A compact choice in a toolbar (sort, filters): the native select, so a phone shows its own
 * picker, dressed as a pill with our chevron. `active` marks a filter that narrows the list, so it
 * is clear at a glance why fewer titles show.
 */
export function PillSelect({
  active = false,
  quiet = false,
  icon,
  className = "",
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  active?: boolean;
  /** No fill until pointed at, for a tight toolbar. */
  quiet?: boolean;
  /** Shown instead of the chosen words, when there is room for an icon only. */
  icon?: ReactNode;
}) {
  if (icon) {
    return (
      <span className={`relative inline-flex ${className}`}>
        <select
          {...props}
          className="size-[var(--size-tap)] cursor-pointer appearance-none rounded-full bg-transparent text-transparent outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&>option]:text-ink [&>option]:bg-raised-2"
        >
          {children}
        </select>
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-ink-muted">
          {icon}
        </span>
      </span>
    );
  }
  return (
    <span className={`relative inline-flex max-w-full ${className}`}>
      <select
        {...props}
        className={`min-h-[var(--size-tap)] max-w-full cursor-pointer appearance-none truncate rounded-full border py-0 pr-10 pl-4 t-label outline-hidden hover:border-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "border-ink-muted bg-raised-2 text-ink" : quiet ? "border-transparent bg-transparent text-ink-muted hover:text-ink" : "border-transparent bg-raised text-ink"}`}
      >
        {children}
      </select>
      <ChevronDown
        size={16}
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 ${active ? "text-ink" : "text-ink-muted"}`}
      />
    </span>
  );
}
