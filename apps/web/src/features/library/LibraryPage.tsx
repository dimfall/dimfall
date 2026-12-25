// The Library screen: my titles by status, and the switch to the diary.
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import {
  ArrowUpDown,
  BarChart3,
  LayoutGrid,
  List,
  ListChecks,
  SlidersHorizontal,
} from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { m } from "../../i18n.ts";
import { episodeCode, formatDate, todayIn } from "../../lib.ts";
import { storage } from "../../platform/index.ts";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { FilterLine, FilterRow, FilterSheet } from "../../ui/FilterRow.tsx";
import { KindSwitch } from "../../ui/KindSwitch.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TabSwitch } from "../../ui/TabSwitch.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import type { Dating } from "../title/MarkSheet.tsx";
import {
  filmStatusLabels,
  seriesStatusLabels,
  useLibrary,
  usePreferences,
} from "../tracking/queries.ts";
import { useMark } from "../tracking/useMark.tsx";
import { DiaryView } from "./DiaryView.tsx";
import { FilterColumn, FiltersSheet, type Type } from "./Filters.tsx";
import { loadTitle } from "./marking.ts";
import { filterItems, type Item, nextEpisodes, ORDER, planTitle, statusCounts } from "./model.ts";
import { type MenuAction, RowMenu } from "./RowMenu.tsx";
import { type Group, type MenuRequest, TitleList } from "./TitleList.tsx";
import { useListFilter } from "./useListFilter.ts";

// These load when first needed, to keep them out of the first screens.
const DetailsPanel = lazy(() =>
  import("./DetailsPanel.tsx").then((x) => ({ default: x.DetailsPanel })),
);
const SelectionBar = lazy(() =>
  import("./SelectionBar.tsx").then((x) => ({ default: x.SelectionBar })),
);
const MarkSheet = lazy(() =>
  import("../title/MarkSheet.tsx").then((x) => ({ default: x.MarkSheet })),
);
const AddToList = lazy(() =>
  import("../lists/AddToList.tsx").then((x) => ({ default: x.AddToList })),
);

type Kind = "all" | "movie" | "tv";
interface Search {
  view?: View;
  status?: string;
  type?: "movie" | "tv";
  list?: string;
  /** The title shown beside the list. */
  open?: string;
}
type View = "titles" | "watched";
type Sort = "status" | "watched" | "added" | "az";
type Layout = "list" | "grid";
const LAYOUT = "library-layout";
const SORT = "library-sort";
const SORT_VALUES: Sort[] = ["status", "watched", "added", "az"];

/**
 * Library, the Titles side: everything I track, grouped by status with a count each,
 * as rows or a wall of posters (Letterboxd, Trakt), with one control to sort and filter. The
 * Watched side is the diary (DiaryView); a switch picks the side.
 */
const headerLink =
  "inline-flex min-h-[var(--size-tap)] min-w-[var(--size-tap)] items-center justify-center gap-2 rounded-full border border-hairline bg-raised px-3 t-label text-ink outline-hidden hover:border-ink-muted focus-visible:outline-2 focus-visible:outline-accent sm:px-4";

const rowOf = (key: string) =>
  document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`);

/** The Library screen. */
export function LibraryPage() {
  // What is shown is in the address, so going back from a title lands on the same place.
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ strict: false }) as Search;
  // Below 768 px the screen is the phone's; from 1024 px the filters get a column of their own.
  const roomy = useMedia("(min-width: 768px)");
  const desktop = useMedia("(min-width: 1024px)");
  // From here the filter column stays beside an open panel.
  const broad = useMedia("(min-width: 1280px)");
  const view: View = search.view ?? "titles";
  // One status at a time (Watching, Up to date...), also in the address so back keeps it.
  const only = search.status && ORDER.includes(search.status) ? search.status : "";
  const type: Type = search.type ?? "";
  const list = roomy ? (search.list ?? "") : "";
  const open = desktop ? search.open : undefined;
  const go = (next: Partial<Record<keyof Search, string>>, o: { push?: boolean } = {}) => {
    const all = { ...search, ...next };
    const panel = (router.history.location.state as { panel?: boolean }).panel;
    void navigate({
      to: "/library",
      search: Object.fromEntries(
        Object.entries(all).filter(([k, v]) => v && !(k === "view" && v === "titles")),
      ),
      replace: !o.push,
      // Back from a panel that was pushed closes it; the flag says it was.
      state: (prev) => ({ ...prev, panel: all.open ? o.push || panel : false }),
      resetScroll: false,
      // A phone cross-fades between Titles and Watched and between statuses.
      ...(!roomy && ("view" in next || "status" in next) ? {} : { viewTransition: false }),
    });
  };
  // The row the person is at stays where it is while columns come and go around the list.
  const holding = useRef<{ key: string; top: number } | null>(null);
  const hold = (key?: string) => {
    const at =
      key ?? document.activeElement?.closest<HTMLElement>("[data-row]")?.dataset.row ?? open;
    const el = at ? rowOf(at) : null;
    holding.current = at && el ? { key: at, top: el.getBoundingClientRect().top } : null;
  };
  const show = (key: string) => {
    if (!open) hold(key);
    go({ open: key }, { push: !open });
  };
  const closePanel = () => {
    hold();
    if ((router.history.location.state as { panel?: boolean }).panel) router.history.back();
    else go({ open: "" });
  };

  const [sort, setSortState] = useState<Sort>(() => {
    const kept = storage.get(SORT);
    return SORT_VALUES.includes(kept as Sort) ? (kept as Sort) : "status";
  });
  const setSort = (v: Sort) => {
    setSortState(v);
    storage.set(SORT, v);
  };
  // Rows or posters, remembered on this device like the calendar's view.
  const [layout, setLayout] = useState<Layout>(() =>
    storage.get(LAYOUT) === "grid" ? "grid" : "list",
  );
  const chooseLayout = (v: Layout) => {
    setLayout(v);
    storage.set(LAYOUT, v);
  };
  const { data, isPending, isError, refetch, isPlaceholderData } = useLibrary("all", sort);
  const { lists, loaded: listsLoaded } = useListFilter(roomy && view === "titles");
  const members = list ? (lists.find((l) => l.id === list)?.members ?? null) : null;
  // A chosen list whose titles are not here yet shows the skeleton, not everything.
  const listPending =
    Boolean(list) && !members && (!listsLoaded || lists.some((l) => l.id === list));
  const everything = data?.items ?? [];
  const all = filterItems(everything, { status: "", type, members: null });
  const items = filterItems(all, { status: only, type: "", members });
  const counts = statusCounts(all, only);
  const labels: Record<string, string> = { ...seriesStatusLabels(), ...filmStatusLabels() };

  const groups: Group[] =
    sort === "status"
      ? ORDER.flatMap((st) => {
          const rows = items.filter((i) => i.status === st);
          return rows.length ? [{ id: st, label: labels[st] ?? st, rows }] : [];
        })
      : items.length
        ? [{ id: "all", label: "", rows: items }]
        : [];
  // One status on its own is named by the line above the list, not once more over it.
  const listGroups = only ? groups.map((g) => ({ ...g, label: "" })) : groups;

  // Selecting several, from a tablet up.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [asked, setAsked] = useState(false);
  const [markSignal, setMarkSignal] = useState(0);
  const [filters, setFilters] = useState(false);
  const chosen = items.filter((i) => selected.has(i.key));
  const selecting = roomy && view === "titles" && (asked || chosen.length > 0);
  const stopSelecting = () => {
    hold();
    setSelected(new Set());
    setAsked(false);
  };

  const prefs = usePreferences();
  const timeZone = prefs.data?.timezone ?? null;
  const client = useQueryClient();
  const toast = useToast();
  const { mark } = useMark();
  // The next episode of one title, or the film.
  const markOne = async (item: Item, when?: Dating, withIds: string[] = []) => {
    const loaded = await loadTitle(client, item);
    if (!loaded) return toast.show({ message: m.library_mark_failed() });
    const today = todayIn(timeZone);
    const next =
      item.kind === "tv" ? nextEpisodes(loaded.view, loaded.state, today, 1)[0] : undefined;
    const film = item.kind === "movie" && planTitle(item, loaded.view, loaded.state, today)[0];
    if (!next && !film) {
      return toast.show({ message: m.library_nothing_to_mark({ title: item.title }) });
    }
    mark({
      ...(withIds.length ? { with: withIds } : {}),
      titleKey: item.key,
      items: [
        {
          episodeId: next?.id ?? null,
          watchedAt: when ? when.at : new Date().toISOString(),
          precision: when ? when.precision : "exact",
        },
      ],
      message: next
        ? m.upnext_marked_message({
            code: episodeCode(next.season, next.number),
            title: item.title,
          })
        : m.title_marked_film({ title: item.title }),
    });
  };

  // The panel steps aside while selecting: two mark buttons would compete.
  const paneLayout = desktop && layout === "list";
  const panelShown = Boolean(open) && paneLayout && !selecting;
  // Below 1280 px there is no room for filters, list and panel together.
  const narrowPanel = panelShown && !broad;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the columns changing moves the list
  useLayoutEffect(() => {
    const held = holding.current;
    holding.current = null;
    const el = held ? rowOf(held.key) : null;
    const moved = held && el ? el.getBoundingClientRect().top - held.top : 0;
    if (moved) window.scrollBy(0, moved);
  }, [panelShown]);

  // The menu of one title and what it opens.
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [listFor, setListFor] = useState<Item | null>(null);
  const [dating, setDating] = useState<{
    item: Item;
    episode: { id: number; season: number; number: number } | null;
    airDate: string | null;
  } | null>(null);

  const pickDate = async (item: Item) => {
    const loaded = await loadTitle(client, item);
    if (!loaded) return toast.show({ message: m.library_mark_failed() });
    if (item.kind === "movie") {
      return setDating({ item, episode: null, airDate: loaded.view.firstDate });
    }
    const next = nextEpisodes(loaded.view, loaded.state, todayIn(timeZone), 1)[0];
    if (!next) {
      return toast.show({ message: m.library_nothing_to_mark({ title: item.title }) });
    }
    const airDate = loaded.view.seasons
      .flatMap((s) => s.episodes)
      .find((e) => e.id === next.id)?.airDate;
    setDating({ item, episode: next, airDate: airDate ?? null });
  };
  const onMenuAction = (action: MenuAction) => {
    if (!menu) return;
    if (action === "mark") void markOne(menu.item);
    else if (action === "date") void pickDate(menu.item);
    else if (action === "list") setListFor(menu.item);
    else if (action === "select") menu.toggle();
    else menu.open();
  };

  // Escape lets go of the selection first, then closes the panel.
  const onEscape = useRef<() => boolean>(() => false);
  onEscape.current = () => {
    if (selecting) stopSelecting();
    else if (open) closePanel();
    else return false;
    return true;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[role=dialog]")) return;
      if (onEscape.current()) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // When the panel closes from inside it, the focus goes back to its row.
  const was = useRef(open);
  useEffect(() => {
    const before = was.current;
    was.current = open;
    if (!before || open || document.activeElement !== document.body) return;
    rowOf(before)?.focus();
  }, [open]);

  const sorts: { value: Sort; label: string }[] = [
    { value: "status", label: m.library_group_by_status() },
    { value: "watched", label: m.library_last_watched() },
    { value: "added", label: m.library_recently_added() },
    { value: "az", label: m.library_az() },
  ];
  const sortSelect = (
    <PillSelect
      quiet={panelShown}
      // Beside the panel on a narrow window there is only room for an icon.
      {...(narrowPanel ? { icon: <ArrowUpDown size={18} aria-hidden="true" /> } : {})}
      aria-label={m.library_sort_label()}
      value={sort}
      onChange={(e) => setSort(e.target.value as Sort)}
    >
      {sorts.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </PillSelect>
  );
  const layoutSwitch = (
    <Segmented
      label={m.diary_layout()}
      joined
      iconOnly={panelShown}
      value={layout}
      onChange={(v) => {
        hold();
        chooseLayout(v);
      }}
      options={[
        { value: "list", label: m.diary_list(), icon: <List size={16} aria-hidden="true" /> },
        { value: "grid", label: m.diary_grid(), icon: <LayoutGrid size={16} aria-hidden="true" /> },
      ]}
    />
  );

  const typeSwitch = (
    <KindSwitch
      value={(type || "all") as Kind}
      onChange={(k) => go({ type: k === "all" ? "" : k })}
    />
  );

  const active = [only, type, list].filter(Boolean).length;
  const filtersButton = (iconOnly: boolean) => (
    <button
      type="button"
      onClick={() => setFilters(true)}
      aria-label={active ? m.library_filters_active({ count: active }) : m.library_filters()}
      className={headerLink}
    >
      <SlidersHorizontal size={18} aria-hidden="true" />
      {!iconOnly && <span>{m.library_filters()}</span>}
      {active > 0 && (
        <span aria-hidden="true" className="rounded-full bg-accent px-2 t-meta text-on-accent">
          {active}
        </span>
      )}
    </button>
  );
  const shownLayout: Layout = desktop ? layout : "grid";
  const loading = isPending || listPending;
  const skeleton = (cells: Layout, gridClass: string) =>
    cells === "grid" ? (
      <ul aria-label={m.library_loading()} className={gridClass}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <li key={i} className="flex flex-col gap-2">
            <Skeleton style={{ aspectRatio: "2 / 3" }} />
            <Skeleton className="h-4 w-3/4" />
          </li>
        ))}
      </ul>
    ) : (
      <ul aria-label={m.library_loading()} className="flex flex-col gap-2">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="flex items-center gap-4 py-2">
            <Skeleton style={{ width: "var(--size-poster-row)", aspectRatio: "2 / 3" }} />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
            </div>
          </li>
        ))}
      </ul>
    );
  const problems = (
    <>
      {isError && <ErrorState body={m.library_error()} onRetry={() => void refetch()} />}
      {data && all.length > 0 && items.length === 0 && !listPending && (
        <EmptyState
          title={
            list
              ? m.library_filtered_empty()
              : m.library_status_empty({ status: labels[only] ?? only })
          }
          body={list ? "" : m.library_status_empty_body()}
          action={{
            to: "/library",
            // All statuses keeps the type and the list that were chosen.
            search: list ? {} : { ...(type ? { type } : {}), ...(search.list ? { list } : {}) },
            label: list ? m.library_clear_filters() : m.library_status_all(),
          }}
        />
      )}
      {data && all.length === 0 && (
        <EmptyState
          title={m.library_empty_title()}
          body={m.library_empty_body()}
          action={{ to: "/discover", label: m.library_find() }}
        />
      )}
    </>
  );

  const openTitle = open ? everything.find((i) => i.key === open)?.title : undefined;
  const heading = only
    ? (labels[only] ?? only)
    : (lists.find((l) => l.id === list)?.name ?? m.library_heading_all());

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="t-large-title">{m.library_title()}</h1>
        {/* Lists and statistics, with their words on a phone too: bare icons were not understood.
            From 1024 px the sidebar has them. */}
        <div className="ml-auto flex items-center gap-2 md:order-last lg:hidden">
          <Link to="/lists" className={headerLink}>
            <ListChecks size={18} aria-hidden="true" />
            <span>{m.lists_link()}</span>
          </Link>
          <Link to="/stats" className={headerLink}>
            <BarChart3 size={18} aria-hidden="true" />
            <span>{m.stats_link()}</span>
          </Link>
        </div>
        <div className="w-full md:ml-3 md:w-auto">
          <TabSwitch
            label={m.library_view()}
            value={view}
            onChange={(v) => go({ view: v, open: "" })}
            options={[
              { value: "titles", label: m.library_view_titles() },
              { value: "watched", label: m.library_view_watched() },
            ]}
          />
        </div>
      </div>

      {view === "watched" && <DiaryView kind={(type || "all") as Kind} type={typeSwitch} />}
      {view === "titles" && !roomy && (
        <FilterRow
          start={typeSwitch}
          chips={
            only
              ? [
                  {
                    id: "status",
                    label: labels[only] ?? only,
                    onRemove: () => go({ status: "" }),
                  },
                ]
              : []
          }
          onFilters={() => setFilters(true)}
          onClear={() => go({ status: "" })}
        />
      )}
      {filters && !roomy && view === "titles" && (
        <FilterSheet
          onClose={() => setFilters(false)}
          onClear={only ? () => go({ status: "" }) : undefined}
          done={m.library_show_titles({ count: items.length })}
        >
          <FilterLine label={m.library_filter_status()}>
            <PillSelect
              aria-label={m.library_status_label()}
              value={only}
              active={only !== ""}
              onChange={(e) => go({ status: e.target.value })}
            >
              <option value="">{m.library_status_all()}</option>
              {counts.map((c) => (
                <option key={c.st} value={c.st}>
                  {m.library_status_option({ status: labels[c.st] ?? c.st, count: c.n })}
                </option>
              ))}
            </PillSelect>
          </FilterLine>
          <FilterLine label={m.library_sort_label()}>{sortSelect}</FilterLine>
          <FilterLine label={m.diary_layout()}>{layoutSwitch}</FilterLine>
        </FilterSheet>
      )}
      {view === "titles" && !roomy && (
        <>
          {loading &&
            skeleton(
              layout,
              "grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9",
            )}
          {problems}
          <PhoneGroups
            groups={groups}
            layout={layout}
            sort={sort}
            labels={labels}
            stale={isPlaceholderData}
          />
        </>
      )}

      {view === "titles" && roomy && (
        <div
          className={
            !desktop
              ? "flex flex-col"
              : `grid items-start ${
                  narrowPanel
                    ? "grid-cols-[minmax(0,1fr)_17rem] gap-4"
                    : panelShown
                      ? "grid-cols-[11rem_minmax(0,1fr)_22rem] gap-8"
                      : "grid-cols-[11rem_minmax(0,1fr)] gap-6 xl:gap-8"
                }`
          }
        >
          {desktop && !narrowPanel && (
            <FilterColumn
              items={everything}
              members={members}
              chosen={{ status: only, type, list }}
              lists={lists}
              labels={labels}
              onChange={go}
            />
          )}
          <div className="flex min-w-0 flex-col gap-3">
            <div
              className={`flex min-h-[var(--size-tap)] items-center ${panelShown ? "gap-2" : "flex-wrap gap-3"}`}
            >
              <h2 className="flex min-w-0 items-baseline gap-2">
                <span className="t-section-title truncate">{heading}</span>{" "}
                <span className="t-meta text-ink-muted">{items.length}</span>
              </h2>
              <div className={`ml-auto flex items-center gap-2 ${panelShown ? "" : "flex-wrap"}`}>
                {desktop ? (
                  <>
                    {narrowPanel && filtersButton(true)}
                    {sortSelect}
                    {layoutSwitch}
                    {/* Where nothing can hover, selecting needs a button of its own. */}
                    <span className="hidden pointer-coarse:inline">
                      <button
                        type="button"
                        aria-pressed={selecting}
                        onClick={() => (selecting ? stopSelecting() : setAsked(true))}
                        className={headerLink}
                      >
                        {m.library_select()}
                      </button>
                    </span>
                  </>
                ) : (
                  filtersButton(false)
                )}
              </div>
            </div>
            {loading &&
              skeleton(
                shownLayout,
                desktop ? "grid grid-cols-4 gap-3 xl:grid-cols-5" : "grid grid-cols-4 gap-3",
              )}
            {problems}
            {!listPending && (
              <div
                aria-busy={isPlaceholderData}
                className={`transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${isPlaceholderData ? "opacity-60" : ""} ${selecting ? "pb-24" : ""}`}
              >
                <TitleList
                  groups={listGroups}
                  layout={shownLayout}
                  wide={desktop}
                  pane={paneLayout}
                  open={panelShown ? open : undefined}
                  selected={selected}
                  selecting={selecting}
                  compact={panelShown}
                  statusLabel={(it) =>
                    sort === "status" ? null : (labels[it.status ?? ""] ?? null)
                  }
                  onSelected={(next) => {
                    if (!selecting) hold();
                    setSelected(next);
                  }}
                  onShow={show}
                  // M marks the whole selection while there is one.
                  onMark={(it) => (selecting ? setMarkSignal((n) => n + 1) : void markOne(it))}
                  onMenu={setMenu}
                />
              </div>
            )}
          </div>
          {open && panelShown && (
            <Suspense fallback={<Skeleton className="h-96 w-full" />}>
              <DetailsPanel
                titleKey={open}
                title={openTitle ?? ""}
                timeZone={timeZone}
                shield={prefs.data?.spoilerShield ?? true}
                onClose={closePanel}
              />
            </Suspense>
          )}
        </div>
      )}

      {roomy && (
        <p role="status" className="sr-only">
          {selecting ? m.library_selected({ count: chosen.length }) : ""}
        </p>
      )}
      {selecting && (
        <Suspense fallback={null}>
          <SelectionBar
            items={chosen}
            timeZone={timeZone}
            markSignal={markSignal}
            onDone={stopSelecting}
          />
        </Suspense>
      )}
      {menu && (
        <RowMenu
          request={menu}
          selected={selected.has(menu.item.key)}
          onAction={onMenuAction}
          onClose={() => setMenu(null)}
        />
      )}
      {dating && (
        <Suspense fallback={null}>
          <MarkSheet
            isOpen
            onOpenChange={(o) => !o && setDating(null)}
            titleKey={dating.item.key}
            subject={
              dating.episode
                ? episodeCode(dating.episode.season, dating.episode.number)
                : dating.item.title
            }
            airDate={dating.airDate}
            timeZone={timeZone}
            earlier={0}
            viewings={0}
            onConfirm={(v) => {
              setDating(null);
              void markOne(dating.item, v.date, v.with);
            }}
          />
        </Suspense>
      )}
      {listFor && (
        <Suspense fallback={null}>
          <AddToList
            titleKey={listFor.key}
            title={listFor.title}
            isOpen
            onOpenChange={(o) => !o && setListFor(null)}
          />
        </Suspense>
      )}
      {filters && roomy && (!desktop || narrowPanel) && (
        <FiltersSheet
          onClose={() => setFilters(false)}
          shown={items.length}
          chosen={{ status: only, type, list }}
          sort={sort}
          sorts={sorts}
          lists={lists}
          counts={counts}
          labels={labels}
          onChange={go}
          onSort={(s) => setSort(s as Sort)}
          onSelectTitles={() => {
            setFilters(false);
            setAsked(true);
          }}
        />
      )}
    </div>
  );
}

/** The phone's list: rows or posters that each open their title. */
function PhoneGroups({
  groups,
  layout,
  sort,
  labels,
  stale,
}: {
  groups: Group[];
  layout: Layout;
  sort: Sort;
  labels: Record<string, string>;
  stale: boolean;
}) {
  return (
    <div
      aria-busy={stale}
      className={`flex flex-col gap-6 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${stale ? "opacity-60" : ""}`}
    >
      {groups.map((g) => (
        <section
          key={g.id}
          aria-label={g.label || m.library_titles()}
          className="flex flex-col gap-2"
        >
          {g.label && (
            <h2 className="flex items-baseline gap-2">
              <span className="t-section-title">{g.label}</span>{" "}
              <span className="t-meta text-ink-muted">{g.rows.length}</span>
            </h2>
          )}
          {layout === "grid" ? (
            <ul className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9">
              {g.rows.map((it) => (
                <li key={it.key}>
                  <Link
                    to="/title/$key"
                    params={{ key: it.key }}
                    className="group flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <span className="poster-lift block group-active:scale-[0.98] group-active:transition-transform">
                      <Poster
                        path={it.posterPath}
                        title={it.title}
                        size="grid"
                        lift={false}
                        {...(it.kind === "tv" && it.airedCount
                          ? { progress: it.watchedCount / it.airedCount }
                          : {})}
                      />
                    </span>
                    <span className="flex flex-col">
                      <span className="t-row-title line-clamp-2">{it.title}</span>
                      <span className="t-meta text-ink-muted">
                        {it.kind === "tv" && it.airedCount
                          ? m.library_progress({
                              watched: it.watchedCount,
                              aired: it.airedCount,
                            })
                          : (it.year ?? "")}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="grid gap-x-10 gap-y-1 lg:grid-cols-2 2xl:grid-cols-3">
              {g.rows.map((it) => (
                <li key={it.key}>
                  <Link
                    to="/title/$key"
                    params={{ key: it.key }}
                    className="flex items-center gap-4 rounded-lg py-2 outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent lg:px-2"
                  >
                    <Poster
                      path={it.posterPath}
                      title={it.title}
                      size="row"
                      {...(it.kind === "tv" && it.airedCount
                        ? { progress: it.watchedCount / it.airedCount }
                        : {})}
                    />
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="t-row-title line-clamp-2">{it.title}</span>
                      <span className="t-meta text-ink-muted">
                        {[
                          it.kind === "tv" ? m.kind_series() : m.kind_film(),
                          it.year,
                          sort !== "status" ? labels[it.status ?? ""] : null,
                          it.kind === "tv" && it.airedCount
                            ? m.library_progress({
                                watched: it.watchedCount,
                                aired: it.airedCount,
                              })
                            : null,
                          it.lastViewingAt
                            ? m.library_last({ date: formatDate(it.lastViewingAt) })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
