// The titles from a tablet up: rows or posters that can be walked with the keys and selected.
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type PointerEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { haptic } from "../../platform/index.ts";
import { useFlip } from "../../ui/flip.ts";
import { Poster } from "../../ui/Poster.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import { type Item, rangeKeys } from "./model.ts";

export interface Group {
  id: string;
  label: string;
  rows: Item[];
}

/** A finger held this long (ms) selects, and may wander this far (px) while doing so. */
const LONG_PRESS_MS = 450;
const SLOP = 10;

interface Handlers {
  click: (e: MouseEvent, key: string) => void;
  check: (e: MouseEvent, key: string) => void;
  context: (e: MouseEvent, key: string) => void;
  down: (e: PointerEvent, key: string) => void;
  move: (e: PointerEvent) => void;
  up: () => void;
  focus: (key: string) => void;
}

/** What a right-click, the menu key or Shift+F10 on a title asks for. */
export interface MenuRequest {
  item: Item;
  row: HTMLElement;
  /** Where the pointer was; null when a key asked, and the menu stands by the row. */
  point: { x: number; y: number } | null;
  open: () => void;
  toggle: () => void;
}

/**
 * What the second line of a row says. Beside the panel the year and the last date are left out;
 * with columns the progress and the last date have a place of their own.
 */
export function rowMeta(it: Item, statusLabel: string | null, short = false, columns = false) {
  return [
    it.kind === "tv" ? m.kind_series() : m.kind_film(),
    short ? null : it.year,
    statusLabel,
    it.kind === "tv" && it.airedCount && !columns
      ? m.library_progress({ watched: it.watchedCount, aired: it.airedCount })
      : null,
    it.lastViewingAt && !short && !columns
      ? m.library_last({ date: formatDate(it.lastViewingAt) })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const reveal =
  "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 pointer-fine:group-focus-within:pointer-events-auto pointer-fine:group-focus-within:opacity-100";

function SelectBox({
  item,
  selected,
  shown,
  handlers,
  className,
}: {
  item: Item;
  selected: boolean;
  shown: boolean;
  handlers: Handlers;
  className: string;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a 44 px target with its own drawn box
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={m.library_select_title({ title: item.title })}
      tabIndex={-1}
      onClick={(e) => handlers.check(e, item.key)}
      className={`absolute z-10 flex size-[var(--size-tap)] items-center justify-center rounded-full outline-hidden transition-opacity duration-[var(--duration-fast)] ${shown ? "" : reveal} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`flex size-6 items-center justify-center rounded-md border-2 ${selected ? "border-accent bg-accent text-on-accent" : "border-ink bg-poster-scrim"}`}
      >
        {selected && <Check size={16} strokeWidth={3} className="check-in" />}
      </span>
    </button>
  );
}

const Row = memo(function Row({
  item,
  layout,
  selected,
  selecting,
  current,
  tabbable,
  meta,
  oneLine,
  columns,
  handlers,
}: {
  item: Item;
  layout: "list" | "grid";
  selected: boolean;
  selecting: boolean;
  current: boolean;
  tabbable: boolean;
  meta: string;
  oneLine: boolean;
  /** Room for the progress and the last date beside the title. */
  columns: boolean;
  handlers: Handlers;
}) {
  const progress =
    item.kind === "tv" && item.airedCount ? { progress: item.watchedCount / item.airedCount } : {};
  const grid = layout === "grid";
  return (
    // The keys are handled for the whole list at once (TitleList).
    // biome-ignore lint/a11y/useSemanticElements: rows that take focus and selection, not a data table
    <div
      role="row"
      data-row={item.key}
      data-flip={item.key}
      aria-selected={selected}
      aria-label={item.title}
      tabIndex={tabbable ? 0 : -1}
      // Before the title's own link hears it, so it can be held back.
      onClickCapture={(e) => handlers.click(e, item.key)}
      onContextMenu={(e) => handlers.context(e, item.key)}
      onPointerDown={(e) => handlers.down(e, item.key)}
      onPointerMove={handlers.move}
      onPointerUp={handlers.up}
      onPointerCancel={handlers.up}
      onFocus={() => handlers.focus(item.key)}
      className={`group min-w-0 cursor-pointer rounded-lg outline-hidden select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-accent ${
        grid
          ? "[content-visibility:auto] [contain-intrinsic-size:auto_18rem]"
          : "[content-visibility:auto] [contain-intrinsic-size:auto_5.5rem]"
      } ${selected ? "bg-accent-soft" : current ? "bg-raised" : "hover:bg-hover"}`}
    >
      {grid ? (
        // biome-ignore lint/a11y: a cell of the grid above; the row takes focus
        <div role="gridcell" className="relative p-1">
          <SelectBox
            item={item}
            selected={selected}
            shown={selecting}
            handlers={handlers}
            className="top-1 left-1"
          />
          <Link
            data-title-link=""
            tabIndex={-1}
            to="/title/$key"
            params={{ key: item.key }}
            className="flex flex-col gap-2 rounded-md"
          >
            <span className="poster-lift block">
              <Poster
                path={item.posterPath}
                title={item.title}
                size="grid"
                lift={false}
                {...progress}
              />
            </span>
            <span className="flex flex-col">
              <span className="t-row-title line-clamp-2">{item.title}</span>
              {/* Under a poster there is room for one fact, as on the phone's wall. */}
              <span className="t-meta text-ink-muted">
                {item.kind === "tv" && item.airedCount
                  ? m.library_progress({ watched: item.watchedCount, aired: item.airedCount })
                  : (item.year ?? "")}
              </span>
            </span>
          </Link>
        </div>
      ) : (
        // biome-ignore lint/a11y: a cell of the grid above; the row takes focus
        <div role="gridcell" className="relative flex items-center gap-4 p-2">
          <SelectBox
            item={item}
            selected={selected}
            shown={selecting}
            handlers={handlers}
            className="top-1/2 left-[calc(1.5rem-var(--size-tap)/2+var(--space-2))] -translate-y-1/2"
          />
          <Poster
            path={item.posterPath}
            title={item.title}
            size="row"
            className="!w-12"
            {...(columns ? {} : progress)}
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <Link
              data-title-link=""
              tabIndex={-1}
              to="/title/$key"
              params={{ key: item.key }}
              className="t-row-title line-clamp-2 self-start"
            >
              {item.title}
            </Link>
            <span className={`t-meta text-ink-muted ${oneLine ? "line-clamp-1" : "line-clamp-2"}`}>
              {meta}
            </span>
          </span>
          {columns && (
            <>
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                {item.kind === "tv" && !!item.airedCount && (
                  <>
                    <span className="t-meta text-ink-muted">
                      {m.library_progress({ watched: item.watchedCount, aired: item.airedCount })}
                    </span>
                    <span aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-track">
                      <span
                        className="block size-full origin-left bg-accent"
                        style={{
                          transform: `scaleX(${Math.min(1, item.watchedCount / item.airedCount)})`,
                        }}
                      />
                    </span>
                  </>
                )}
              </span>
              <span className="w-40 flex-none text-right t-meta text-ink-muted">
                {item.lastViewingAt && m.library_last({ date: formatDate(item.lastViewingAt) })}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
});

function GroupRows({
  label,
  layout,
  wide,
  children,
}: {
  label: string;
  layout: "list" | "grid";
  /** Room for more posters across (a desktop; an upright tablet shows four). */
  wide: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useFlip(ref);
  return (
    // biome-ignore lint/a11y/useSemanticElements: rows that take focus and selection, not a data table
    <div
      ref={ref}
      role="grid"
      aria-label={label}
      aria-multiselectable="true"
      className={
        layout === "grid"
          ? `relative grid grid-cols-4 gap-x-1 gap-y-3 ${wide ? "lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-8" : ""}`
          : "relative flex flex-col gap-0.5"
      }
    >
      {children}
    </div>
  );
}

export function TitleList({
  groups,
  layout,
  wide,
  pane,
  open,
  selected,
  selecting,
  compact,
  statusLabel,
  onSelected,
  onShow,
  onMark,
  onMenu,
}: {
  groups: Group[];
  layout: "list" | "grid";
  wide: boolean;
  /** A click shows the title beside the list (desktop, rows) instead of opening its page. */
  pane: boolean;
  open: string | undefined;
  selected: ReadonlySet<string>;
  selecting: boolean;
  /** The panel is beside the list: one line of facts. */
  compact: boolean;
  /** The status word of a title, where the list is not already grouped by status. */
  statusLabel: (item: Item) => string | null;
  onSelected: (next: Set<string>) => void;
  onShow: (key: string) => void;
  onMark: (item: Item) => void;
  onMenu: (request: MenuRequest) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const columns = useMedia("(min-width: 1280px)") && wide && !compact && layout === "list";
  const [active, setActive] = useState<string | null>(null);
  const items = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const keys = useMemo(() => items.map((i) => i.key), [items]);
  const tabKey = active && keys.includes(active) ? active : keys[0];
  // Where a range starts: the title last clicked or selected.
  const anchor = useRef<string | null>(null);
  const press = useRef<{ x: number; y: number; t: ReturnType<typeof setTimeout> } | null>(null);
  const held = useRef(false);
  const touch = useRef(false);
  const passing = useRef(false);

  // The handlers never change, so a row is only drawn again when something about it does.
  const latest = useRef({
    items,
    keys,
    pane,
    open,
    selected,
    selecting,
    onSelected,
    onShow,
    onMenu,
  });
  latest.current = { items, keys, pane, open, selected, selecting, onSelected, onShow, onMenu };

  const actions = useMemo(() => {
    const row = (key: string) =>
      box.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`);
    const toggle = (key: string) => {
      const next = new Set(latest.current.selected);
      if (!next.delete(key)) next.add(key);
      anchor.current = key;
      latest.current.onSelected(next);
    };
    const range = (key: string) => {
      const next = new Set(latest.current.selected);
      for (const k of rangeKeys(latest.current.keys, anchor.current, key)) next.add(k);
      anchor.current ??= key;
      latest.current.onSelected(next);
    };
    // The title's own link does the opening, so the poster grows into the page as everywhere.
    const openPage = (key: string) => {
      passing.current = true;
      row(key)?.querySelector<HTMLElement>("a[data-title-link]")?.click();
      passing.current = false;
    };
    const menu = (key: string, point: MenuRequest["point"]) => {
      const item = latest.current.items.find((i) => i.key === key);
      const el = row(key);
      if (!item || !el) return;
      el.focus();
      latest.current.onMenu({
        item,
        row: el,
        point,
        open: () => openPage(key),
        toggle: () => toggle(key),
      });
    };
    const stop = () => {
      if (press.current) clearTimeout(press.current.t);
      press.current = null;
    };
    const handlers: Handlers = {
      click: (e, key) => {
        // The checkbox handles itself.
        if (passing.current || (e.target as Element).closest("button")) return;
        const link = (e.target as Element).closest("a");
        // A long press has already done its work.
        if (held.current) {
          held.current = false;
          e.preventDefault();
          return;
        }
        const mod = e.ctrlKey || e.metaKey;
        // Ctrl on the title itself opens it in a new tab, as any link does.
        if (link && (mod || e.button !== 0)) return;
        const now = latest.current;
        if (e.shiftKey || mod || now.selecting) {
          e.preventDefault();
          if (e.shiftKey) range(key);
          else toggle(key);
          return;
        }
        if (now.pane && now.open !== key) {
          e.preventDefault();
          anchor.current = key;
          row(key)?.focus();
          now.onShow(key);
          return;
        }
        if (!link) openPage(key);
      },
      check: (e, key) => {
        e.stopPropagation();
        if (held.current) {
          held.current = false;
          return;
        }
        if (e.shiftKey) range(key);
        else toggle(key);
      },
      context: (e, key) => {
        if (touch.current) {
          e.preventDefault();
          return;
        }
        const target = e.target as Element;
        // On the title's link the browser's own menu stays (open in new tab). A poster under the
        // link is the card, not the link.
        if (target.closest("a") && !target.closest("[data-poster]")) return;
        e.preventDefault();
        menu(key, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null);
      },
      down: (e, key) => {
        touch.current = e.pointerType === "touch" || e.pointerType === "pen";
        held.current = false;
        stop();
        if (!touch.current) return;
        press.current = {
          x: e.clientX,
          y: e.clientY,
          t: setTimeout(() => {
            press.current = null;
            held.current = true;
            haptic([8]);
            toggle(key);
          }, LONG_PRESS_MS),
        };
      },
      move: (e) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) stop();
      },
      up: stop,
      focus: (key) => setActive(key),
    };
    const keyed = () => {
      touch.current = false;
    };
    return { handlers, toggle, range, openPage, menu, keyed };
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    actions.keyed();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    const at = target.closest<HTMLElement>("[data-row]");
    const key = at?.dataset.row;
    if (!at || !key) return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    const n = rows.indexOf(at);
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      actions.menu(key, null);
      return;
    }
    let to: number | undefined;
    // How many cells share the first line of this group.
    const across = () => {
      const all = [...(at.parentElement?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
      return all.filter((r) => r.offsetTop === all[0]?.offsetTop).length || 1;
    };
    if (e.key === "ArrowDown") to = n + (layout === "grid" ? across() : 1);
    else if (e.key === "ArrowUp") to = n - (layout === "grid" ? across() : 1);
    else if (e.key === "ArrowRight" && layout === "grid") to = n + 1;
    else if (e.key === "ArrowLeft" && layout === "grid") to = n - 1;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = rows.length - 1;

    if (to !== undefined) {
      e.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
      const nextKey = next?.dataset.row;
      if (!next || !nextKey || nextKey === key) return;
      next.focus();
      next.scrollIntoView?.({ block: "nearest" });
      if (e.shiftKey) {
        anchor.current ??= key;
        actions.range(nextKey);
      } else if (pane && !selecting) {
        anchor.current = nextKey;
        onShow(nextKey);
      }
      return;
    }
    if (e.key === "x" || e.key === "X" || e.key === " ") {
      e.preventDefault();
      actions.toggle(key);
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      const item = items.find((i) => i.key === key);
      if (item) onMark(item);
    } else if (e.key === "Enter" && !target.closest("button")) {
      e.preventDefault();
      actions.openPage(key);
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the rows inside, handled once
    <div ref={box} onKeyDown={onKeyDown} className="flex min-w-0 flex-col gap-6">
      {groups.map((g) => (
        <div key={g.id} className="flex flex-col gap-2">
          {g.label && (
            <h3 className="flex items-baseline gap-2">
              <span className="t-section-title">{g.label}</span>{" "}
              <span className="t-meta text-ink-muted">{g.rows.length}</span>
            </h3>
          )}
          <GroupRows label={g.label || m.library_titles()} layout={layout} wide={wide}>
            {g.rows.map((it) => (
              <Row
                key={it.key}
                item={it}
                layout={layout}
                selected={selected.has(it.key)}
                selecting={selecting}
                current={pane && open === it.key}
                tabbable={tabKey === it.key}
                meta={rowMeta(it, statusLabel(it), compact, columns)}
                oneLine={compact}
                columns={columns}
                handlers={actions.handlers}
              />
            ))}
          </GroupRows>
        </div>
      ))}
    </div>
  );
}
