import { useLayoutEffect, useRef, useState } from "react";
import { Radio, RadioGroup } from "react-aria-components";

export interface TabSwitchProps<T extends string> {
  label: string;
  value: T;
  onChange: (v: T) => void;
  /** A count above zero shows as a badge on its word, read out as `countLabel`. */
  options: { value: T; label: string; count?: number; countLabel?: string }[];
}

/**
 * The line's own width in pixels, stretched to the word's. Not 1 px: a screen at 125% draws that as one
 * whole pixel, and the stretched line then ends a fifth too early.
 */
const LINE = 96;

/**
 * Two or three views of one page (Titles / Watched): words on a hairline, with the accent line
 * sliding under the chosen one. The line moves by transform only (motion tokens), so it is
 * instant with reduced motion; it is a radio group to assistive technology.
 */
export function TabSwitch<T extends string>({
  label,
  value,
  onChange,
  options,
}: TabSwitchProps<T>) {
  const group = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<{ x: number; w: number } | null>(null);
  // A badge or a tab coming or going moves the words.
  const shape = options.map((o) => `${o.value}:${o.count ?? 0}`).join();

  useLayoutEffect(() => {
    const root = group.current;
    const on = root?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`);
    if (!root || !on) return;
    // `shape` is here for the effect to run again when the words move.
    void shape;
    const measure = () => setLine({ x: on.offsetLeft, w: on.offsetWidth });
    measure();
    // Older browsers (and tests) without it keep the first measurement.
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    // The words too: one gets wider when the font arrives, and the row itself does not.
    for (const word of root.querySelectorAll("[data-tab]")) ro.observe(word);
    return () => ro.disconnect();
  }, [value, shape]);

  return (
    <RadioGroup
      ref={group}
      aria-label={label}
      orientation="horizontal"
      value={value}
      onChange={(v) => onChange(v as T)}
      className="relative flex gap-6 border-b border-hairline"
    >
      {options.map((o) => (
        <Radio
          key={o.value}
          value={o.value}
          data-tab={o.value}
          className="relative -mb-px flex min-h-[var(--size-tap)] cursor-pointer items-center t-label text-ink-muted rounded-sm outline-hidden hover:text-ink data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-accent selected:text-ink"
        >
          {o.label}
          {!!o.count && (
            <>
              <span
                aria-hidden="true"
                className="ml-2 rounded-full bg-accent px-2 t-meta text-on-accent"
              >
                {o.count}
              </span>
              <span className="sr-only">, {o.countLabel}</span>
            </>
          )}
        </Radio>
      ))}
      {line && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[-1px] left-0 h-0.5 origin-left rounded-full bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
          style={{
            width: LINE,
            transform: `translateX(${line.x}px) scaleX(${line.w / LINE})`,
          }}
        />
      )}
    </RadioGroup>
  );
}
