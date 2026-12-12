import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { BookOpen, User } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { useCountUp } from "../../ui/easing.ts";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useGenres } from "../tracking/queries.ts";
import { AdvancedCards } from "./Advanced.tsx";
import { AreaChart, BarChart, Donut, RankBars } from "./charts.tsx";
import { FilterBar } from "./Filters.tsx";
import {
  defaults,
  hasFilterParams,
  isChanged,
  parseFilters,
  toQuery,
  toSearch,
} from "./filters.ts";
import { count, duration, monthName } from "./format.ts";
import { type AdvancedData, useAdvancedStats } from "./queries.ts";

/** A year, all time, or with `month` (`2026-10`) one month. */
export const useStats = (year: number | "all", month?: string) =>
  useQuery({
    queryKey: ["stats", year, month ?? null],
    queryFn: async () =>
      unwrap(
        await api.GET("/stats", {
          params: { query: { year: year === "all" ? "all" : year, ...(month ? { month } : {}) } },
        }),
      ),
    staleTime: 60_000,
    // Keep the numbers on screen while another year loads.
    placeholderData: keepPreviousData,
  });

export { duration };

export type StatsData = NonNullable<ReturnType<typeof useStats>["data"]>;

/** A month as "October 2026". */
export function monthLong(month: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T12:00:00Z`));
}

const reviewLink = `card-lift inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-accent-soft px-4 t-label text-accent hover:bg-accent hover:text-on-accent outline-hidden focus-visible:outline-2 focus-visible:outline-accent`;

/** The people seen in most titles, as faces that open their page. */
function People({ people }: { people: StatsData["topPeople"] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {people.map((p) => {
        const src = imageUrl(p.profilePath, "w185");
        return (
          <li key={p.id}>
            <Link
              to="/person/$id"
              params={{ id: String(p.id) }}
              className="flex items-center gap-3 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="flex size-12 flex-none items-center justify-center overflow-hidden rounded-full bg-raised text-ink-muted">
                {src ? (
                  <img src={src} alt="" loading="lazy" className="size-full object-cover" />
                ) : (
                  <User size={20} aria-hidden="true" />
                )}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="t-row-title truncate">{p.name}</span>
                <span className="t-meta text-ink-muted">
                  {m.stats_people_line({ count: p.titles })}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** A number with a label and an optional note. */
export function Card({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    // The term comes first for screen readers; on screen the number leads.
    <div className="card-sheen flex flex-col gap-1 rounded-xl bg-surface-card p-4">
      <dt className="order-2 t-secondary text-ink-muted">{label}</dt>
      <dd className="order-1 t-large-title tabular-nums">{value}</dd>
      {note && <dd className="order-3 t-meta text-ink-muted">{note}</dd>}
    </div>
  );
}

/** A number card whose number counts up on the first view of the screen. */
function CountCard({
  label,
  to,
  render,
  note,
  animate,
}: {
  label: string;
  to: number;
  render: (n: number) => string;
  note?: string | undefined;
  animate: boolean;
}) {
  const n = useCountUp(to, animate);
  return <Card label={label} value={render(n)} {...(note ? { note } : {})} />;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-xl bg-surface-card p-4">
      <h2 className="t-section-title">{title}</h2>
      {children}
    </section>
  );
}

/** A year of days as weeks in columns, five shades of the accent (the heat tokens). */
export function Heatmap({ year, perDay }: { year: number; perDay: Record<string, number> }) {
  const weeks = useMemo(() => {
    const start = new Date(Date.UTC(year, 0, 1));
    // Weeks start on Monday.
    const offset = (start.getUTCDay() + 6) % 7;
    const days = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
    const cells: { id: string; day: string | null }[] = [];
    for (let i = 0; i < offset; i++) cells.push({ id: `pad-${year}-${i}`, day: null });
    for (let d = 0; d < days; d++) {
      const day = new Date(Date.UTC(year, 0, 1 + d)).toISOString().slice(0, 10);
      cells.push({ id: day, day });
    }
    const out: { id: string; day: string | null }[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [year]);
  // The week column where each month starts, for the labels above.
  const months = useMemo(
    () =>
      weeks.flatMap((week, i) => {
        const first = week.find((c) => c.day?.endsWith("-01"));
        return first?.day ? [{ week: i, month: first.day.slice(0, 7) }] : [];
      }),
    [weeks],
  );
  const max = Math.max(1, ...Object.values(perDay));
  const levels = ["bg-raised", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4"];
  const shade = (n: number) => levels[n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4))];
  const active = Object.keys(perDay).length;
  const weekdays = [0, 2, 4].map((d) =>
    new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(
      new Date(Date.UTC(2024, 0, 1 + d)),
    ),
  );
  // The table alternative (engineering §10): per month, the days with something and the viewings.
  const perMonth = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const days = Object.entries(perDay).filter(([d]) => d.startsWith(month));
    return { month, days: days.length, viewings: days.reduce((s, [, n]) => s + n, 0) };
  });
  return (
    <div className="flex flex-col gap-3">
      <div className="sr-only">
        <table>
          <caption>{m.stats_heatmap_table({ year })}</caption>
          <thead>
            <tr>
              <td />
              <th scope="col">{m.stats_heatmap_days()}</th>
              <th scope="col">{m.stats_heatmap_viewings()}</th>
            </tr>
          </thead>
          <tbody>
            {perMonth.map((x) => (
              <tr key={x.month}>
                <th scope="row">{monthLong(x.month)}</th>
                <td>{x.days}</td>
                <td>{x.viewings}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div
        role="img"
        aria-label={m.stats_heatmap_alt({ year, days: active })}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area is reached by keyboard
        tabIndex={0}
        className="overflow-x-auto rounded-md pb-1 outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
      >
        {/* One grid: day names in the first column, month names in the first row, then a square
        cell per day. The weeks share the width (at least 10px each); on a phone it scrolls. */}
        <div
          className="grid gap-[3px]"
          style={{
            gridTemplateColumns: `auto repeat(${weeks.length}, minmax(10px, 1fr))`,
            minWidth: weeks.length * 13 + 32,
          }}
        >
          {months.map((x) => (
            <span
              key={x.month}
              aria-hidden="true"
              className="t-micro whitespace-nowrap text-ink-muted"
              style={{ gridRow: 1, gridColumn: x.week + 2 }}
            >
              {monthName(x.month)}
            </span>
          ))}
          {[0, 2, 4].map((d) => (
            <span
              key={d}
              aria-hidden="true"
              className="t-micro flex items-center pr-1 text-ink-muted"
              style={{ gridRow: d + 2, gridColumn: 1 }}
            >
              {weekdays[d / 2]}
            </span>
          ))}
          {weeks.flatMap((week, w) =>
            week.map((c, d) =>
              c.day ? (
                <span
                  key={c.day}
                  title={`${formatDate(c.day)}: ${perDay[c.day] ?? 0}`}
                  className={`aspect-square rounded-[3px] ${shade(perDay[c.day] ?? 0)}`}
                  style={{ gridRow: d + 2, gridColumn: w + 2 }}
                />
              ) : null,
            ),
          )}
        </div>
      </div>
      <div
        aria-hidden="true"
        className="t-micro flex items-center gap-[3px] self-end text-ink-muted"
      >
        <span className="mr-1">{m.stats_less()}</span>
        {levels.map((l) => (
          <span key={l} className={`size-3 rounded-[3px] ${l}`} />
        ))}
        <span className="ml-1">{m.stats_more()}</span>
      </div>
    </div>
  );
}

/**
 * Statistics (free here and VIP at Trakt): hours watched, titles, streaks, a heatmap
 * of the year, months, weekdays, hours, top titles and genres.
 */
// The first view of Statistics in this session draws in and counts up; later visits show the
// numbers at once.
let seen = false;

function SimpleStats() {
  const [chosen, setYear] = useState<number | "all">("all");
  const animate = useRef(!seen).current;
  useEffect(() => {
    seen = true;
  }, []);
  const q = useStats(chosen);
  // The charts draw in again when the chosen year has arrived, not while the old one still shows.
  const drawn = `${chosen}:${q.isPlaceholderData ? "old" : "new"}`;
  const years = q.data?.years ?? [];
  const movieGenres = useGenres("movie");
  const tvGenres = useGenres("tv");
  const genreName = (id: number) =>
    [...(movieGenres.data ?? []), ...(tvGenres.data ?? [])].find((g) => g.id === id)?.name ?? "";

  if (q.isPending) {
    return (
      <div role="status" aria-label={m.stats_loading()} className="flex flex-col gap-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (!q.data) return null;
  const s = q.data;
  const empty = s.totals.episodes + s.totals.films === 0;
  const weekdayLabels = [1, 2, 3, 4, 5, 6, 0].map((d) =>
    new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(
      new Date(Date.UTC(2024, 0, 7 + d)),
    ),
  );
  const weekday = [1, 2, 3, 4, 5, 6, 0].map((d) => s.byWeekday[d] ?? 0);
  const thisMonth = new Date().toISOString().slice(0, 7);
  const stars = ["½", "1", "1½", "2", "2½", "3", "3½", "4", "4½", "5"];
  const viewings = (count: number) => m.count_viewings({ count });
  const hoursOf = (hours: number) => m.stats_hours({ hours });
  const seriesMinutes = s.totals.minutes - s.totals.filmMinutes;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {years.length > 0 && (
          <Segmented
            label={m.stats_period()}
            value={String(chosen)}
            onChange={(v) => setYear(v === "all" ? "all" : Number(v))}
            options={[
              { value: "all", label: m.stats_all_time() },
              ...years.slice(0, 6).map((y) => ({ value: String(y), label: String(y) })),
            ]}
          />
        )}
      </div>

      {!empty && (
        <nav aria-label={m.review_title()} className="flex flex-wrap gap-2">
          {chosen !== "all" && (
            <Link to="/review/$period" params={{ period: String(chosen) }} className={reviewLink}>
              <BookOpen size={18} aria-hidden="true" />
              {m.review_open_year({ year: chosen })}
            </Link>
          )}
          <Link to="/review/$period" params={{ period: thisMonth }} className={reviewLink}>
            <BookOpen size={18} aria-hidden="true" />
            {m.review_open_month({ month: monthLong(thisMonth) })}
          </Link>
        </nav>
      )}

      {empty ? (
        <EmptyState
          title={m.stats_empty_title()}
          body={m.stats_empty()}
          action={{ to: "/import", label: m.import_link() }}
        />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <CountCard
              label={m.stats_time_watched()}
              to={s.totals.minutes}
              render={duration}
              animate={animate}
            />
            <CountCard
              label={m.stats_episodes()}
              to={s.totals.episodes}
              render={count}
              animate={animate}
            />
            <CountCard
              label={m.stats_films()}
              to={s.totals.films}
              render={count}
              animate={animate}
            />
            <CountCard
              label={m.stats_titles()}
              to={s.totals.titles}
              render={count}
              animate={animate}
            />
            <CountCard
              label={m.stats_active_days()}
              to={s.totals.activeDays}
              render={count}
              animate={animate}
              note={
                s.busiestDay
                  ? m.stats_busiest({
                      date: formatDate(s.busiestDay.day),
                      count: s.busiestDay.count,
                    })
                  : undefined
              }
            />
            <CountCard
              label={m.stats_streak()}
              to={s.streaks.longest}
              render={(days) => m.stats_days({ days })}
              animate={animate}
              note={m.stats_streak_now({ days: s.streaks.current })}
            />
          </dl>

          {chosen !== "all" && (
            <Panel title={m.stats_heatmap_title({ year: chosen })}>
              <Heatmap year={chosen} perDay={s.perDay} />
            </Panel>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title={m.stats_per_month()}>
              <AreaChart
                key={drawn}
                data={s.perMonth.map((x) => ({
                  id: x.month,
                  label: monthName(x.month),
                  value: Math.round(x.minutes / 60),
                }))}
                caption={m.stats_per_month_alt()}
                format={hoursOf}
                animate={animate}
              />
            </Panel>
            <Panel title={m.stats_weekday()}>
              <BarChart
                key={drawn}
                data={weekday.map((value, i) => ({
                  id: `d${i}`,
                  label: weekdayLabels[i] ?? "",
                  value,
                }))}
                caption={m.stats_weekday()}
                format={viewings}
                animate={animate}
              />
            </Panel>
            <Panel title={m.stats_hour()}>
              <BarChart
                key={drawn}
                data={s.byHour.map((value, h) => ({ id: `h${h}`, label: `${h}:00`, value }))}
                caption={m.stats_hour()}
                format={viewings}
                animate={animate}
                labelEvery={6}
              />
            </Panel>
            {s.totals.filmMinutes > 0 && seriesMinutes > 0 && (
              <Panel title={m.stats_split()}>
                <Donut
                  key={drawn}
                  parts={[
                    { id: "tv", label: m.kind_series(), value: seriesMinutes, tone: "chart" },
                    {
                      id: "movie",
                      label: m.kind_films(),
                      value: s.totals.filmMinutes,
                      tone: "heat-2",
                    },
                  ]}
                  caption={m.stats_split()}
                  total={{ label: m.stats_time_watched(), value: duration(s.totals.minutes) }}
                  format={duration}
                  animate={animate}
                />
              </Panel>
            )}
            {s.topGenres.length > 0 && (
              <Panel title={m.stats_genres()}>
                <RankBars
                  key={drawn}
                  items={s.topGenres
                    .filter((g) => genreName(g.genreId))
                    .map((g) => ({
                      id: String(g.genreId),
                      label: genreName(g.genreId),
                      share: g.share,
                    }))}
                  animate={animate}
                />
              </Panel>
            )}
          </div>

          {s.topTitles.length > 0 && (
            <Panel title={m.stats_top_titles()}>
              <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {s.topTitles.map((t, i) => (
                  <li key={t.titleKey}>
                    <Link
                      to="/title/$key"
                      params={{ key: t.titleKey }}
                      className="flex items-center gap-3 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span className="w-5 flex-none text-right t-secondary text-ink-muted">
                        {i + 1}
                      </span>
                      <Poster path={t.posterPath} title={t.title} size="row" />
                      <span className="flex min-w-0 flex-col">
                        <span className="t-row-title line-clamp-2">{t.title}</span>
                        <span className="t-meta text-ink-muted">
                          {m.stats_title_line({ time: duration(t.minutes), count: t.count })}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </Panel>
          )}

          {s.topPeople.length > 0 && (
            <Panel title={m.stats_people()}>
              <People people={s.topPeople} />
            </Panel>
          )}

          {(s.topNetworks.length > 0 || s.ratings.count > 0) && (
            <div className="grid gap-4 lg:grid-cols-2">
              {s.topNetworks.length > 0 && (
                <Panel title={m.stats_networks()}>
                  <ol className="flex flex-col gap-2">
                    {s.topNetworks.map((n) => (
                      <li key={n.name} className="flex items-baseline justify-between gap-3">
                        <span className="t-secondary truncate">{n.name}</span>
                        <span className="t-meta flex-none text-ink-muted">
                          {duration(n.minutes)}
                        </span>
                      </li>
                    ))}
                  </ol>
                </Panel>
              )}
              {s.ratings.count > 0 && s.ratings.average !== null && (
                <Panel title={m.stats_ratings()}>
                  <p className="t-secondary text-ink-muted">
                    {m.stats_ratings_line({
                      average: s.ratings.average.toFixed(1),
                      count: s.ratings.count,
                    })}
                  </p>
                  <BarChart
                    key={drawn}
                    data={s.ratings.distribution.map((value, i) => ({
                      id: `r${i}`,
                      label: stars[i] ?? "",
                      value,
                    }))}
                    caption={m.stats_ratings_alt()}
                    format={(count) => m.stats_ratings_count({ count })}
                    animate={animate}
                    height={130}
                  />
                </Panel>
              )}
            </div>
          )}

          {s.undated > 0 && (
            <p className="t-meta text-ink-muted">{m.stats_undated({ count: s.undated })}</p>
          )}
        </>
      )}
    </div>
  );
}

/** Today as a day, in UTC like the server's days. */
const todayOf = () => new Date().toISOString().slice(0, 10);

/** The Advanced view: filters in the URL, the comparison and the extra insights. */
function AdvancedStatsView() {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const filters = useMemo(() => parseFilters(search), [search]);
  const today = useMemo(todayOf, []);
  const [sheet, setSheet] = useState(false);
  const movieGenres = useGenres("movie");
  const tvGenres = useGenres("tv");
  const genreName = (id: number) =>
    [...(movieGenres.data ?? []), ...(tvGenres.data ?? [])].find((g) => g.id === id)?.name ?? "";
  // What the filters can offer comes with the answer; the last one stays while another loads.
  const [known, setKnown] = useState<AdvancedData["facets"]>();
  const q = useAdvancedStats(toQuery(filters, today, known?.sources ?? []), true);
  const offered = q.data?.advanced?.facets;
  useEffect(() => {
    if (offered) setKnown(offered);
  }, [offered]);

  const online = useOnline();
  const change = (next: typeof filters) =>
    void navigate({ to: ".", search: toSearch(next) as never, replace: true });
  const clear = () => change({ ...defaults, measure: filters.measure });

  const bar = (
    <FilterBar
      filters={filters}
      facets={known ?? { sources: [], genres: [], networks: [], languages: [], friends: [] }}
      years={q.data?.years ?? []}
      today={today}
      viewings={q.data ? q.data.totals.episodes + q.data.totals.films : 0}
      genreName={genreName}
      onChange={change}
      onClear={clear}
      open={sheet}
      onOpenChange={setSheet}
    />
  );
  if (!q.data && (q.isError || (q.isPending && q.fetchStatus === "paused"))) {
    return (
      <div className="flex flex-col gap-6">
        {bar}
        {online ? (
          <ErrorState
            title={m.stats_error_title()}
            body={m.stats_error_body()}
            onRetry={() => void q.refetch()}
          />
        ) : (
          <ErrorState
            title={m.stats_offline_title()}
            body={m.stats_offline_body()}
            onRetry={() => void q.refetch()}
          />
        )}
      </div>
    );
  }
  if (q.isPending || (q.data && !q.data.advanced)) {
    return (
      <div role="status" aria-label={m.stats_loading()} className="flex flex-col gap-4">
        <Skeleton className="h-14 w-full" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-56 w-full" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      </div>
    );
  }
  if (q.isError || !q.data) {
    return <ErrorState body={m.discover_unreachable()} onRetry={() => void q.refetch()} />;
  }
  const s = q.data;
  const viewings = s.totals.episodes + s.totals.films;
  const none = s.years.length === 0 && !isChanged(filters);

  return (
    <div className="flex flex-col gap-6">
      {none ? (
        <EmptyState
          title={m.stats_empty_title()}
          body={m.stats_empty()}
          action={{ to: "/import", label: m.import_link() }}
        />
      ) : (
        <>
          {bar}
          <div
            className={`flex flex-col gap-6 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${q.isPlaceholderData ? "opacity-60" : ""}`}
          >
            {viewings === 0 ? (
              <div className="flex max-w-[480px] flex-col items-start gap-3">
                <h2 className="t-section-title">{m.stats_no_match_title()}</h2>
                <p className="t-body text-ink-muted">{m.stats_no_match_body()}</p>
                <button
                  type="button"
                  onClick={clear}
                  className="min-h-[var(--size-tap)] rounded-full bg-accent px-6 t-label text-on-accent outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {m.stats_clear_all()}
                </button>
              </div>
            ) : (
              <AdvancedCards
                s={s}
                f={filters}
                today={today}
                onRewatches={() => change({ ...filters, rewatches: true })}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Statistics: Simple (today's page) or Advanced (filters, a comparison and more insights). The page
 * always opens in Simple and the choice is not remembered; a link that carries filters opens in
 * Advanced, since the filters are what it is about.
 */
export function StatsPage() {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const [advanced, setAdvanced] = useState(() => hasFilterParams(search));
  const choose = (next: boolean) => {
    setAdvanced(next);
    // Simple has no filters: the link it leaves behind must not carry them.
    if (!next && hasFilterParams(search))
      void navigate({ to: ".", search: {} as never, replace: true });
  };
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="t-large-title">{m.stats_title()}</h1>
        <Segmented
          label={m.stats_mode()}
          value={advanced ? "advanced" : "simple"}
          onChange={(v) => choose(v === "advanced")}
          joined
          options={[
            { value: "simple", label: m.stats_mode_simple() },
            { value: "advanced", label: m.stats_mode_advanced() },
          ]}
        />
      </div>
      {advanced ? <AdvancedStatsView /> : <SimpleStats />}
    </div>
  );
}
