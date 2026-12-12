// The Advanced statistics filters, as a bar or a sheet on phones.
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { m } from "../../i18n.ts";
import { watchMedia } from "../../platform/index.ts";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { activeCount, compareRange, type Filters, isChanged } from "./filters.ts";

const phoneQuery = watchMedia("(max-width: 639px)");

/** Whether the screen is a phone's width: the filters then move into a sheet. */
export function usePhone() {
  return useSyncExternalStore(phoneQuery.subscribe, phoneQuery.matches, () => false);
}

/** The values the filters can offer, from the data. */
export interface Facets {
  sources: string[];
  genres: number[];
  networks: string[];
  languages: string[];
  friends: { id: string; name: string }[];
}

const chip = (set: boolean) =>
  `flex min-h-[var(--size-tap)] max-w-full flex-none cursor-pointer items-center gap-2 rounded-full border px-4 t-label outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${set ? "border-transparent bg-accent-soft text-ink" : "border-hairline text-ink"}`;

const dateInput =
  "min-h-[var(--size-tap)] rounded-lg bg-field px-3 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent";

/** The names a source is shown by; every file import is "Import". */
export function sourceLabel(source: string): string {
  switch (source) {
    case "manual":
      return m.stats_src_manual();
    case "jellyfin":
      return m.stats_src_jellyfin();
    case "emby":
      return m.stats_src_emby();
    case "plex":
      return m.stats_src_plex();
    case "other":
      return m.stats_src_other();
    default:
      return m.stats_src_import();
  }
}

/** The source options: the named ones the person has, and one "Import" for all file imports. */
export function sourceOptions(sources: string[]): { value: string; label: string }[] {
  const named = ["manual", "jellyfin", "emby", "plex"].filter((s) => sources.includes(s));
  const imported = sources.some((s) => !["manual", "jellyfin", "emby", "plex"].includes(s));
  return [...named, ...(imported ? ["import"] : [])].map((value) => ({
    value,
    label: sourceLabel(value),
  }));
}

const isYear = (r: { from: string; to: string } | null) =>
  r?.from.endsWith("-01-01") && r.to.endsWith("-12-31") && r.from.slice(0, 4) === r.to.slice(0, 4)
    ? r.from.slice(0, 4)
    : null;

/** The names of the period and of what it is compared with ("2026", "2025"); `other` is null without a comparison. */
export function periodLabels(f: Filters, today: string): { own: string; other: string | null } {
  const own =
    f.period === "all"
      ? m.stats_all_time()
      : f.period === "12m"
        ? m.stats_f_last12()
        : f.period === "custom"
          ? f.from && f.to
            ? `${f.from} – ${f.to}`
            : m.stats_f_custom()
          : f.period;
  const c = compareRange(f, today);
  if (!c) return { own, other: null };
  const other = isYear(c) ?? (f.compare === "custom" ? `${c.from} – ${c.to}` : m.stats_f_before());
  return { own, other };
}

/** The text of the period chip: "2026 vs 2025". */
export function periodText(f: Filters, today: string): string {
  const { own, other } = periodLabels(f, today);
  return other ? m.stats_f_vs({ period: own, other }) : own;
}

/**
 * A chip that opens a panel under it (no overlay library: the panel is part of the page). Opening
 * moves focus to the first control; Escape closes it and returns focus to the chip; a press outside
 * or focus leaving the panel closes it. The panel moves left just enough to stay on screen.
 */
function Disclosure({
  trigger,
  label,
  set,
  disabled = false,
  disabledTitle,
  width,
  children,
}: {
  trigger: ReactNode;
  label: string;
  set: boolean;
  disabled?: boolean;
  /** Why the chip is disabled, shown as its title. */
  disabledTitle?: string;
  width: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    // Measured from its natural place (left edge on the chip), 16 px from the screen's edges.
    const el = panel.current;
    // The box's left edge and the panel's own width: the entry scale must not skew the measure.
    const left = box.current?.getBoundingClientRect().left ?? 0;
    const edge = document.documentElement.clientWidth - 16;
    el.style.left = `${Math.max(16 - left, Math.min(0, edge - (left + el.offsetWidth)))}px`;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    panel.current
      ?.querySelector<HTMLElement>("input, select, button, [href], [tabindex]:not([tabindex='-1'])")
      ?.focus();
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for focus leaving the panel
    <div
      ref={box}
      className="relative max-w-full"
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (open && next && !box.current?.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        title={disabled ? disabledTitle : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`${chip(set)} disabled:opacity-40`}
      >
        {trigger}
      </button>
      {open && (
        <section
          ref={panel}
          id={id}
          aria-label={label}
          className={`panel-in absolute top-full z-30 mt-2 rounded-2xl border border-hairline bg-surface-card shadow-dialog ${width}`}
        >
          {children}
        </section>
      )}
    </div>
  );
}

/** The period and the comparison, one chip that opens both. */
function PeriodControl({
  filters,
  years,
  today,
  onChange,
}: {
  filters: Filters;
  years: number[];
  today: string;
  onChange: (f: Filters) => void;
}) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  return (
    <Disclosure
      label={m.stats_f_period()}
      set={filters.period !== "all"}
      width="w-[min(22rem,calc(100vw-2rem))]"
      trigger={
        <>
          <span className="text-ink-muted">{m.stats_f_period()}</span>
          <span className="max-w-[16rem] truncate" title={periodText(filters, today)}>
            {periodText(filters, today)}
          </span>
          <ChevronDown size={16} aria-hidden="true" className="flex-none text-ink-muted" />
        </>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1.5">
          <span className="t-label">{m.stats_f_period()}</span>
          <PillSelect
            aria-label={m.stats_f_period()}
            value={filters.period}
            onChange={(e) => set({ period: e.target.value as Filters["period"] })}
          >
            <option value="all">{m.stats_all_time()}</option>
            <option value="12m">{m.stats_f_last12()}</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
            <option value="custom">{m.stats_f_custom()}</option>
          </PillSelect>
        </div>
        {filters.period === "custom" && (
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1.5 t-label">
              {m.stats_f_from()}
              <input
                type="date"
                className={dateInput}
                value={filters.from}
                max={filters.to || undefined}
                onChange={(e) => set({ from: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1.5 t-label">
              {m.stats_f_to()}
              <input
                type="date"
                className={dateInput}
                value={filters.to}
                min={filters.from || undefined}
                onChange={(e) => set({ to: e.target.value })}
              />
            </label>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="t-label">{m.stats_f_compare()}</span>
          <PillSelect
            aria-label={m.stats_f_compare()}
            value={filters.compare}
            onChange={(e) => set({ compare: e.target.value as Filters["compare"] })}
          >
            <option value="prev">{m.stats_f_prev()}</option>
            <option value="none">{m.stats_f_none()}</option>
            <option value="custom">{m.stats_f_custom()}</option>
          </PillSelect>
        </div>
        {filters.compare === "custom" && (
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1.5 t-label">
              {m.stats_f_compare_from()}
              <input
                type="date"
                className={dateInput}
                value={filters.compareFrom}
                max={filters.compareTo || undefined}
                onChange={(e) => set({ compareFrom: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1.5 t-label">
              {m.stats_f_compare_to()}
              <input
                type="date"
                className={dateInput}
                value={filters.compareTo}
                min={filters.compareFrom || undefined}
                onChange={(e) => set({ compareTo: e.target.value })}
              />
            </label>
          </div>
        )}
      </div>
    </Disclosure>
  );
}

/** Several of a list: a chip that opens the options as checkboxes. */
function MultiFilter({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  const names = options.filter((o) => selected.includes(o.value)).map((o) => o.label);
  return (
    <Disclosure
      label={label}
      set={selected.length > 0}
      disabled={options.length === 0}
      disabledTitle={m.stats_f_none_here()}
      width="max-h-80 w-[min(20rem,calc(100vw-2rem))] overflow-y-auto p-2"
      trigger={
        <>
          <span className="text-ink-muted">{label}</span>
          <span className="truncate">
            {names.length === 0
              ? m.stats_f_any()
              : names.length <= 2
                ? names.join(", ")
                : m.stats_f_selected({ count: names.length })}
          </span>
          <ChevronDown size={16} aria-hidden="true" className="flex-none text-ink-muted" />
        </>
      }
    >
      {options.map((o) => (
        <label
          key={o.value}
          className="flex min-h-[var(--size-tap)] cursor-pointer items-center gap-3 rounded-lg px-3 t-body hover:bg-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
        >
          <input
            type="checkbox"
            checked={selected.includes(o.value)}
            onChange={(e) =>
              onChange(
                e.target.checked ? [...selected, o.value] : selected.filter((v) => v !== o.value),
              )
            }
            className="size-5 flex-none accent-accent"
          />
          <span className="truncate">{o.label}</span>
        </label>
      ))}
    </Disclosure>
  );
}

function SelectFilter({
  label,
  value,
  onChange,
  options,
  all,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  all: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <PillSelect
        active={value !== ""}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={options.length === 0}
        title={options.length === 0 ? m.stats_f_none_here() : undefined}
      >
        <option value="">{`${label}: ${all}`}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {`${label}: ${o.label}`}
          </option>
        ))}
      </PillSelect>
    </div>
  );
}

/** The measure of the charts: hours or plays. */
function Measure({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  return (
    <Segmented
      label={m.stats_f_measure()}
      value={filters.measure}
      onChange={(measure) => onChange({ ...filters, measure })}
      options={[
        { value: "hours", label: m.stats_f_hours() },
        { value: "plays", label: m.stats_f_plays() },
      ]}
      joined
    />
  );
}

/** Type, source, genre, network, language, watched with and rewatches. */
function Fields({
  filters,
  facets,
  genreName,
  onChange,
  stacked,
}: {
  filters: Filters;
  facets: Facets;
  genreName: (id: number) => string;
  onChange: (f: Filters) => void;
  stacked: boolean;
}) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const names = new Intl.DisplayNames(undefined, { type: "language" });
  const language = (code: string) => {
    try {
      return names.of(code) ?? code;
    } catch {
      return code;
    }
  };
  return (
    <>
      <Segmented
        label={m.stats_f_type()}
        value={filters.type}
        onChange={(type) => set({ type })}
        options={[
          { value: "all", label: m.stats_f_type_all() },
          { value: "tv", label: m.kind_series() },
          { value: "movie", label: m.kind_films() },
        ]}
      />
      <MultiFilter
        label={m.stats_f_source()}
        options={sourceOptions(facets.sources)}
        selected={filters.sources}
        onChange={(sources) => set({ sources })}
      />
      <MultiFilter
        label={m.stats_f_genre()}
        options={facets.genres
          .map((id) => ({ value: String(id), label: genreName(id) }))
          .filter((o) => o.label)}
        selected={filters.genres.map(String)}
        onChange={(v) => set({ genres: v.map(Number) })}
      />
      <MultiFilter
        label={m.stats_f_network()}
        options={facets.networks.map((n) => ({ value: n, label: n }))}
        selected={filters.networks}
        onChange={(networks) => set({ networks })}
      />
      <SelectFilter
        label={m.stats_f_language()}
        value={filters.language}
        onChange={(language) => set({ language })}
        options={facets.languages.map((l) => ({ value: l, label: language(l) }))}
        all={m.stats_f_any()}
      />
      <SelectFilter
        label={m.stats_f_with()}
        value={filters.withId}
        onChange={(withId) => set({ withId })}
        options={facets.friends.map((f) => ({ value: f.id, label: f.name }))}
        all={m.stats_f_anyone()}
      />
      <div className={`flex items-center gap-2 ${stacked ? "justify-between" : ""}`}>
        <span className="t-label">{m.stats_f_rewatches()}</span>
        <Toggle
          label={m.stats_f_rewatches()}
          isSelected={filters.rewatches}
          onChange={(rewatches) => set({ rewatches })}
        />
      </div>
    </>
  );
}

/**
 * The filter bar above the Advanced cards. On a desktop it is one wrapping row; on a phone the
 * period, comparison and measure stay in the row and the rest moves into one "Filters · n" sheet
 * with Clear and "Show n viewings".
 */
export function FilterBar({
  filters,
  facets,
  years,
  today,
  viewings,
  genreName,
  onChange,
  onClear,
  open,
  onOpenChange,
}: {
  filters: Filters;
  facets: Facets;
  years: number[];
  today: string;
  /** How many viewings the filters leave, for the sheet's button. */
  viewings: number;
  genreName: (id: number) => string;
  onChange: (f: Filters) => void;
  onClear: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const phone = usePhone();
  const n = activeCount(filters);
  const clear = isChanged(filters) && (
    <button
      type="button"
      onClick={onClear}
      className="min-h-[var(--size-tap)] rounded-full px-2 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
    >
      {m.stats_f_clear()}
    </button>
  );
  if (phone) {
    return (
      // biome-ignore lint/a11y/useSemanticElements: a labelled row of controls, not a form group
      <div
        role="group"
        aria-label={m.stats_f_filters()}
        className="flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          className={`${chip(n > 0)} bg-raised`}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          {n > 0 ? m.stats_f_filters_n({ count: n }) : m.stats_f_filters()}
        </button>
        <PeriodControl filters={filters} years={years} today={today} onChange={onChange} />
        <Measure filters={filters} onChange={onChange} />
        <Sheet isOpen={open} onOpenChange={onOpenChange} title={m.stats_f_filters()}>
          <div className="flex flex-col items-start gap-4">
            <Fields
              filters={filters}
              facets={facets}
              genreName={genreName}
              onChange={onChange}
              stacked
            />
            <div className="flex w-full items-center justify-between gap-3 pt-2">
              {clear || <span />}
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="min-h-[var(--size-tap)] rounded-full bg-accent px-5 t-label text-on-accent outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {m.stats_f_show({ viewings: m.count_viewings({ count: viewings }) })}
              </button>
            </div>
          </div>
        </Sheet>
      </div>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled row of controls, not a form group
    <div
      role="group"
      aria-label={m.stats_f_filters()}
      className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-card p-3"
    >
      <PeriodControl filters={filters} years={years} today={today} onChange={onChange} />
      <Fields
        filters={filters}
        facets={facets}
        genreName={genreName}
        onChange={onChange}
        stacked={false}
      />
      <Measure filters={filters} onChange={onChange} />
      {clear}
    </div>
  );
}
