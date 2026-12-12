// The Library screen: my titles by status, and the switch to the diary.
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { BarChart3, LayoutGrid, List, ListChecks } from "lucide-react";
import { useState } from "react";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { storage } from "../../platform/index.ts";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TabSwitch } from "../../ui/TabSwitch.tsx";
import { filmStatusLabels, seriesStatusLabels, useLibrary } from "../tracking/queries.ts";
import { DiaryView } from "./DiaryView.tsx";

type Kind = "all" | "movie" | "tv";
type View = "titles" | "watched";
type Sort = "status" | "watched" | "added" | "az";
type Layout = "list" | "grid";
const LAYOUT = "library-layout";

const ORDER = ["watching", "up_to_date", "want", "paused", "stopped", "completed", "watched"];

/**
 * Library, the Titles side: everything I track, grouped by status with a count each,
 * as rows or a wall of posters (Letterboxd, Trakt), with one control to sort and filter. The
 * Watched side is the diary (DiaryView); a switch picks the side.
 */
const headerLink =
  "inline-flex min-h-[var(--size-tap)] min-w-[var(--size-tap)] items-center justify-center gap-2 rounded-full border border-hairline bg-raised px-3 t-label text-ink outline-hidden hover:border-ink-muted focus-visible:outline-2 focus-visible:outline-accent sm:px-4";

/** The Library screen. */
export function LibraryPage() {
  // Titles or Watched is in the address, so going back from a title lands on the same side.
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { view?: View; status?: string };
  const view: View = search.view ?? "titles";
  // One status at a time (Watching, Up to date...), also in the address so back keeps it.
  const only = search.status && ORDER.includes(search.status) ? search.status : "";
  const go = (next: { view?: View; status?: string }) =>
    void navigate({
      to: "/library",
      search: {
        ...(next.view && next.view !== "titles" ? { view: next.view } : {}),
        ...(next.status ? { status: next.status } : {}),
      },
      replace: true,
    });
  const setView = (v: View) => go({ view: v, status: only });
  const setOnly = (st: string) => go({ view, status: st });
  const [kind, setKind] = useState<Kind>("all");
  const [sort, setSort] = useState<Sort>("status");
  // Rows or posters, remembered on this device like the calendar's view.
  const [layout, setLayout] = useState<Layout>(() =>
    storage.get(LAYOUT) === "grid" ? "grid" : "list",
  );
  const { data, isPending, isError, refetch, isPlaceholderData } = useLibrary(kind, sort);
  const all = data?.items ?? [];
  const items = only ? all.filter((i) => i.status === only) : all;
  const counts = ORDER.map((st) => ({ st, n: all.filter((i) => i.status === st).length })).filter(
    (c) => c.n > 0 || c.st === only,
  );
  const labels: Record<string, string> = { ...seriesStatusLabels(), ...filmStatusLabels() };

  const groups: { id: string; label: string; rows: typeof items }[] =
    sort === "status"
      ? ORDER.flatMap((s) => {
          const rows = items.filter((i) => i.status === s);
          return rows.length ? [{ id: s, label: labels[s] ?? s, rows }] : [];
        })
      : [{ id: "all", label: "", rows: items }];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="t-large-title">{m.library_title()}</h1>
          {/* Lists and statistics, with their words on a phone too: bare icons were not understood. */}
          <div className="flex items-center gap-2">
            <Link to="/lists" className={headerLink}>
              <ListChecks size={18} aria-hidden="true" />
              <span>{m.lists_link()}</span>
            </Link>
            <Link to="/stats" className={headerLink}>
              <BarChart3 size={18} aria-hidden="true" />
              <span>{m.stats_link()}</span>
            </Link>
          </div>
        </div>
        <TabSwitch
          label={m.library_view()}
          value={view}
          onChange={setView}
          options={[
            { value: "titles", label: m.library_view_titles() },
            { value: "watched", label: m.library_view_watched() },
          ]}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label={m.kind_type()}
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: m.kind_all() },
            { value: "tv", label: m.kind_series() },
            { value: "movie", label: m.kind_films() },
          ]}
        />
        {view === "titles" && (
          <PillSelect
            aria-label={m.library_sort_label()}
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
          >
            <option value="status">{m.library_group_by_status()}</option>
            <option value="watched">{m.library_last_watched()}</option>
            <option value="added">{m.library_recently_added()}</option>
            <option value="az">{m.library_az()}</option>
          </PillSelect>
        )}
        {view === "titles" && (
          <PillSelect
            aria-label={m.library_status_label()}
            value={only}
            onChange={(e) => setOnly(e.target.value)}
          >
            <option value="">{m.library_status_all()}</option>
            {counts.map((c) => (
              <option key={c.st} value={c.st}>
                {m.library_status_option({ status: labels[c.st] ?? c.st, count: c.n })}
              </option>
            ))}
          </PillSelect>
        )}
        {view === "titles" && (
          <Segmented
            label={m.diary_layout()}
            joined
            value={layout}
            onChange={(v) => {
              setLayout(v);
              storage.set(LAYOUT, v);
            }}
            options={[
              {
                value: "list",
                label: m.diary_list(),
                icon: <List size={16} aria-hidden="true" />,
              },
              {
                value: "grid",
                label: m.diary_grid(),
                icon: <LayoutGrid size={16} aria-hidden="true" />,
              },
            ]}
          />
        )}
      </div>

      {view === "watched" && <DiaryView kind={kind} />}
      {view === "titles" && (
        <>
          {isPending && layout === "grid" && (
            <ul
              aria-label={m.library_loading()}
              className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9"
            >
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <li key={i} className="flex flex-col gap-2">
                  <Skeleton style={{ aspectRatio: "2 / 3" }} />
                  <Skeleton className="h-4 w-3/4" />
                </li>
              ))}
            </ul>
          )}
          {isPending && layout === "list" && (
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
          )}

          {isError && <ErrorState body={m.library_error()} onRetry={() => void refetch()} />}

          {data && all.length > 0 && items.length === 0 && (
            <EmptyState
              title={m.library_status_empty({ status: labels[only] ?? only })}
              body={m.library_status_empty_body()}
              action={{ to: "/library", label: m.library_status_all() }}
            />
          )}
          {data && all.length === 0 && (
            <EmptyState
              title={m.library_empty_title()}
              body={m.library_empty_body()}
              action={{ to: "/discover", label: m.library_find() }}
            />
          )}

          <div
            aria-busy={isPlaceholderData}
            className={`flex flex-col gap-6 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${isPlaceholderData ? "opacity-60" : ""}`}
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
                  <ul className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9">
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
                          className="flex items-center gap-4 rounded-lg py-2 outline-hidden transition-colors duration-[var(--duration-fast)] hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent lg:px-2"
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
        </>
      )}
    </div>
  );
}
