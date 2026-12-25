// A rail that changes without jumping: what leaves fades, then the rest slides into its place.
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../platform/index.ts";
import { duration, ease } from "./motion-tokens.ts";

/** More leaving at once than this is another list, which is simply shown. */
const MOST = 3;

const cards = (list: HTMLElement | null) =>
  list?.querySelectorAll<HTMLElement>(":scope > [data-flip]") ?? [];
const names = (items: { key: string }[]) => items.map((i) => i.key).join("\n");

export function useRailChange<T extends { key: string }>(
  items: T[],
  list: RefObject<HTMLElement | null>,
) {
  const [kept, setKept] = useState(items);
  const [touched, setTouched] = useState(false);
  const from = useRef<Map<string, number> | null>(null);
  const now = new Set(items.map((i) => i.key));
  const gone = kept.filter((i) => !now.has(i.key)).length;
  // Without the animation API (tests, very old browsers) the new list shows at once.
  const fading = gone > 0 && gone <= MOST && typeof Element.prototype.animate === "function";
  if (!fading && names(kept) !== names(items)) setKept(items);

  useEffect(() => {
    // Not while a finger is on the rail: nothing moves under it.
    if (!fading || touched) return;
    const timer = setTimeout(() => {
      from.current = new Map(
        [...cards(list.current)].map((el) => [el.dataset.flip as string, el.offsetLeft]),
      );
      setKept(items);
    }, duration.fast * 1000);
    return () => clearTimeout(timer);
  }, [fading, touched, items, list]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the kept list is swapped.
  useLayoutEffect(() => {
    const before = from.current;
    from.current = null;
    if (!before || prefersReducedMotion()) return;
    for (const el of cards(list.current)) {
      const was = before.get(el.dataset.flip as string);
      const by = was === undefined ? 0 : was - el.offsetLeft;
      if (!by) continue;
      el.animate([{ transform: `translateX(${by}px)` }, { transform: "none" }], {
        duration: duration.base * 1000,
        easing: `cubic-bezier(${ease.standard.join(", ")})`,
      });
    }
  }, [kept, list]);

  return {
    shown: fading ? kept : items,
    leaving: (key: string) => fading && !touched && !now.has(key),
    hold: {
      onTouchStart: () => setTouched(true),
      onTouchEnd: () => setTouched(false),
      onTouchCancel: () => setTouched(false),
    },
  };
}
