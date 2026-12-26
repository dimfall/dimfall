import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Radio, RadioGroup } from "react-aria-components";

/** The chosen look of a chip: neutral raised fill and ink text (amber is for the next action). */
export const chosenChip = "selected:border-ink-muted selected:bg-raised-2 selected:text-ink";

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: ReactNode }[];
  /** One joined control with a single outline (a view switch such as List / Grid), not chips. */
  joined?: boolean;
  /** Icons alone, with the words for screen readers. */
  iconOnly?: boolean;
  /** Less room around the words, to fit a row on a phone. */
  compact?: boolean;
  isDisabled?: boolean;
}

/**
 * A filter row (All / Series / Films): one chosen option. The chosen one has a raised fill, ink text and a
 * check (neutral: amber is for the next action and progress); the others have an outline, so they read as buttons and not as labels. The fill fades in
 * and the check scales in (motion tokens), and a press gives way a little.
 */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  joined = false,
  iconOnly = false,
  compact = false,
  isDisabled = false,
}: SegmentedProps<T>) {
  return (
    <RadioGroup
      aria-label={label}
      isDisabled={isDisabled}
      orientation="horizontal"
      value={value}
      onChange={(v) => onChange(v as T)}
      className={
        joined
          ? "flex overflow-hidden rounded-full border border-hairline bg-raised"
          : "flex flex-wrap gap-2"
      }
    >
      {options.map((o) => (
        <Radio
          key={o.value}
          value={o.value}
          className={`relative isolate flex min-h-[var(--size-tap)] cursor-pointer items-center gap-1.5 overflow-hidden rounded-full ${joined ? "border-0" : "border border-hairline bg-raised"} ${iconOnly ? "min-w-[var(--size-tap)] justify-center px-3" : compact ? "px-3 md:px-2.5 xl:px-4" : "px-4"} t-label text-ink-muted outline-hidden transition-transform duration-[var(--duration-instant)] hover:text-ink ${joined ? "" : "hover:border-ink-muted"} pressed:scale-95 data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-accent selected:text-ink ${joined ? "selected:ring-1 selected:ring-ink-muted selected:ring-inset" : "selected:border-ink-muted"}`}
        >
          {({ isSelected }) => (
            <>
              {/* The fill is a layer that fades in; the check scales in beside the word. */}
              <span
                aria-hidden="true"
                className={`absolute inset-0 -z-10 bg-raised-2 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-enter)] ${isSelected ? "opacity-100" : "opacity-0"}`}
              />
              {o.icon ??
                (isSelected && (
                  <Check size={16} strokeWidth={2.5} aria-hidden="true" className="icon-in" />
                ))}
              {iconOnly ? <span className="sr-only">{o.label}</span> : o.label}
            </>
          )}
        </Radio>
      ))}
    </RadioGroup>
  );
}
