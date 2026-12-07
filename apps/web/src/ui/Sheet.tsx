import { X } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { m } from "../i18n.ts";
import { prefersReducedMotion } from "../platform/index.ts";
import { spring } from "./motion-tokens.ts";
import { type RunningSpring, runSpring } from "./spring.ts";

export interface SheetProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
}

/** How many sheets are open: the page behind stays scaled back until the last one closes. */
let open = 0;

/** A pull past a third of the sheet, or a flick faster than this (px per second), closes it. */
const FLICK = 800;
/** A finger that stood still this long (ms) before lifting has no flick left. */
const STILL_MS = 50;

/**
 * A bottom sheet on phones and a centred dialog on desktop (radius 24, design system). Focus is
 * trapped and returned; the close button, Escape and the scrim close it; the slide is transform
 * and opacity only. While it is open on a phone the page behind dims and scales back to 0.96; the grip and the heading follow the finger (the scrim and the page come back with it). On
 * release the finger's velocity goes into `spring.snappy`: a flick closes it at the flick's
 * speed, a slow pull short of a third springs back, and a finger that stopped before lifting has
 * no flick. A new touch catches the spring where it is.
 */
export function Sheet({ isOpen, onOpenChange, title, children }: SheetProps) {
  // A sheet opened over another one adds no second scrim: the first already dims the page, and a
  // second would make it twice as dark (the dialog shadow keeps the two apart).
  const [nested, setNested] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    const root = document.documentElement;
    // A fresh sheet starts at rest: no earlier drag, spring or pull leaks into the next one.
    riding.current?.stop();
    riding.current = null;
    at.current = 0;
    if (open === 0) root.style.removeProperty("--sheet-pull");
    setNested(open > 0);
    open += 1;
    // The page scales around the middle of what is on screen, measured from the top of the page
    // content (main), not of the document.
    const main = document.querySelector("main");
    const top = main ? main.getBoundingClientRect().top : 0;
    root.style.setProperty("--sheet-origin", `${innerHeight / 2 - top}px`);
    root.dataset.sheet = "open";
    return () => {
      open -= 1;
      if (open === 0) {
        delete root.dataset.sheet;
        root.style.removeProperty("--sheet-pull");
      }
    };
  }, [isOpen]);

  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; from: number; t: number; last: number; v: number } | null>(null);
  // Where the sheet is (px below its resting place) and the spring moving it, if any.
  const at = useRef(0);
  const riding = useRef<RunningSpring | null>(null);
  useEffect(() => () => riding.current?.stop(), []);

  // Move the sheet to `y`: the scrim and the page behind follow in step (0 to 1 of its height).
  const place = (y: number) => {
    const el = panel.current;
    if (!el) return;
    at.current = y;
    el.style.transform = y ? `translateY(${y}px)` : "";
    const p = Math.min(1, Math.max(0, y / (el.offsetHeight || 1)));
    document.documentElement.style.setProperty("--sheet-pull", String(p));
    const overlay = el.parentElement;
    if (overlay) overlay.style.opacity = String(1 - p * 0.6);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    // The close button keeps its own press; only the grip and the heading drag.
    // A mouse does not drag a sheet away (the close button, Escape and the scrim do that).
    if (
      prefersReducedMotion() ||
      e.pointerType === "mouse" ||
      (e.target as HTMLElement).closest("button")
    )
      return;
    e.currentTarget.setPointerCapture(e.pointerId);
    riding.current?.stop();
    riding.current = null;
    drag.current = { y: e.clientY, from: at.current, t: e.timeStamp, last: e.clientY, v: 0 };
    document.documentElement.dataset.sheetDrag = "";
    const el = panel.current;
    if (el) {
      el.style.transition = "none";
      if (el.parentElement) el.parentElement.style.transition = "none";
    }
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !panel.current) return;
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = 0.8 * (((e.clientY - d.last) / dt) * 1000) + 0.2 * d.v;
    d.t = e.timeStamp;
    d.last = e.clientY;
    // Down follows the finger; up resists.
    const dy = e.clientY - d.y + d.from;
    place(dy > 0 ? dy : dy / 4);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    const el = panel.current;
    if (!d || !el) {
      delete document.documentElement.dataset.sheetDrag;
      return;
    }
    const v = e.timeStamp - d.t > STILL_MS ? 0 : d.v;
    const h = el.offsetHeight;
    const closing = at.current > h / 3 || v > FLICK;
    // The finger's speed goes into the spring: out of sight, or back to rest.
    riding.current = runSpring({
      from: at.current,
      to: closing ? h * 1.1 : 0,
      velocity: v,
      config: spring.snappy,
      onUpdate: place,
      onDone: () => {
        riding.current = null;
        delete document.documentElement.dataset.sheetDrag;
        if (!closing) return;
        // Already out of sight: the exit animation has nothing left to do (app.css).
        el.dataset.dragged = "";
        onOpenChange(false);
      },
    });
  };
  const dragHandlers = {
    onPointerDown: down,
    onPointerMove: move,
    onPointerUp: up,
    onPointerCancel: up,
  };

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className={`sheet-overlay fixed inset-0 z-50 flex items-end justify-center lg:items-center lg:pb-6 lg:pt-24 ${nested ? "bg-transparent" : "bg-scrim"}`}
    >
      <Modal
        ref={panel}
        className="sheet w-full max-w-[520px] max-h-[90dvh] overflow-y-auto lg:max-h-full rounded-t-[var(--radius-2xl)] bg-surface-card pb-[env(safe-area-inset-bottom)] shadow-dialog outline-hidden lg:rounded-[var(--radius-2xl)]"
      >
        {/* The grip: a full tap target (phones; the close button does the same). */}
        <div
          aria-hidden="true"
          {...dragHandlers}
          className="flex h-[var(--size-tap)] touch-none items-center justify-center lg:hidden"
        >
          <span className="h-1 w-10 rounded-full bg-raised-2" />
        </div>
        <Dialog className="flex flex-col gap-4 p-5 pt-0 outline-hidden lg:pt-5">
          {/* The heading drags too: a pointer shortcut; the close button is the keyboard way. */}
          <div {...dragHandlers} className="flex touch-none items-start gap-3 lg:touch-auto">
            <Heading slot="title" className="t-section-title flex-1">
              {title}
            </Heading>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={m.sheet_close()}
              className="-mr-2 -mt-2 flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
