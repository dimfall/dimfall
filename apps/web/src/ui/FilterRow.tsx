// The one row of controls above a list: what is chosen often stays in the row, the rest is in a
// sheet behind Filters, and what is on stands under the row.
import { SlidersHorizontal, X } from "lucide-react";
import { type ReactNode, type RefObject, useRef } from "react";
import { Button as AriaButton } from "react-aria-components";
import { m } from "../i18n.ts";
import { Button } from "./Button.tsx";
import { Sheet } from "./Sheet.tsx";

export interface FilterChip {
  id: string;
  label: string;
  onRemove: () => void;
}

const chipClass =
  "flex min-h-[var(--size-tap)] items-center gap-1.5 rounded-full t-label text-ink outline-hidden hover:text-accent focus-visible:outline-2 focus-visible:outline-accent";

export function FilterRow({
  start,
  chips = [],
  onFilters,
  onClear,
  end,
  second,
  filtersRef,
}: {
  /** What is used most, e.g. the type. */
  start?: ReactNode;
  chips?: FilterChip[];
  onFilters: () => void;
  onClear: () => void;
  /** At the far end, e.g. a sort menu. */
  end?: ReactNode;
  /** A second line of controls, above what is on. */
  second?: ReactNode;
  /** To send focus back to Filters from elsewhere. */
  filtersRef?: RefObject<HTMLButtonElement | null>;
}) {
  const count = chips.length;
  // The chip or Clear that was used goes away, so focus moves to Filters.
  const own = useRef<HTMLButtonElement>(null);
  const button = filtersRef ?? own;
  const then = (act: () => void) => () => {
    act();
    button.current?.focus();
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2 md:max-xl:gap-1.5">
        {start}
        <AriaButton
          ref={button}
          onPress={onFilters}
          aria-haspopup="dialog"
          aria-label={count ? m.filters_active({ count }) : m.filters_button()}
          className="flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised px-3 t-label text-ink outline-hidden xl:px-4 transition-transform duration-[var(--duration-instant)] pressed:scale-95 hover:bg-raised-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
          {m.filters_button()}
          {/* The space keeps the visible words inside the spoken name. */}{" "}
          {count > 0 && (
            <span aria-hidden="true" className="rounded-full bg-accent px-2 t-meta text-on-accent">
              {count}
            </span>
          )}
        </AriaButton>
        {end && <div className="ml-auto flex items-center gap-2">{end}</div>}
      </div>
      {second}
      {count > 0 && (
        <div className="flex flex-wrap items-center gap-x-4">
          {chips.map((c) => (
            <AriaButton
              key={c.id}
              onPress={then(c.onRemove)}
              aria-label={m.filters_remove({ name: c.label })}
              className={`fade-in ${chipClass}`}
            >
              {c.label}
              <X size={16} aria-hidden="true" />
            </AriaButton>
          ))}
          {count > 1 && (
            <AriaButton onPress={then(onClear)} className={`fade-in ${chipClass} text-ink-muted`}>
              {m.filters_clear()}
            </AriaButton>
          )}
        </div>
      )}
    </div>
  );
}

/** A choice in the sheet: its name on one side, its menu on the other. */
export function FilterLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span aria-hidden="true" className="t-label">
        {label}
      </span>
      {children}
    </div>
  );
}

export function FilterSheet({
  onClose,
  onClear,
  done,
  announce,
  children,
}: {
  onClose: () => void;
  /** Left out when nothing is on. */
  onClear?: (() => void) | undefined;
  /** The words on the closing button: how much is left to see. */
  done: string;
  /** Said politely when it changes: how much is left, once that is known. */
  announce?: string | undefined;
  children: ReactNode;
}) {
  const close = useRef<HTMLButtonElement>(null);
  return (
    <Sheet isOpen onOpenChange={(o) => !o && onClose()} title={m.filters_button()}>
      {children}
      {announce !== undefined && (
        <p role="status" className="sr-only">
          {announce}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {onClear ? (
          <Button
            variant="quiet"
            onPress={() => {
              onClear();
              close.current?.focus();
            }}
          >
            {m.filters_clear()}
          </Button>
        ) : (
          <span />
        )}
        <Button ref={close} onPress={onClose}>
          {done}
        </Button>
      </div>
    </Sheet>
  );
}
