import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { m } from "../i18n.ts";
import { haptic, prefersReducedMotion } from "../platform/index.ts";
import { spring } from "./motion-tokens.ts";
import { Poster } from "./Poster.tsx";
import { Stars } from "./Stars.tsx";
import { runSpring } from "./spring.ts";

const SHOW_MS = 3600;
const SHOW_WITH_RATING_MS = 9000;
/** Fourteen dots in the four heat tints (and the accent), each at its own angle and distance. */
const DOTS = Array.from({ length: 14 }, (_, i) => i);
const TINTS = ["var(--c-heat-1)", "var(--c-heat-2)", "var(--c-heat-3)", "var(--c-heat-4)"];

/** Whether the mark that brought the card up came from the keyboard (focus is still on it). */
function fromKeyboard(): boolean {
  try {
    return document.activeElement?.matches(":focus-visible") ?? false;
  } catch {
    return false;
  }
}

/**
 * The finished moment (motion pass): a card that arrives on `spring.bouncy` (solved per
 * frame, so it can be caught mid-flight), a burst of fourteen dots in the heat tints, and then
 * "Rate this season" rises inside the card. With a poster it is the full card: the season's
 * poster with the check on its corner, what was finished, and a line or two about it. Only
 * transform and opacity animate; with reduced motion the card just fades, with no burst. It
 * leaves by itself, or when dismissed (it lifts away).
 */
export function Finished({
  message,
  onDone,
  rate,
  poster,
  lines = [],
}: {
  message: string;
  onDone: () => void;
  /** Rate what was finished in place, e.g. the season. Saved as the stars are set. */
  rate?: { label: string; value: number | null; onChange: (v: number | null) => void };
  /** The poster of what was finished (TMDB path). */
  poster?: string | null | undefined;
  /** Quiet lines under the message: the series, the time spent, my average. */
  lines?: string[];
}) {
  // A success haptic as the card arrives.
  useEffect(() => haptic("success"), []);
  // The card waits while it is pointed at or has focus, so its controls can be reached (WCAG 2.2.1).
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const reduce = useRef(prefersReducedMotion());
  // After a keyboard mark the card waits until dismissed, and focus moves into it (the stars, or
  // Done) so the season can be rated from the keyboard; focus goes back to the mark button after.
  const [keyboard] = useState(fromKeyboard);
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!keyboard) return;
    const opener = document.activeElement as HTMLElement | null;
    const el = card.current;
    (el?.querySelector<HTMLElement>("[role=slider]") ?? done.current)?.focus({
      preventScroll: true,
    });
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [keyboard]);

  useEffect(() => {
    if (reduce.current) return;
    const el = card.current;
    if (!el) return;
    const sp = runSpring({
      from: 0.85,
      to: 1,
      config: spring.bouncy,
      rest: 0.001,
      onUpdate: (s) => {
        el.style.transform = `scale(${s})`;
      },
      onDone: () => {
        el.style.transform = "";
      },
    });
    return () => sp.stop();
  }, []);

  const leave = () => {
    if (leaving) return;
    if (typeof card.current?.animate !== "function") return onDone();
    setLeaving(true);
  };

  useEffect(() => {
    if (held || leaving || keyboard) return;
    const t = setTimeout(
      () => {
        if (typeof card.current?.animate !== "function") onDone();
        else setLeaving(true);
      },
      rate ? SHOW_WITH_RATING_MS : SHOW_MS,
    );
    return () => clearTimeout(t);
  }, [held, leaving, keyboard, rate, onDone]);

  const check = (
    <span
      className="relative flex size-8 flex-none items-center justify-center rounded-full bg-accent text-on-accent shadow-float"
      aria-hidden="true"
    >
      <span className="finished-burst" style={{ left: "50%" }}>
        {DOTS.map((i) => (
          <span
            key={i}
            className="finished-dot"
            style={
              {
                "--a": `${(i / DOTS.length) * 360 + (i % 2) * 11}deg`,
                "--r": `${56 + (i % 3) * 22}px`,
                "--d": `calc(${i % 4} * var(--duration-stagger))`,
                background: TINTS[i % TINTS.length],
              } as React.CSSProperties
            }
          />
        ))}
      </span>
      <Check size={20} strokeWidth={2.75} />
    </span>
  );
  return (
    <div className="pointer-events-none fixed inset-x-0 top-1/3 z-40 flex justify-center px-4">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape dismisses; the controls inside are real buttons */}
      <div
        ref={card}
        data-finished=""
        data-leaving={leaving ? "" : undefined}
        onAnimationEnd={(e) => {
          if (leaving && e.target === e.currentTarget) onDone();
        }}
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") leave();
        }}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
        className="finished pointer-events-auto relative flex max-w-[420px] flex-col gap-3 rounded-2xl bg-surface-card p-4 pr-6 shadow-float"
      >
        <div role="status" className="flex items-center gap-4">
          {poster !== undefined ? (
            <span className="relative flex-none">
              <Poster path={poster} title="" size="row" />
              <span className="absolute -right-3 -bottom-3">{check}</span>
            </span>
          ) : (
            check
          )}
          <span className="flex min-w-0 flex-col gap-1">
            <span className="t-section-title">{message}</span>
            {lines.map((l) => (
              <span key={l} className="t-meta text-ink-muted">
                {l}
              </span>
            ))}
          </span>
        </div>
        {rate && (
          <div className="finished-rate flex flex-col gap-1">
            <span className="t-label">{rate.label}</span>
            <Stars label={rate.label} value={rate.value} onChange={rate.onChange} size={32} />
          </div>
        )}
        <button
          ref={done}
          type="button"
          onClick={leave}
          className="-ml-3 min-h-[var(--size-tap)] self-start rounded-lg px-3 t-label text-accent outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        >
          {m.finished_done()}
        </button>
      </div>
    </div>
  );
}
