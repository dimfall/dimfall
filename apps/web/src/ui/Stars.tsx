import { Star } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { m } from "../i18n.ts";
import { tick } from "../platform/index.ts";
import { pop } from "./pop.ts";

/** The half star under a finger: 0.5 to 5 across the width, clamped (2026-10-07). */
export function starsFromPosition(x: number, width: number): number {
  if (width <= 0) return 0.5;
  const fraction = Math.min(1, Math.max(0, x / width));
  return Math.max(0.5, Math.ceil(fraction * 10) / 2);
}

const spoken = (v: number | null) =>
  v === null ? m.stars_not_rated() : m.stars_value({ value: v });

export interface StarsProps {
  label: string;
  value: number | null;
  /** Without it the stars are shown, not edited. */
  onChange?: (v: number | null) => void;
  /** Icon size in px. */
  size?: number;
}

/**
 * Five stars with half steps. Touch and mouse: tap a star, or drag along them and the
 * stars fill as the finger moves, with a light tick for every half step; tapping the stars you
 * already gave clears them. A mouse over them shows what a click would give, softer than a real
 * rating. Keyboard: arrows move by half a star, End is five, Delete clears.
 * The fill is set directly while dragging (direct manipulation); the star under the finger
 * gives a small spring pop (spring.snappy) at each half step, next to the haptic tick.
 */
export function Stars({ label, value, onChange, size = 28 }: StarsProps) {
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  // The half star just clicked: no preview there until the mouse moves on, so the result shows.
  const clicked = useRef<number | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  const start = useRef<{ at: number; value: number; moved: boolean } | null>(null);
  const preview = drag === null && hover !== null;
  const shown = drag ?? hover ?? value ?? 0;
  const width = size * 5 + 4 * 4;

  // A push from the finger: the star swells a little and springs back (both rows at once).
  const popStar = (v: number) => {
    if (v <= 0) return;
    for (const el of root.current?.querySelectorAll<HTMLElement>(
      `[data-star="${Math.ceil(v) - 1}"]`,
    ) ?? []) {
      pop(el, { velocity: 3.2 });
    }
  };

  const row = (filled: boolean) => (
    <span className="flex gap-1" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} data-star={i} className="flex">
          <Star
            size={size}
            strokeWidth={1.75}
            className={filled ? "fill-accent text-accent" : "text-ink-muted"}
          />
        </span>
      ))}
    </span>
  );

  const body = (
    <>
      {row(false)}
      <span
        className={`absolute inset-y-0 left-0 overflow-hidden ${preview ? "opacity-60" : ""}`}
        style={{ width: `${(shown / 5) * 100}%` }}
      >
        <span className="block" style={{ width }}>
          {row(true)}
        </span>
      </span>
    </>
  );

  if (!onChange) {
    return (
      <span
        role="img"
        aria-label={spoken(value)}
        title={label}
        className="relative inline-flex"
        style={{ width }}
      >
        {body}
      </span>
    );
  }

  const at = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return starsFromPosition(e.clientX - box.left, box.width);
  };

  const key = (e: KeyboardEvent<HTMLElement>) => {
    const cur = value ?? 0;
    let next: number | null | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(5, cur + 0.5);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = cur <= 0.5 ? null : cur - 0.5;
    else if (e.key === "Home") next = 0.5;
    else if (e.key === "End") next = 5;
    else if (e.key === "Delete" || e.key === "Backspace") next = null;
    if (next === undefined) return;
    e.preventDefault();
    if (next !== value) {
      tick();
      popStar(next ?? 0);
      onChange(next);
    }
  };

  return (
    <span
      ref={root}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={5}
      aria-valuenow={value ?? 0}
      aria-valuetext={spoken(value)}
      onKeyDown={key}
      onPointerDown={(e) => {
        const v = at(e);
        start.current = { at: e.clientX, value: v, moved: false };
        setDrag(v);
        tick();
        popStar(v);
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
          // Not every browser captures; the stars still follow while the pointer is over them.
        }
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) {
          if (e.pointerType !== "mouse") return;
          const over = at(e);
          if (over === clicked.current) return;
          clicked.current = null;
          setHover(over);
          return;
        }
        const v = at(e);
        if (v !== s.value) {
          s.value = v;
          s.moved = true;
          tick();
          popStar(v);
          setDrag(v);
        }
      }}
      onPointerUp={(e) => {
        const s = start.current;
        start.current = null;
        setDrag(null);
        if (!s) return;
        const v = s.moved ? s.value : at(e);
        clicked.current = v;
        setHover(null);
        onChange(!s.moved && v === value ? null : v);
      }}
      onPointerLeave={() => {
        clicked.current = null;
        setHover(null);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDrag(null);
        setHover(null);
      }}
      className="relative inline-flex cursor-pointer touch-none select-none rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      style={{ width, minHeight: Math.max(size, 44) }}
    >
      {body}
    </span>
  );
}
