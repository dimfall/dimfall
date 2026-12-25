// The menu of one title: what a right-click, the menu key or Shift+F10 opens.
import { useMemo, useRef } from "react";
import { Keyboard, Menu, MenuItem, Popover } from "react-aria-components";
import { m } from "../../i18n.ts";
import type { MenuRequest } from "./TitleList.tsx";

export type MenuAction = "mark" | "date" | "list" | "select" | "open";

const itemClass =
  "flex min-h-[var(--size-tap)] cursor-pointer items-center justify-between gap-6 rounded-lg px-3 t-body outline-hidden data-[focused]:bg-hover data-[focused]:outline-2 data-[focused]:-outline-offset-2 data-[focused]:outline-accent";

export function RowMenu({
  request,
  selected,
  onAction,
  onClose,
}: {
  request: MenuRequest;
  selected: boolean;
  onAction: (action: MenuAction) => void;
  onClose: () => void;
}) {
  const anchor = useRef<Element | null>(null);
  anchor.current = request.row;
  const point = request.point;
  const at = useMemo(
    () => (point ? () => new DOMRect(point.x, point.y, 0, 0) : undefined),
    [point],
  );
  const actions: { id: MenuAction; label: string; key?: string }[] = [
    {
      id: "mark",
      label: request.item.kind === "tv" ? m.library_menu_mark_next() : m.library_panel_mark_film(),
      key: "M",
    },
    { id: "date", label: m.library_menu_date() },
    { id: "list", label: m.library_add_to_list() },
    {
      id: "select",
      label: selected ? m.library_menu_unselect() : m.library_menu_select(),
      key: "X",
    },
    { id: "open", label: m.library_menu_open(), key: "Enter" },
  ];
  return (
    <Popover
      // On its own a popover is a dialog, which needs a name.
      aria-label={request.item.title}
      triggerRef={anchor}
      isOpen
      onOpenChange={(o) => !o && onClose()}
      placement="bottom start"
      {...(at ? { getTargetRect: at, offset: 0 } : {})}
      className="fade-in z-60 min-w-60 rounded-xl bg-raised-2 p-1 shadow-float outline-hidden"
    >
      <Menu
        aria-label={request.item.title}
        autoFocus="first"
        className="flex flex-col outline-hidden"
        onAction={(key) => {
          onClose();
          onAction(key as MenuAction);
        }}
      >
        {actions.map((a) => (
          <MenuItem key={a.id} id={a.id} textValue={a.label} className={itemClass}>
            {a.label}
            {a.key && <Keyboard className="t-meta text-ink-muted">{a.key}</Keyboard>}
          </MenuItem>
        ))}
      </Menu>
    </Popover>
  );
}
