// The Watched diary, grouped by day and month.
import { PRODUCT_NAME, type Reaction } from "@dimfall/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, RotateCcw, Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { dayToIso, episodeCode, formatDate, todayIn, viewingDay } from "../../lib.ts";
import { storage } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { FilterLine, FilterRow, FilterSheet } from "../../ui/FilterRow.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import { OpinionSheet } from "../opinions/OpinionSheet.tsx";
import { keys } from "../tracking/keys.ts";
import { useDiary, usePreferences } from "../tracking/queries.ts";
import { EMOJI, reactionName } from "../tracking/ReactionPrompt.tsx";

type Kind = "all" | "movie" | "tv";
type Layout = "list" | "grid";
type Row = NonNullable<ReturnType<typeof useDiary>["data"]>["pages"][number]["items"][number];

/** One line of a day: a single viewing, or several episodes of one series (a binge). */
export type Entry = { type: "one"; row: Row } | { type: "binge"; titleKey: string; rows: Row[] };

const monthName = (month: string) => {
  const [y = 0, mo = 1] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(y, mo - 1, 15));
};

const weekday = (day: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );

/** "2 episodes · 1 film": the part of a month that is not zero. */
const summary = (c: { episodes: number; films: number }) =>
  [
    c.episodes ? m.count_episodes({ count: c.episodes }) : "",
    c.films ? m.count_films({ count: c.films }) : "",
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * The entries of one day: the episodes of a series watched that day fold into one binge, where
 * that series first comes in the day; films and lone episodes stay single.
 */
export function entriesOf(rows: Row[]): Entry[] {
  const out: Entry[] = [];
  const binges = new Map<string, Row[]>();
  for (const r of rows) {
    if (r.kind !== "tv") {
      out.push({ type: "one", row: r });
      continue;
    }
    const have = binges.get(r.titleKey);
    if (have) {
      have.push(r);
      continue;
    }
    const list = [r];
    binges.set(r.titleKey, list);
    out.push({ type: "binge", titleKey: r.titleKey, rows: list });
  }
  return out.map((e) =>
    e.type === "binge" && e.rows.length === 1 && e.rows[0] ? { type: "one", row: e.rows[0] } : e,
  );
}

/** "S1E1–E5" for a run in one season, otherwise the number of episodes. */
export function rangeLabel(rows: Row[]): string {
  const eps = rows
    .map((r) => ({ s: r.season ?? 0, n: r.number ?? 0 }))
    .sort((a, b) => a.s - b.s || a.n - b.n);
  const first = eps[0];
  const last = eps.at(-1);
  if (!first || !last) return "";
  const oneSeason = eps.every((e) => e.s === first.s);
  const unbroken = eps.every((e, i) => i === 0 || e.n - (eps[i - 1]?.n ?? e.n) <= 1);
  if (oneSeason && unbroken) {
    return first.n === last.n
      ? episodeCode(first.s, first.n)
      : `${episodeCode(first.s, first.n)}–E${last.n}`;
  }
  const count = m.count_episodes({ count: rows.length });
  return oneSeason ? `S${first.s} · ${count}` : count;
}

/** "with Sam" for a viewing shared with friends; "asked Sam" while they have not answered. */
function WatchedWith({ row }: { row: Row }) {
  const all = row.with ?? [];
  const done = all.filter((w) => w.status === "approved").map((w) => w.name);
  const asked = all.filter((w) => w.status === "pending").map((w) => w.name);
  if (done.length === 0 && asked.length === 0) return null;
  return (
    <>
      {done.length > 0 && (
        <span className="flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 t-micro text-accent">
          <Users size={12} aria-hidden="true" />
          {m.diary_with({ names: done.join(", ") })}
        </span>
      )}
      {asked.length > 0 && (
        <span className="rounded-full bg-raised px-2 py-0.5 t-micro text-ink-muted">
          {m.diary_with_pending({ names: asked.join(", ") })}
        </span>
      )}
    </>
  );
}

/** The episode, and what the row does not show elsewhere: the date, the rating, the source. */
function Meta({ row, date, rating }: { row: Row; date: boolean; rating: boolean }) {
  return (
    <span className="t-meta text-ink-muted">
      {[
        row.kind === "tv" ? episodeCode(row.season ?? 0, row.number ?? 0) : "",
        date && row.watchedAt
          ? formatDate(row.precision === "exact" ? row.watchedAt : row.watchedAt.slice(0, 10))
          : "",
        rating && row.rating !== null ? `★ ${row.rating}` : "",
        row.source !== "manual" ? sourceName(row.source) : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

const badge =
  "flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-full bg-ground/80 px-1.5 t-micro backdrop-blur-sm";

/** On a poster in the grid: my rating, a rewatch, my reaction and who I watched it with. */
function Badges({ row }: { row: Row }) {
  const together = (row.with ?? []).some((w) => w.status === "approved");
  if (row.rating === null && row.rewatchNo <= 1 && !row.reaction && !together) return null;
  return (
    <span className="pointer-events-none absolute inset-x-1.5 bottom-2.5 flex items-end justify-between gap-1">
      <span>
        {row.rating !== null && <span className={`${badge} text-accent`}>★ {row.rating}</span>}
      </span>
      <span className="flex gap-1">
        {row.rewatchNo > 1 && (
          <span role="img" aria-label={m.diary_rewatch()} className={`${badge} text-ink`}>
            <RotateCcw size={12} aria-hidden="true" />
          </span>
        )}
        {together && (
          <span role="img" aria-label={m.diary_together()} className={`${badge} text-accent`}>
            <Users size={12} aria-hidden="true" />
          </span>
        )}
        {row.reaction && (
          <span role="img" aria-label={reactionName(row.reaction)} className={badge}>
            {EMOJI[row.reaction as Reaction] ?? ""}
          </span>
        )}
      </span>
    </span>
  );
}

/**
 * Library → Watched: the diary, month by month and day by day (the day's number and
 * weekday on the left, Letterboxd), as a list or a poster grid. Episodes of one series on one day
 * fold into one binge ("S1E1–E5") that opens to its viewings. A Select mode changes dates or
 * removes viewings in bulk; a binge selects all its viewings at once. Episode names are not shown
 * here: the diary is a list of what you watched, not a place for spoilers.
 */
/** Where a viewing came from, in words: the app itself, a media server or an import. */
/** Storage key: the diary as a list or a grid, per device. */
const DIARY_LAYOUT = "diary-layout";

const SOURCES: Record<string, () => string> = {
  manual: () => m.diary_source_manual(),
  jellyfin: () => "Jellyfin",
  emby: () => "Emby",
  plex: () => "Plex",
  trakt: () => "Trakt",
  tvtime: () => "TV Time",
  netflix: () => "Netflix",
  letterboxd: () => "Letterboxd",
  imdb: () => "IMDb",
  dimfall: () => m.diary_source_export({ product: PRODUCT_NAME }),
  csv: () => m.diary_source_csv(),
};
const sourceName = (s: string) => {
  const k = s.startsWith("import:") ? s.slice("import:".length) : s;
  return SOURCES[k]?.() ?? k;
};

/** The diary of what I watched, for all titles, films or series. */
export function DiaryView({ kind, type }: { kind: Kind; type?: ReactNode }) {
  // A phone has one row: the type and Filters; from a tablet up all of it fits in the row.
  const roomy = useMedia("(min-width: 768px)");
  const [filters, setFilters] = useState(false);
  const prefs = usePreferences();
  const tz = prefs.data?.timezone ?? null;
  const toast = useToast();
  const client = useQueryClient();
  const [source, setSource] = useState("all");
  const [layout, setLayout] = useState<Layout>(() =>
    storage.get(DIARY_LAYOUT) === "grid" ? "grid" : "list",
  );
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [dating, setDating] = useState(false);
  const [opened, setOpened] = useState<Row | null>(null);
  // Binges unfolded in the list, and the one shown in a sheet from the grid.
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [binge, setBinge] = useState<Row[] | null>(null);
  const [day, setDay] = useState(todayIn(tz));
  const { data, isPending, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useDiary(kind, source);

  const rows = (data?.pages ?? []).flatMap((p) => p.items);
  const first = data?.pages[0];
  const sources = first?.sources ?? [];
  const summaries = new Map((first?.months ?? []).map((x) => [x.month, x]));
  const dated = rows.filter((r) => r.watchedAt !== null);
  const undated = rows.filter((r) => r.watchedAt === null);
  const groups: { month: string; days: { day: string; rows: Row[] }[] }[] = [];
  for (const r of dated) {
    const d = viewingDay(r.watchedAt as string, r.precision, tz);
    const month = d.slice(0, 7);
    let g = groups.at(-1);
    if (g?.month !== month) {
      g = { month, days: [] };
      groups.push(g);
    }
    const last = g.days.at(-1);
    if (last?.day === d) last.rows.push(r);
    else g.days.push({ day: d, rows: [r] });
  }

  const eventIds = picked.flatMap((id) => rows.find((r) => r.id === id)?.eventIds ?? []);
  const done = (message: string, undo?: () => void) => {
    toast.show(undo ? { message, actionLabel: m.undo(), onAction: undo } : { message });
    setSelecting(false);
    setPicked([]);
    setDating(false);
    for (const k of [keys.diary, keys.library, keys.upNext]) {
      void client.invalidateQueries({ queryKey: k });
    }
    void client.invalidateQueries({ queryKey: ["title-state"] });
  };
  const failed = () => toast.show({ message: m.diary_failed() });
  const count = (n: number) => m.count_viewings({ count: n });

  const change = useMutation({
    mutationFn: async (to: { watchedAt: string | null; precision: "day" | "unknown" }) =>
      unwrap(await api.PATCH("/events", { body: { ids: eventIds, ...to } })),
    onSuccess: () => done(m.diary_changed({ viewings: count(picked.length) })),
    onError: failed,
  });
  const restore = useMutation<unknown, Error, { ids: string[]; titleKeys: string[] }>({
    mutationKey: mutationKeys.restoreEvents,
  });
  const remove = useMutation({
    mutationFn: async () => unwrap(await api.DELETE("/events", { body: { ids: eventIds } })),
    onSuccess: () => {
      const ids = eventIds;
      const titleKeys = [
        ...new Set(rows.filter((r) => picked.includes(r.id)).map((r) => r.titleKey)),
      ];
      done(m.diary_deleted({ viewings: count(picked.length) }), () =>
        restore.mutate({ ids, titleKeys }),
      );
    },
    onError: failed,
  });

  const toggle = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  // A binge's checkbox: all its viewings on, or all off when they all were.
  const toggleAll = (ids: string[]) =>
    setPicked((cur) =>
      ids.every((id) => cur.includes(id))
        ? cur.filter((x) => !ids.includes(x))
        : [...cur, ...ids.filter((id) => !cur.includes(id))],
    );
  const unfold = (id: string) =>
    setUnfolded((cur) => {
      const n = new Set(cur);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= todayIn(tz);

  const checkbox = (label: string, ids: string[]) => {
    const all = ids.every((id) => picked.includes(id));
    const some = !all && ids.some((id) => picked.includes(id));
    return (
      <input
        type="checkbox"
        aria-label={label}
        checked={all}
        ref={(el) => {
          if (el) el.indeterminate = some;
        }}
        onChange={() => (ids.length === 1 && ids[0] ? toggle(ids[0]) : toggleAll(ids))}
        className="mt-4 size-5 flex-none accent-[var(--c-accent)]"
      />
    );
  };

  /** One viewing. In the list under a day, the date is the day's; in the grid it is on the row. */
  const renderRow = (r: Row, as: Layout = layout, underDay = false) => {
    const code = r.kind === "tv" ? episodeCode(r.season ?? 0, r.number ?? 0) : "";
    const label =
      r.kind === "tv"
        ? m.diary_select_label({ title: r.title, code })
        : m.diary_select_label_film({ title: r.title });
    const body =
      as === "grid" ? (
        <span className="flex flex-col gap-2">
          <span className="relative block">
            <Poster path={r.posterPath} title={r.title} size="grid" />
            <Badges row={r} />
          </span>
          <span className="t-row-title line-clamp-2">{r.title}</span>
          <Meta row={r} date rating={false} />
        </span>
      ) : (
        <span className="flex items-center gap-4">
          <Poster path={r.posterPath} title={r.title} size="row" />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="t-row-title line-clamp-2">{r.title}</span>
            <Meta row={r} date={!underDay} rating />
            <span className="flex flex-wrap items-center gap-2">
              {r.rewatchNo > 1 && (
                <span className="rounded-full bg-raised px-2 py-0.5 t-micro">
                  {m.diary_rewatch()}
                </span>
              )}
              {r.reaction && (
                <span role="img" aria-label={reactionName(r.reaction)}>
                  {EMOJI[r.reaction as Reaction] ?? ""}
                </span>
              )}
              <WatchedWith row={r} />
            </span>
          </span>
        </span>
      );
    return (
      <li key={r.id} className="flex items-start gap-3">
        {selecting && checkbox(label, [r.id])}
        <div className="min-w-0 flex-1">
          {selecting ? (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => toggle(r.id)}
              className="block w-full rounded-lg py-2 text-left outline-hidden lg:px-2"
            >
              {body}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setBinge(null);
                setOpened(r);
              }}
              className="block w-full rounded-lg py-2 text-left outline-hidden transition-transform duration-[var(--duration-instant)] hover:bg-hover active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-accent lg:px-2"
            >
              {body}
            </button>
          )}
        </div>
      </li>
    );
  };

  /** Several episodes of one series on one day, as one entry that opens to its viewings. */
  const renderBinge = (rs: Row[], id: string) => {
    const head = rs[0] as Row;
    const range = rangeLabel(rs);
    const ids = rs.map((r) => r.id);
    const open = unfolded.has(id);
    const label = m.diary_select_label({ title: head.title, code: range });
    const countBadge = (
      <span className="absolute -top-1.5 -right-1.5 rounded-full bg-accent px-1.5 t-micro text-on-accent shadow-float">
        {rs.length}
      </span>
    );
    if (layout === "grid") {
      return (
        <li key={id} className="flex items-start gap-3">
          {selecting && checkbox(label, ids)}
          <button
            type="button"
            onClick={() => (selecting ? toggleAll(ids) : setBinge(rs))}
            aria-label={m.diary_binge_open({ title: head.title, range })}
            className="block min-w-0 flex-1 rounded-lg py-2 text-left outline-hidden transition-transform duration-[var(--duration-instant)] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent lg:px-2"
          >
            <span className="flex flex-col gap-2">
              <span className="relative block">
                {/* A stack: the poster over the edge of a second one, for several viewings. */}
                <span
                  aria-hidden="true"
                  className="absolute inset-0 translate-x-1 -translate-y-1 rounded-md bg-raised-2"
                />
                <span className="relative block">
                  <Poster path={head.posterPath} title={head.title} size="grid" />
                </span>
                {countBadge}
              </span>
              <span className="t-row-title line-clamp-2">{head.title}</span>
              <span className="t-meta text-ink-muted">{range}</span>
            </span>
          </button>
        </li>
      );
    }
    return (
      <li key={id} className="flex flex-col">
        <div className="flex items-start gap-3">
          {selecting && checkbox(label, ids)}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => unfold(id)}
            className="block min-w-0 flex-1 rounded-lg py-2 text-left outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent lg:px-2"
          >
            <span className="flex items-center gap-4">
              <span className="relative flex-none">
                <Poster path={head.posterPath} title={head.title} size="row" />
                {countBadge}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="t-row-title line-clamp-2">{head.title}</span>
                <span className="t-meta text-ink-muted">
                  {/* "S1 · 2 episodes" already says how many. */}
                  {range.endsWith(m.count_episodes({ count: rs.length }))
                    ? range
                    : `${range} · ${m.count_episodes({ count: rs.length })}`}
                </span>
              </span>
              <ChevronDown
                size={20}
                aria-hidden="true"
                className={`flex-none text-ink-muted transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${open ? "rotate-180" : ""}`}
              />
            </span>
          </button>
        </div>
        {open && (
          <ul className="open-in ml-6 flex flex-col border-l border-hairline pl-3">
            {rs.map((r) => renderRow(r, "list", true))}
          </ul>
        )}
      </li>
    );
  };

  const renderEntries = (dayRows: Row[], dayKey: string, underDay: boolean) =>
    entriesOf(dayRows).map((e) =>
      e.type === "one"
        ? renderRow(e.row, layout, underDay)
        : renderBinge(e.rows, `${dayKey}:${e.titleKey}`),
    );

  const layoutSwitch = (
    <Segmented
      label={m.diary_layout()}
      value={layout}
      onChange={(v) => {
        setLayout(v);
        storage.set(DIARY_LAYOUT, v);
      }}
      options={[
        { value: "list", label: m.diary_list() },
        { value: "grid", label: m.diary_grid() },
      ]}
    />
  );
  const sourceSelect = sources.length > 1 && (
    <PillSelect
      aria-label={m.diary_source()}
      value={source}
      onChange={(e) => setSource(e.target.value)}
      active={source !== "all"}
    >
      <option value="all">{m.diary_all_sources()}</option>
      {sources.map((s) => (
        <option key={s} value={s}>
          {sourceName(s)}
        </option>
      ))}
    </PillSelect>
  );
  const selectButton = !selecting && rows.length > 0 && (
    <Button variant={roomy ? "secondary" : "quiet"} onPress={() => setSelecting(true)}>
      {m.diary_select()}
    </Button>
  );

  const gridClass =
    "grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9";
  const listClass = "grid gap-x-10 lg:grid-cols-2 2xl:grid-cols-3";

  return (
    <div className="flex flex-col gap-6">
      {roomy ? (
        <div className="flex flex-wrap items-center gap-3">
          {type}
          {sourceSelect}
          <div className="ml-auto flex items-center gap-2">
            {layoutSwitch}
            {selectButton}
          </div>
        </div>
      ) : (
        <FilterRow
          start={type}
          chips={
            source === "all"
              ? []
              : [{ id: "source", label: sourceName(source), onRemove: () => setSource("all") }]
          }
          onFilters={() => setFilters(true)}
          onClear={() => setSource("all")}
        />
      )}
      {filters && !roomy && (
        <FilterSheet
          onClose={() => setFilters(false)}
          onClear={source === "all" ? undefined : () => setSource("all")}
          done={m.filters_done()}
        >
          {sourceSelect && <FilterLine label={m.diary_source()}>{sourceSelect}</FilterLine>}
          <FilterLine label={m.diary_layout()}>{layoutSwitch}</FilterLine>
        </FilterSheet>
      )}

      {isPending && (
        <ul aria-label={m.diary_loading()} className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-4 py-2">
              <Skeleton className="h-10 w-10 flex-none" />
              <Skeleton style={{ width: "var(--size-poster-row)", aspectRatio: "2 / 3" }} />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-1/3" />
              </div>
            </li>
          ))}
        </ul>
      )}

      {isError && <ErrorState body={m.diary_error()} onRetry={() => void refetch()} />}

      {data && rows.length === 0 && (
        <EmptyState
          title={m.diary_empty_title()}
          body={m.diary_empty_body()}
          action={{ to: "/import", label: m.import_link() }}
        />
      )}

      {groups.map((g, first) => (
        <section key={g.month} aria-label={monthName(g.month)} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* On a phone the month's totals stand under its name, so Select fits beside them. */}
            <div className="flex flex-1 flex-col md:flex-row md:items-baseline md:justify-between md:gap-2">
              <h2 className="t-section-title">{monthName(g.month)}</h2>
              {summaries.get(g.month) && (
                <span className="t-meta text-ink-muted">
                  {summary(summaries.get(g.month) as never)}
                </span>
              )}
            </div>
            {!roomy && first === 0 && selectButton}
          </div>
          {layout === "grid" ? (
            <ul className={gridClass}>
              {g.days.flatMap((d) => renderEntries(d.rows, d.day, false))}
            </ul>
          ) : (
            <div className="flex flex-col divide-y divide-hairline">
              {g.days.map((d) => (
                <div
                  key={d.day}
                  className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-3 py-1 sm:grid-cols-[3.5rem_minmax(0,1fr)]"
                >
                  {/* The day, large, with its weekday: the diary's left column. */}
                  <div aria-hidden="true" className="flex flex-col items-center pt-3 text-center">
                    <span className="t-large-title tabular-nums leading-none">
                      {Number(d.day.slice(8))}
                    </span>
                    <span className="t-micro mt-1 uppercase tracking-[0.08em] text-ink-muted">
                      {weekday(d.day)}
                    </span>
                  </div>
                  <ul aria-label={formatDate(d.day)} className={listClass}>
                    {renderEntries(d.rows, d.day, true)}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}

      {undated.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="t-section-title">{m.diary_unknown_title({ count: undated.length })}</h2>
            {!roomy && groups.length === 0 && selectButton}
          </div>
          <p className="t-meta text-ink-muted">{m.diary_unknown_note()}</p>
          <ul className={layout === "grid" ? gridClass : listClass}>
            {undated.map((r) => renderRow(r))}
          </ul>
        </section>
      )}

      {hasNextPage && (
        <div>
          <Button
            variant="secondary"
            onPress={() => void fetchNextPage()}
            isDisabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? m.loading() : m.show_more()}
          </Button>
        </div>
      )}

      {selecting && (
        <div className="sticky bottom-[calc(var(--tabbar-height,0px)+var(--space-3))] z-30 flex flex-wrap items-center gap-3 rounded-xl bg-surface-card p-3 shadow-float">
          <span className="t-label">{m.diary_selected({ count: picked.length })}</span>
          <Button
            variant="secondary"
            isDisabled={picked.length === 0}
            onPress={() => setDating(true)}
          >
            {m.diary_change_date()}
          </Button>
          <Button
            variant="secondary"
            isDisabled={picked.length === 0 || remove.isPending}
            onPress={() => remove.mutate()}
          >
            {m.diary_delete()}
          </Button>
          <Button
            variant="quiet"
            onPress={() => {
              setSelecting(false);
              setPicked([]);
            }}
          >
            {m.diary_cancel()}
          </Button>
        </div>
      )}

      {binge?.[0] && (
        <Sheet
          isOpen
          onOpenChange={(o) => !o && setBinge(null)}
          title={`${binge[0].title} ${rangeLabel(binge)}`}
        >
          <ul className="flex flex-col">{binge.map((r) => renderRow(r, "list"))}</ul>
        </Sheet>
      )}

      {opened && (
        <OpinionSheet
          isOpen
          onOpenChange={(o) => !o && setOpened(null)}
          titleKey={opened.titleKey as `tv:${number}`}
          target={opened.kind === "tv" ? `episode:${opened.episodeId}` : opened.titleKey}
          subject={
            opened.kind === "tv"
              ? `${opened.title} ${episodeCode(opened.season ?? 0, opened.number ?? 0)}`
              : opened.title
          }
          showTitleLink
        />
      )}

      <Sheet isOpen={dating} onOpenChange={setDating} title={m.diary_change_date()}>
        <input
          type="date"
          aria-label={m.sheet_date_watched()}
          aria-invalid={!valid}
          value={day}
          max={todayIn(tz)}
          onChange={(e) => setDay(e.target.value)}
          className="min-h-[var(--size-tap)] field px-3 t-secondary outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        />
        {!valid && (
          <p role="alert" className="t-meta text-danger">
            {m.sheet_future_date()}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button
            isDisabled={!valid || change.isPending}
            onPress={() => change.mutate({ watchedAt: dayToIso(day), precision: "day" })}
          >
            {m.diary_set_date()}
          </Button>
          <Button
            variant="quiet"
            isDisabled={change.isPending}
            onPress={() => change.mutate({ watchedAt: null, precision: "unknown" })}
          >
            {m.sheet_dont_remember()}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
