import { type RefObject, useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "../platform/index.ts";
import { duration, ease, spring } from "./motion-tokens.ts";
import { type RunningSpring, runSpring } from "./spring.ts";

const curve = (c: readonly number[]) => `cubic-bezier(${c.join(", ")})`;

/**
 * The spring each element is riding, so a new change can start from where it is now and with the
 * speed it has (no jump).
 */
const running = new WeakMap<HTMLElement, RunningSpring>();

/** More new elements than this at once is a list loading, not a list changing. */
const MAX_ENTERING = 6;

/** Where each marked child is laid out (`offsetTop`, so a running transform does not count). */
function positions(root: HTMLElement) {
  const at = new Map<string, number>();
  for (const el of root.querySelectorAll<HTMLElement>(":scope > [data-flip]")) {
    at.set(el.dataset.flip as string, el.offsetTop);
  }
  return at;
}

/**
 * Measurements waiting for a quiet moment, all taken in one go: the first read lays the page out
 * once, the others then cost nothing. Taken one by one, every list on a screen would lay it out
 * again after every render while the screen is still loading.
 */
const waiting = new Set<() => void>();
function whenQuiet(measure: () => void) {
  waiting.add(measure);
  if (waiting.size > 1) return;
  const run = () => {
    const all = [...waiting];
    waiting.clear();
    for (const m of all) m();
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 500 });
  else setTimeout(run, 200);
}

/** The keys of every marked element below the root, in order: what the lists hold. */
function shapeOf(root: HTMLElement) {
  let keys = "";
  for (const el of root.querySelectorAll<HTMLElement>("[data-flip]")) {
    keys += `${el.dataset.flip}\n`;
  }
  return keys;
}

/**
 * Lists that change without jumping (motion.json `listChange`): the children of `ref` marked with
 * `data-flip="<key>"` are measured after every render; one that moved since the last render is
 * played from where it was to where it is (FLIP, transform only, riding `spring.gentle`), and one
 * that is new enters from 8px below (base, enter). Positions are layout positions (`offsetTop`; the
 * root must be `relative` so it is the offset parent), so the screen's own entrance or a move
 * still running never counts as a move; an interrupted move carries on from where the element is on
 * screen and at its speed. The Web Animations API, not the Motion library, so it costs nothing on the first
 * screen. With reduced motion nothing moves; a new element only fades in.
 *
 * Reading positions in the middle of a render forces a layout, so that happens only when a list
 * itself changed (the keys below the root differ). After any other render (the first, a refetch
 * with the same items, a progress bar) the positions are read at the next quiet moment, together
 * with every other list's.
 */
export function useFlip(ref: RefObject<HTMLElement | null>) {
  const last = useRef<Map<string, number> | null>(null);
  const shape = useRef<string | null>(null);
  const pending = useRef(false);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || typeof root.animate !== "function") return;
    const measureLater = () => {
      if (pending.current) return;
      pending.current = true;
      whenQuiet(() => {
        pending.current = false;
        if (ref.current) last.current = positions(ref.current);
      });
    };
    const keys = shapeOf(root);
    if (!last.current || keys === shape.current) {
      shape.current = keys;
      measureLater();
      return;
    }
    shape.current = keys;
    const before = last.current;
    const children = root.querySelectorAll<HTMLElement>(":scope > [data-flip]");
    // A list that fills in at once (the first answer after the skeleton, a filter) is a load, not
    // a change: the screen's own entrance covers it, and a hundred rows each animating would cost
    // the first frames on a slow phone.
    let added = 0;
    for (const el of children) if (!before.has(el.dataset.flip as string)) added++;
    if (before.size === 0 || added > MAX_ENTERING) {
      measureLater();
      return;
    }
    const still = prefersReducedMotion();
    const now = new Map<string, number>();
    for (const el of children) {
      const key = el.dataset.flip as string;
      const top = el.offsetTop;
      now.set(key, top);
      const was = before.get(key);
      if (was === undefined) {
        el.animate(
          still
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: "translateY(8px)" },
                { opacity: 1, transform: "none" },
              ],
          { duration: duration.base * 1000, easing: curve(ease.enter) },
        );
        continue;
      }
      if (still) continue;
      // Where it shows now: its old layout position plus whatever its last move still adds, and
      // the speed that move has, so a second change continues instead of jumping.
      const prev = running.get(el);
      const shift = prev ? prev.value : 0;
      const velocity = prev ? prev.velocity : 0;
      prev?.stop();
      const from = was + shift - top;
      if (Math.abs(from) <= 1 && Math.abs(velocity) < 10) {
        el.style.transform = "";
        running.delete(el);
        continue;
      }
      running.set(
        el,
        runSpring({
          from,
          to: 0,
          velocity,
          config: spring.gentle,
          onUpdate: (y) => {
            el.style.transform = y ? `translateY(${y}px)` : "";
          },
          onDone: () => running.delete(el),
        }),
      );
    }
    last.current = now;
  });
}
