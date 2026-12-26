import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { m } from "../i18n.ts";

export interface ToastOptions {
  message: string;
  /** The action on the toast, usually "Undo". */
  actionLabel?: string;
  onAction?: () => void;
  /** Something to do next, before the action: "Request" beside "Undo". */
  second?: { label: string; onPress: () => void } | undefined;
  /** Extra content under the message, e.g. the reaction prompt after marking. */
  children?: ReactNode;
  /** Milliseconds before it leaves; default 6000, paused while hovered or focused. */
  duration?: number;
  /**
   * Toasts of one group (marks, say) replace each other in place while one is open, with its
   * time starting again, instead of leaving and entering.
   */
  group?: string;
  /** Called once the toast is gone: left, undone, or replaced by another kind of toast. */
  onClose?: () => void;
}

interface Item extends ToastOptions {
  id: number;
  leaving: boolean;
  /** Bumped when a toast of the same group replaces it: its time starts again. */
  version: number;
  /** Bumped when the person starts something in the toast that needs more time. */
  extended: number;
}

const ToastContext = createContext<{
  show: (t: ToastOptions) => void;
  /** Whether a toast of this group is on screen and not leaving. */
  isOpen: (group: string) => boolean;
  /** Adds something to do to this group's open toast, without saying its message again. */
  offer: (group: string, second: NonNullable<ToastOptions["second"]>) => void;
  /** Starts the time of this group's open toast again, for someone busy in it. */
  extend: (group: string) => void;
  /** Sends this group's open toast away: what it was about is gone. */
  close: (group: string) => void;
} | null>(null);

/** Shows toasts from inside a `ToastProvider`. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast needs a ToastProvider");
  return ctx;
}

const DEFAULT_MS = 6000;
/** Matches --duration-fast: the leave animation, after which the toast is removed. */
const LEAVE_MS = 150;

/**
 * The toast with Undo (design system): one at a time, enters from below over `base`, leaves over
 * `fast`, stays 6 s and waits while the pointer or focus is on it. Toasts of one group (marks)
 * replace each other in place, so an earlier Undo is never lost. Only transform and opacity
 * animate (see `toast-in` and `toast-out` in app.css).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<Item | null>(null);
  const seq = useRef(0);
  const current = useRef<Item | null>(null);
  current.current = item;

  const show = useCallback((t: ToastOptions) => {
    setItem((cur) => {
      if (cur && !cur.leaving && t.group && cur.group === t.group) {
        return { ...t, id: cur.id, leaving: false, version: cur.version + 1, extended: 0 };
      }
      cur?.onClose?.();
      seq.current += 1;
      return { ...t, id: seq.current, leaving: false, version: 0, extended: 0 };
    });
  }, []);
  const isOpen = useCallback(
    (group: string) => current.current?.group === group && !current.current.leaving,
    [],
  );
  const extend = useCallback((group: string) => {
    setItem((cur) =>
      cur?.group === group && !cur.leaving ? { ...cur, extended: cur.extended + 1 } : cur,
    );
  }, []);
  const offer = useCallback((group: string, second: NonNullable<ToastOptions["second"]>) => {
    setItem((cur) =>
      cur?.group === group && !cur.leaving ? { ...cur, second, extended: cur.extended + 1 } : cur,
    );
  }, []);
  const close = useCallback((group: string) => {
    setItem((cur) => (cur?.group === group ? { ...cur, leaving: true } : cur));
  }, []);
  const value = useMemo(
    () => ({ show, isOpen, extend, offer, close }),
    [show, isOpen, extend, offer, close],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* A top layer: React Aria's modal does not hide it, so a toast over a sheet is heard too.
          The live region is always mounted and only its content changes: a region that appears with
          its text already in it is missed by screen readers. Not atomic: an action that comes
          later is read by itself, without the message again. */}
      <section
        data-react-aria-top-layer="true"
        aria-label={m.toast_notifications()}
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar-height,0px)+var(--space-4))] z-60 flex justify-center px-4 lg:bottom-6"
      >
        {item && (
          <ToastView
            key={item.id}
            item={item}
            onLeave={() =>
              setItem((cur) => (cur?.id === item.id ? { ...cur, leaving: true } : cur))
            }
            onGone={() =>
              setItem((cur) => {
                if (cur?.id !== item.id) return cur;
                cur.onClose?.();
                return null;
              })
            }
          />
        )}
      </section>
    </ToastContext.Provider>
  );
}

const action =
  "min-h-[var(--size-tap)] rounded-lg px-4 t-label text-on-toast outline-hidden hover:opacity-80 focus-visible:outline-2 focus-visible:outline-on-toast";

function ToastView({
  item,
  onLeave,
  onGone,
}: {
  item: Item;
  onLeave: () => void;
  onGone: () => void;
}) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(item.duration ?? DEFAULT_MS);
  const startedAt = useRef(0);

  // A toast of the same group took its place: the time starts again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version is the trigger
  useEffect(() => {
    remaining.current = item.duration ?? DEFAULT_MS;
  }, [item.version, item.extended, item.duration]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version restarts the countdown
  useEffect(() => {
    if (item.leaving || paused) return;
    startedAt.current = Date.now();
    const t = setTimeout(onLeave, remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current));
    };
  }, [item.leaving, paused, onLeave, item.version, item.extended]);

  useEffect(() => {
    if (!item.leaving) return;
    const t = setTimeout(onGone, LEAVE_MS);
    return () => clearTimeout(t);
  }, [item.leaving, onGone]);

  return (
    // The section around the toast is the live region, so the toast is announced once.
    // biome-ignore lint/a11y/noStaticElementInteractions: hover and focus only pause the countdown
    <div
      data-toast=""
      data-state={item.leaving ? "leaving" : "open"}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="toast pointer-events-auto flex w-full max-w-[480px] flex-col rounded-xl bg-toast py-1 pl-4 pr-1 text-on-toast shadow-float"
    >
      {/* The message and Undo on one line, unless a long message needs it all; anything else (the reactions) gets a row of its own. */}
      <div className="flex min-h-[var(--size-tap)] flex-wrap items-center gap-x-4">
        <span key={item.version} className="fade-in t-secondary min-w-36 flex-1 py-2">
          {item.message}
        </span>
        {(item.second || item.actionLabel) && (
          <span className="ml-auto flex flex-none">
            {item.second && (
              <button
                type="button"
                className={`fade-in ${action}`}
                onClick={() => {
                  onLeave();
                  item.second?.onPress();
                }}
              >
                {item.second.label}
              </button>
            )}
            {item.actionLabel && (
              <button
                type="button"
                className={action}
                onClick={() => {
                  item.onAction?.();
                  onLeave();
                }}
              >
                {item.actionLabel}
              </button>
            )}
          </span>
        )}
      </div>
      {item.children && <div className="-ml-1 pb-2 pr-3">{item.children}</div>}
    </div>
  );
}
