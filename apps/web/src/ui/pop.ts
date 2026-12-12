import { type RefObject, useEffect, useRef } from "react";
import { prefersReducedMotion } from "../platform/index.ts";
import { spring } from "./motion-tokens.ts";
import { runSpring } from "./spring.ts";

const popping = new WeakMap<HTMLElement, () => void>();

/**
 * A small push on a spring (motion pass): the element scales from `from` to 1, with a kick of
 * `velocity` (scale per second), then rests. Returns a stop function; a second pop on the same
 * element catches the first where it is. Does nothing with reduced motion.
 */
export function pop(
  el: HTMLElement | null | undefined,
  o: { from?: number; velocity?: number; config?: { stiffness: number; damping: number } } = {},
): void {
  if (!el || prefersReducedMotion()) return;
  popping.get(el)?.();
  const sp = runSpring({
    from: o.from ?? 1,
    to: 1,
    velocity: o.velocity ?? 0,
    config: o.config ?? spring.snappy,
    rest: 0.001,
    onUpdate: (s) => {
      el.style.transform = s === 1 ? "" : `scale(${s})`;
    },
    onDone: () => popping.delete(el),
  });
  popping.set(el, sp.stop);
}

/**
 * The chosen reaction springs from the press (`spring.bouncy`): when `chosen` changes to a value,
 * the element marked `data-pop` inside `ref` pops. The first render never pops.
 */
export function useChosenPop(
  ref: RefObject<HTMLElement | null>,
  chosen: string | null | undefined,
) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!chosen) return;
    pop(ref.current?.querySelector<HTMLElement>("[data-pop]"), {
      from: 0.9,
      velocity: 9,
      config: spring.bouncy,
    });
  }, [chosen, ref]);
}
