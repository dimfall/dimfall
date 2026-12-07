import { useEffect, useState } from "react";
import { prefersReducedMotion } from "../platform/index.ts";
import { duration, ease } from "./motion-tokens.ts";

/**
 * A motion token's cubic-bezier as a function of progress (0 to 1), for what CSS cannot animate
 * by itself, such as a number counting up. Newton's method on x, then y at that t.
 */
export function bezier([x1, y1, x2, y2]: readonly number[]): (p: number) => number {
  const a = (a1: number, a2: number) => 1 - 3 * a2 + 3 * a1;
  const b = (a1: number, a2: number) => 3 * a2 - 6 * a1;
  const c = (a1: number) => 3 * a1;
  const at = (t: number, a1: number, a2: number) => ((a(a1, a2) * t + b(a1, a2)) * t + c(a1)) * t;
  const slope = (t: number, a1: number, a2: number) =>
    3 * a(a1, a2) * t * t + 2 * b(a1, a2) * t + c(a1);
  return (p) => {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    let t = p;
    for (let i = 0; i < 8; i++) {
      const s = slope(t, x1 ?? 0, x2 ?? 1);
      if (Math.abs(s) < 1e-6) break;
      t -= (at(t, x1 ?? 0, x2 ?? 1) - p) / s;
    }
    return at(Math.min(1, Math.max(0, t)), y1 ?? 0, y2 ?? 1);
  };
}

const enter = bezier(ease.enter);

/**
 * A motion token's spring as a CSS easing: the spring is simulated (mass 1) until it settles, and
 * sampled into `linear()` with the time it takes. Lets plain CSS transitions spring where the
 * Motion library is not loaded (the sheet's release).
 */
export function springEasing(s: { stiffness: number; damping: number }): {
  easing: string;
  ms: number;
} {
  const dt = 1 / 120;
  let x = 0;
  let v = 0;
  const points: number[] = [];
  let t = 0;
  for (; t < 2; t += dt) {
    const a = s.stiffness * (1 - x) - s.damping * v;
    v += a * dt;
    x += v * dt;
    points.push(x);
    if (t > 0.05 && Math.abs(1 - x) < 0.001 && Math.abs(v) < 0.01) break;
  }
  const step = Math.max(1, Math.floor(points.length / 40));
  const kept = points.filter((_, i) => i % step === 0);
  kept.push(1);
  return {
    easing: `linear(0, ${kept.map((p) => Number(p.toFixed(4))).join(", ")})`,
    ms: Math.round(t * 1000),
  };
}

/**
 * A number that counts up from zero to `to` over `duration.celebrate` with the enter curve
 * (statistics on their first view). With `run` false, or reduced motion, it is `to` at once.
 */
export function useCountUp(to: number, run: boolean): number {
  const [value, setValue] = useState(run ? 0 : to);
  useEffect(() => {
    // A tab in the background gets no animation frames: show the number itself, not a zero.
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    if (!run || hidden || prefersReducedMotion() || typeof requestAnimationFrame === "undefined") {
      setValue(to);
      return;
    }
    const total = duration.celebrate * 1000;
    let start: number | null = null;
    let frame = requestAnimationFrame(function step(now) {
      start ??= now;
      const p = Math.min(1, (now - start) / total);
      setValue(Math.round(to * enter(p)));
      if (p < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [to, run]);
  return value;
}
