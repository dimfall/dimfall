// The Advanced statistics filters, as a bar or a sheet on phones.
import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { m } from "../../i18n.ts";
import { type FilterChip, FilterRow, FilterSheet } from "../../ui/FilterRow.tsx";
import { KindSwitch } from "../../ui/KindSwitch.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import { compareRange, type Filters } from "./filters.ts";

/** The values the filters can offer, from the data. */
export interface Facets {
  sources: string[];
  genres: number[];
  networks: string[];
  languages: string[];
  friends: { id: string; name: string }[];
}

const chip = (set: boolean) =>
  `flex min-h-[var(--size-tap)] max-w-full flex-none cursor-pointer items-center gap-2 rounded-full border px-3 xl:px-4 t-label outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${set ? "border-transparent bg-accent-soft text-ink" : "border-hairline text-ink"}`;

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
          {/* Below a desktop the row has no room for the word: the years say enough. */}
          <span className="text-ink-muted max-xl:sr-only">{m.stats_f_period()}</span>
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
      compact
    />
  );
}

function languageName(code: string) {
  try {
    return new Intl.DisplayNames(undefined, { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** What is on behind Filters, one chip each with the way to take it off. */
function chipsOf(
  filters: Filters,
  facets: Facets,
  genreName: (id: number) => string,
  onChange: (f: Filters) => void,
): FilterChip[] {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const chip = (id: string, label: string, patch: Partial<Filters>) => ({
    id,
    label,
    onRemove: () => set(patch),
  });
  return [
    ...filters.sources.map((v) =>
      chip(`src-${v}`, sourceLabel(v), { sources: filters.sources.filter((x) => x !== v) }),
    ),
    ...filters.genres.map((v) =>
      chip(`genre-${v}`, genreName(v) || m.stats_f_genre(), {
        genres: filters.genres.filter((x) => x !== v),
      }),
    ),
    ...filters.networks.map((v) =>
      chip(`net-${v}`, v, { networks: filters.networks.filter((x) => x !== v) }),
    ),
    ...(filters.language
      ? [chip("language", languageName(filters.language), { language: "" })]
      : []),
    ...(filters.withId
      ? [
          chip(
            "with",
            `${m.stats_f_with()}: ${facets.friends.find((f) => f.id === filters.withId)?.name ?? "…"}`,
            { withId: "" },
          ),
        ]
      : []),
    ...(filters.rewatches
      ? []
      : [chip("rewatches", m.stats_f_no_rewatches(), { rewatches: true })]),
  ];
}

/** What sits behind Filters: source, genre, network, language, watched with and rewatches. */
function Fields({
  filters,
  facets,
  genreName,
  onChange,
}: {
  filters: Filters;
  facets: Facets;
  genreName: (id: number) => string;
  onChange: (f: Filters) => void;
}) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  return (
    <>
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
        options={facets.languages.map((l) => ({ value: l, label: languageName(l) }))}
        all={m.stats_f_any()}
      />
      <SelectFilter
        label={m.stats_f_with()}
        value={filters.withId}
        onChange={(withId) => set({ withId })}
        options={facets.friends.map((f) => ({ value: f.id, label: f.name }))}
        all={m.stats_f_anyone()}
      />
      <div className="flex w-full items-center justify-between gap-2">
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
 * The filters above the Advanced cards: the period, the type and hours or plays stay in view, the
 * rest is behind Filters, and what is on stands under the row. One row from 768 px, two on a phone.
 */
export function FilterBar({
  filters,
  facets,
  years,
  today,
  viewings,
  genreName,
  onChange,
  open,
  onOpenChange,
}: {
  filters: Filters;
  facets: Facets;
  years: number[];
  today: string;
  /** How many viewings the filters leave, for the sheet's button; unknown while loading. */
  viewings: number | undefined;
  genreName: (id: number) => string;
  onChange: (f: Filters) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const phone = !useMedia("(min-width: 768px)");
  const chips = chipsOf(filters, facets, genreName, onChange);
  // Clearing what is behind Filters leaves what is in view.
  const clear = () =>
    onChange({
      ...filters,
      sources: [],
      genres: [],
      networks: [],
      language: "",
      withId: "",
      rewatches: true,
    });
  const type = (
    <KindSwitch value={filters.type} onChange={(t) => onChange({ ...filters, type: t })} />
  );
  const period = (
    <PeriodControl filters={filters} years={years} today={today} onChange={onChange} />
  );
  const measure = <Measure filters={filters} onChange={onChange} />;
  const shown =
    viewings === undefined
      ? ""
      : m.stats_f_show({ viewings: m.count_viewings({ count: viewings }) });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled row of controls, not a form group
    <div role="group" aria-label={m.stats_f_filters()}>
      <FilterRow
        start={
          phone ? (
            type
          ) : (
            <>
              {period}
              {type}
              {measure}
            </>
          )
        }
        second={
          phone ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {period}
              {measure}
            </div>
          ) : null
        }
        chips={chips}
        onFilters={() => onOpenChange(true)}
        onClear={clear}
      />
      {open && (
        <FilterSheet
          onClose={() => onOpenChange(false)}
          onClear={chips.length ? clear : undefined}
          done={shown || m.stats_f_show_unknown()}
          announce={shown}
        >
          <div className="flex flex-col items-start gap-4">
            <Fields filters={filters} facets={facets} genreName={genreName} onChange={onChange} />
          </div>
        </FilterSheet>
      )}
    </div>
  );
}
