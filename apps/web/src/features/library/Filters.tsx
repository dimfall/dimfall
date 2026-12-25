// The filters of the Library: a column with counts on a desktop, one sheet on an upright tablet.
import type { ReactNode } from "react";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { KindSwitch } from "../../ui/KindSwitch.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { filterItems, type Item, statusCounts } from "./model.ts";
import type { useListFilter } from "./useListFilter.ts";

export type Type = "" | "movie" | "tv";

export interface Chosen {
  status: string;
  type: Type;
  list: string;
}

const types = (): { value: Type; label: string }[] => [
  { value: "", label: m.library_type_all() },
  { value: "movie", label: m.kind_films() },
  { value: "tv", label: m.kind_series() },
];

function Choice({
  pressed,
  count,
  onPress,
  children,
}: {
  pressed: boolean;
  count: number | null;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onPress}
      className={`flex min-h-[var(--size-tap)] w-full items-center justify-between gap-3 rounded-xl px-3 text-left t-label outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent ${pressed ? "bg-raised-2 text-ink" : "text-ink-muted"}`}
    >
      <span className="line-clamp-2 min-w-0 break-words">{children}</span>{" "}
      {count !== null && <span className="flex-none t-meta">{count}</span>}
    </button>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="px-3 pt-4 pb-1 t-meta text-ink-muted first:pt-0">{children}</h2>
);

export function FilterColumn({
  items,
  members,
  chosen,
  lists,
  labels,
  onChange,
}: {
  items: Item[];
  /** The titles on the chosen list, or null without one. */
  members: ReadonlySet<string> | null;
  chosen: Chosen;
  lists: ReturnType<typeof useListFilter>["lists"];
  labels: Record<string, string>;
  onChange: (next: Partial<Chosen>) => void;
}) {
  // Each group counts what the others leave.
  const byType = filterItems(items, { status: "", type: chosen.type, members });
  const byStatus = filterItems(items, { status: chosen.status, type: "", members });
  return (
    <nav
      aria-label={m.library_filters()}
      className="sticky top-20 flex max-h-[calc(100dvh-6rem)] flex-col gap-0.5 self-start overflow-y-auto pb-4"
    >
      <Heading>{m.library_filter_status()}</Heading>
      <Choice
        pressed={!chosen.status}
        count={byType.length}
        onPress={() => onChange({ status: "" })}
      >
        {m.library_filter_all()}
      </Choice>
      {statusCounts(byType, chosen.status).map((c) => (
        <Choice
          key={c.st}
          pressed={chosen.status === c.st}
          count={c.n}
          onPress={() => onChange({ status: c.st })}
        >
          {labels[c.st] ?? c.st}
        </Choice>
      ))}
      <Heading>{m.library_filter_type()}</Heading>
      {types().map((t) => (
        <Choice
          key={t.value}
          pressed={chosen.type === t.value}
          count={byStatus.filter((i) => !t.value || i.kind === t.value).length}
          onPress={() => onChange({ type: t.value })}
        >
          {t.label}
        </Choice>
      ))}
      {lists.length > 0 && <Heading>{m.library_filter_lists()}</Heading>}
      {lists.map((l) => (
        <Choice
          key={l.id}
          pressed={chosen.list === l.id}
          count={l.members ? items.filter((i) => l.members?.has(i.key)).length : null}
          onPress={() => onChange({ list: chosen.list === l.id ? "" : l.id })}
        >
          {l.name}
        </Choice>
      ))}
    </nav>
  );
}

export function FiltersSheet({
  onClose,
  shown,
  chosen,
  sort,
  sorts,
  lists,
  counts,
  labels,
  onChange,
  onSort,
  onSelectTitles,
}: {
  onClose: () => void;
  shown: number;
  chosen: Chosen;
  sort: string;
  sorts: { value: string; label: string }[];
  lists: { id: string; name: string }[];
  counts: { st: string; n: number }[];
  labels: Record<string, string>;
  onChange: (next: Partial<Chosen>) => void;
  onSort: (sort: string) => void;
  onSelectTitles: () => void;
}) {
  const field = (label: string, control: ReactNode) => (
    <div className="flex items-center justify-between gap-3">
      <span className="t-label">{label}</span>
      {control}
    </div>
  );
  return (
    <Sheet isOpen onOpenChange={(o) => !o && onClose()} title={m.library_filters()}>
      {field(
        m.library_filter_status(),
        <PillSelect
          aria-label={m.library_status_label()}
          value={chosen.status}
          onChange={(e) => onChange({ status: e.target.value })}
        >
          <option value="">{m.library_status_all()}</option>
          {counts.map((c) => (
            <option key={c.st} value={c.st}>
              {m.library_status_option({ status: labels[c.st] ?? c.st, count: c.n })}
            </option>
          ))}
        </PillSelect>,
      )}
      {field(
        m.library_filter_type(),
        <KindSwitch
          value={chosen.type || "all"}
          onChange={(k) => onChange({ type: k === "all" ? "" : k })}
        />,
      )}
      {lists.length > 0 &&
        field(
          m.library_filter_lists(),
          <PillSelect
            aria-label={m.library_filter_lists()}
            value={chosen.list}
            onChange={(e) => onChange({ list: e.target.value })}
          >
            <option value="">{m.library_no_list()}</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </PillSelect>,
        )}
      {field(
        m.library_sort_label(),
        <PillSelect
          aria-label={m.library_sort_label()}
          value={sort}
          onChange={(e) => onSort(e.target.value)}
        >
          {sorts.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </PillSelect>,
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="quiet" onPress={onSelectTitles}>
          {m.library_select_titles()}
        </Button>
        <Button onPress={onClose}>{m.library_show_titles({ count: shown })}</Button>
      </div>
    </Sheet>
  );
}
