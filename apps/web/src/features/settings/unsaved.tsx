// What keeps typed text from getting lost: one open form at a time, and a question before leaving it.
import { useBlocker, useRouterState } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";

/** One form with something to lose: how to empty it, and what to say about it. */
interface Held {
  reset?: (() => void) | undefined;
  note?: string | undefined;
}

interface Unsaved {
  openRow: string | null;
  /** Opens a row, asking first when another one has unsaved input. */
  open: (id: string) => void;
  /** Closes without a question: Save and Cancel are answers already. */
  close: () => void;
  setDirty: (key: string, held: Held | null) => void;
  isDirty: () => boolean;
  /** Runs the action now, or after "Discard" when something typed would be lost. */
  guard: (action: () => void) => void;
}

const Context = createContext<Unsaved | null>(null);

export function UnsavedProvider({ children }: { children: ReactNode }) {
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const dirty = useRef(new Map<string, Held>());
  // A row belongs to its page: it is closed again when another page is shown.
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [from, setFrom] = useState(path);
  if (from !== path) {
    setFrom(path);
    setOpenRow(null);
  }

  const blocker = useBlocker({
    // Changes to the query alone stay on the page. Back and Forward always leave it.
    shouldBlockFn: ({ current, next, action }) =>
      dirty.current.size > 0 &&
      ((action !== "PUSH" && action !== "REPLACE") || current.pathname !== next.pathname),
    enableBeforeUnload: () => dirty.current.size > 0,
    withResolver: true,
  });

  const isDirty = useCallback(() => dirty.current.size > 0, []);
  const guard = useCallback((action: () => void) => {
    if (dirty.current.size === 0) action();
    else setPending(() => action);
  }, []);
  const open = useCallback((id: string) => guard(() => setOpenRow(id)), [guard]);
  const close = useCallback(() => setOpenRow(null), []);
  const setDirty = useCallback((key: string, held: Held | null) => {
    if (held) dirty.current.set(key, held);
    else dirty.current.delete(key);
  }, []);
  const value = useMemo(
    () => ({ openRow, open, close, setDirty, isDirty, guard }),
    [openRow, open, close, setDirty, isDirty, guard],
  );

  const blocked = blocker.status === "blocked";
  const asking = blocked || pending !== null;
  const note = asking ? [...dirty.current.values()].find((h) => h.note)?.note : undefined;
  const keep = () => {
    setPending(null);
    if (blocked) blocker.reset();
  };
  const discard = () => {
    // Forms that are not rows stay on screen, so each empties itself.
    for (const held of dirty.current.values()) held.reset?.();
    dirty.current.clear();
    setOpenRow(null);
    setPending(null);
    if (blocked) blocker.proceed();
    else pending?.();
  };

  return (
    <Context.Provider value={value}>
      {children}
      <Sheet isOpen={asking} onOpenChange={(o) => !o && keep()} title={m.settings_discard_title()}>
        <p className="t-body text-ink-muted">{note ?? m.settings_discard_body()}</p>
        <div className="flex flex-wrap justify-end gap-3">
          {/* The safe answer has the focus. */}
          <Button variant="quiet" autoFocus onPress={keep}>
            {m.settings_keep_editing()}
          </Button>
          <Button variant="danger" onPress={discard}>
            {m.settings_discard()}
          </Button>
        </div>
      </Sheet>
    </Context.Provider>
  );
}

export const useUnsaved = () => useContext(Context);

/**
 * Tells the guard that this form holds something that was not saved. A form that is not a row
 * passes `reset`, which empties and closes it on "Discard".
 */
export function useDirty(dirty: boolean, options: Held = {}) {
  const key = useId();
  const setDirty = useUnsaved()?.setDirty;
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    setDirty?.(
      key,
      dirty
        ? {
            reset: () => latest.current.reset?.(),
            note: latest.current.note,
          }
        : null,
    );
    return () => setDirty?.(key, null);
  }, [key, dirty, setDirty]);
}

/** Runs an action unless unsaved input has to be asked about first (switching account, say). */
export function useGuard() {
  const ctx = useUnsaved();
  return ctx?.guard ?? ((action: () => void) => action());
}
