import { useNavigate } from "@tanstack/react-router";
import { type RefObject, useEffect, useState } from "react";
import { m } from "../../i18n.ts";
import { modKeyLabel } from "../../platform/index.ts";
import { Sheet } from "../../ui/Sheet.tsx";

/** "g" then a letter goes to a main screen, as in Gmail or GitHub. */
const GO: Record<string, string> = {
  u: "/",
  c: "/calendar",
  d: "/discover",
  l: "/library",
  p: "/profile",
  s: "/settings",
};
/** How long after "g" the second key counts. */
const CHORD_MS = 1200;

/** Keys typed into a field are text, not shortcuts. */
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/**
 * Keyboard shortcuts on a desktop: Ctrl+K (Cmd+K) or / to search (the field in the top bar where
 * there is one, the Search page on a phone), g and a letter to move between the main screens, and
 * ? for the list of them. Nothing happens while typing in a field.
 */
export function useShortcuts(field: RefObject<HTMLInputElement | null>) {
  const navigate = useNavigate();
  const [help, setHelp] = useState(false);
  useEffect(() => {
    let chord = 0;
    const search = () => {
      const input = field.current;
      if (input?.offsetParent) {
        input.focus();
        input.select();
      } else void navigate({ to: "/search" });
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      if (document.querySelector("[role=dialog]")) return;
      if (e.key === "/") {
        e.preventDefault();
        search();
      } else if (e.key === "?") {
        setHelp(true);
      } else if (e.key === "g") {
        chord = e.timeStamp;
      } else if (chord && e.timeStamp - chord < CHORD_MS && GO[e.key]) {
        chord = 0;
        void navigate({ to: GO[e.key] as "/" });
      } else chord = 0;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, field]);
  return { help, setHelp };
}

/** The list of shortcuts (?). */
export function ShortcutsSheet({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const rows: [string, string][] = [
    [`${modKeyLabel()} K  /  /`, m.keys_search()],
    ["g  u", m.nav_up_next()],
    ["g  c", m.nav_calendar()],
    ["g  d", m.nav_discover()],
    ["g  l", m.nav_library()],
    ["g  p", m.nav_profile()],
    ["g  s", m.settings_title()],
    ["\u2191  \u2193", m.keys_library_move()],
    ["x", m.keys_library_select()],
    ["m", m.keys_library_mark()],
    ["Enter", m.keys_library_open()],
    ["Esc", m.keys_library_close()],
    ["?", m.keys_title()],
  ];
  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.keys_title()}>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-3">
        {rows.map(([keys, what]) => (
          <div key={keys} className="contents">
            <dt>
              <kbd className="rounded-md border border-hairline px-2 py-1 font-[inherit] t-label whitespace-pre">
                {keys}
              </kbd>
            </dt>
            <dd className="t-body text-ink-muted">{what}</dd>
          </div>
        ))}
      </dl>
    </Sheet>
  );
}
