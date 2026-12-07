import { Check } from "lucide-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";
import { prefersReducedMotion, tick } from "../platform/index.ts";

/** Past this share of the row's width (or this many pixels, whichever is less) a swipe marks. */
const SHARE = 0.35;
const MAX_PX = 140;
/** Movement before the gesture decides between a swipe and a scroll. */
const SLOP = 8;

/**
 * Swipe right to mark (the phone's quickest way): the row follows the finger over a gold
 * layer with a check, and past the threshold it slides out and marks; short of it, it springs
 * back. Touch and pen only: with a mouse the button does the work, and every row keeps its button
 * for keyboards and screen readers. Only transform and opacity move.
 */
export function SwipeToMark({
  onMark,
  label,
  disabled = false,
  className = "",
  children,
}: {
  onMark: () => void;
  /** Shown on the gold layer, e.g. "Watched". */
  label: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; id: number; swipe: boolean | null } | null>(null);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const passed = useRef(false);

  const threshold = () => Math.min(MAX_PX, (row.current?.offsetWidth || 300) * SHARE);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.pointerType === "mouse" || !e.isPrimary) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, swipe: null };
    passed.current = false;
  };

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (s.swipe === null) {
      if (Math.abs(mx) < SLOP && Math.abs(my) < SLOP) return;
      // Mostly sideways and to the right is a swipe; anything else is the page scrolling.
      s.swipe = mx > 0 && Math.abs(mx) > Math.abs(my) * 1.2;
      if (!s.swipe) {
        start.current = null;
        return;
      }
      row.current?.setPointerCapture?.(e.pointerId);
      setDragging(true);
    }
    const x = Math.max(0, mx);
    const over = x >= threshold();
    if (over !== passed.current) {
      passed.current = over;
      if (over) tick();
    }
    setDx(x);
  };

  const up = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    start.current = null;
    if (!s?.swipe || s.id !== e.pointerId) return;
    setDragging(false);
    if (dx >= threshold()) {
      setDx(row.current?.offsetWidth ?? dx);
      onMark();
    } else {
      setDx(0);
    }
  };

  const reduce = prefersReducedMotion();
  const progress = Math.min(1, dx / threshold());

  return (
    <div className="relative overflow-hidden rounded-lg">
      <div
        aria-hidden="true"
        className="absolute inset-0 flex items-center gap-2 rounded-lg bg-accent pl-5 t-label text-on-accent"
        style={{ opacity: dx > 0 ? 0.35 + 0.65 * progress : 0 }}
      >
        <Check
          size={22}
          strokeWidth={2.5}
          style={{ transform: `scale(${0.7 + 0.3 * progress})` }}
        />
        {label}
      </div>
      <div
        ref={row}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className={`relative touch-pan-y ${dx > 0 ? "bg-ground" : ""} ${className}`}
        style={{
          transform: dx ? `translateX(${dx}px)` : undefined,
          transition:
            dragging || reduce ? "none" : "transform var(--duration-base) var(--ease-standard)",
        }}
      >
        {children}
      </div>
    </div>
  );
}
