import { EyeOff } from "lucide-react";
import { type ReactNode, useState } from "react";
import { m } from "../i18n.ts";

export interface SpoilerProps {
  /** Whether the content is spoiler-gated at all (shield on and not watched). */
  gated: boolean;
  /** What to say to people who cannot see the veil: what a tap reveals. */
  label: string;
  children: ReactNode;
  className?: string;
  /** Called once the content has been revealed. */
  onReveal?: () => void;
}

/**
 * The spoiler veil (design system): the text itself is shown blurred, exactly as long as it is,
 * with a small crossed-out eye before it; a tap brings it into focus. Two copies cross-fade, so
 * only opacity animates. Hidden content is removed from the accessibility tree until revealed,
 * so a screen reader never reads out a title the shield is hiding.
 */
export function Spoiler({ gated, label, children, className = "", onReveal }: SpoilerProps) {
  const [revealed, setRevealed] = useState(false);
  const hidden = gated && !revealed;
  if (!gated) return <span className={`min-w-0 ${className}`}>{children}</span>;
  const fade = "transition-opacity duration-[var(--duration-base)] ease-[var(--ease-standard)]";
  return (
    <span className={`inline-flex min-w-0 max-w-full items-center gap-1.5 ${className}`}>
      {hidden && <EyeOff size={14} aria-hidden="true" className="flex-none text-ink-muted" />}
      <span className="relative min-w-0">
        <span aria-hidden={hidden} className={`${fade} ${hidden ? "opacity-0" : "opacity-100"}`}>
          {children}
        </span>
        <span
          aria-hidden="true"
          data-veil
          className={`pointer-events-none absolute inset-0 select-none blur-[5px] ${fade} ${hidden ? "opacity-80" : "opacity-0"}`}
        >
          {children}
        </span>
        <button
          type="button"
          aria-label={label}
          title={m.spoiler_tap_to_reveal()}
          tabIndex={hidden ? 0 : -1}
          aria-hidden={!hidden}
          onClick={() => {
            setRevealed(true);
            onReveal?.();
          }}
          className={`absolute -inset-1 cursor-pointer rounded-md outline-hidden hover:bg-hover/60 focus-visible:outline-2 focus-visible:outline-accent ${hidden ? "" : "pointer-events-none"}`}
        />
      </span>
    </span>
  );
}
