import { Link } from "@tanstack/react-router";
import { Download, User } from "lucide-react";
import { type ReactNode, useState } from "react";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import {
  CompareBars,
  DivergingBar,
  HourHeat,
  Legend,
  OutcomeBar,
  SERIES_BG,
  StackedBars,
} from "./advancedCharts.tsx";
import { BarChart } from "./charts.tsx";
import { downloadCsv } from "./csv.ts";
import { periodLabels, sourceLabel } from "./Filters.tsx";
import type { Filters } from "./filters.ts";
import { count, duration, monthName } from "./format.ts";
import type { AdvancedData, AdvancedStats } from "./queries.ts";

/** Below this many viewings with a time, a heatmap says nothing. */
const HEAT_MIN = 5;
/** Below this many rated titles with a TMDB score, the comparison says nothing. */
const VS_MIN = 3;

/** A card with a title, a note, and a download of what it shows as CSV. */
export function AdvPanel({
  title,
  note,
  onDownload,
  children,
}: {
  title: string;
  note?: string;
  onDownload?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-3 rounded-xl bg-surface-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="t-section-title">{title}</h2>
          {note && <p className="t-meta text-ink-muted">{note}</p>}
        </div>
        {onDownload && (
          <button
            type="button"
            onClick={onDownload}
            aria-label={m.stats_csv({ title })}
            title={m.stats_csv({ title })}
            className="flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Download size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

/** One line saying a card has too little to show, instead of an empty chart. */
const Little = ({ children }: { children: ReactNode }) => (
  <p className="t-secondary text-ink-muted">{children}</p>
);

/** "+18%" or "−4%" against the comparison; null when there is nothing to compare with. */
function change(now: number, before: number): string | null {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}%`;
}

function Tile({
  label,
  value,
  note,
  delta,
}: {
  label: string;
  value: string;
  note?: string | undefined;
  delta?: string | undefined;
}) {
  return (
    <div className="card-sheen flex flex-col gap-1 rounded-xl bg-surface-card p-4">
      <dt className="order-2 t-secondary text-ink-muted">{label}</dt>
      <dd className="order-1 t-large-title tabular-nums">{value}</dd>
      {(delta || note) && <dd className="order-3 t-meta text-ink-muted">{delta ?? note}</dd>}
    </div>
  );
}

const stars = (n: number) => String(Number(n.toFixed(1)));
const weekdayNames = Array.from({ length: 7 }, (_, d) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, 0, 7 + d)),
  ),
);

/**
 * Sources as charted: every file import is one "Import" series, at most five series (in the order
 * the server sent them, by size), and what is past five folds into "Other".
 */
export function groupSources(src: AdvancedData["bySource"]): AdvancedData["bySource"] {
  const named = ["manual", "jellyfin", "emby", "plex"];
  const key = (id: string) => (named.includes(id) || id === "other" ? id : "import");
  const ids = [...new Set(src.sources.map(key))];
  const idx = (id: string) => ids.indexOf(key(id));
  const rows = src.perMonth.map((x) => {
    const counts = ids.map(() => 0);
    x.counts.forEach((n, i) => {
      const at = idx(src.sources[i] ?? "");
      if (at >= 0) counts[at] = (counts[at] ?? 0) + n;
    });
    return { month: x.month, counts };
  });
  const total = (i: number) => rows.reduce((sum, r) => sum + (r.counts[i] ?? 0), 0);
  const keep = ids
    .map((id, i) => ({ id, i, n: total(i) }))
    .filter((x) => x.id !== "other")
    .sort((a, b) => b.n - a.n)
    .slice(0, 5)
    .sort((a, b) => a.i - b.i);
  const folded =
    ids.some((id) => id === "other") || keep.length < ids.filter((i) => i !== "other").length;
  const sources = [...keep.map((k) => k.id), ...(folded ? ["other"] : [])];
  return {
    sources,
    perMonth: rows.map((r) => ({
      month: r.month,
      counts: [
        ...keep.map((k) => r.counts[k.i] ?? 0),
        ...(folded
          ? [r.counts.reduce((sum, n, i) => (keep.some((k) => k.i === i) ? sum : sum + n), 0)]
          : []),
      ],
    })),
  };
}

/** The comparison tiles, the per-month chart and the six more insights. */
export function AdvancedCards({
  s,
  f,
  today,
  onRewatches,
}: {
  s: AdvancedStats;
  f: Filters;
  today: string;
  /** Turns the Rewatches filter on again. */
  onRewatches?: () => void;
}) {
  const adv = s.advanced;
  const [crewTab, setCrewTab] = useState<"directors" | "actors">("directors");
  if (!adv) return null;
  const { own, other } = periodLabels(f, today);
  const cmp = adv.compare;
  const plays = f.measure === "plays";
  const unit = (x: { minutes: number; episodes: number; films: number }) =>
    plays ? x.episodes + x.films : Math.round(x.minutes / 60);
  const format = (v: number) =>
    plays ? m.count_viewings({ count: v }) : m.stats_hours({ hours: v });

  const vs = (now: number, before: number | undefined, render: (n: number) => string) => {
    const c = before === undefined ? null : change(now, before);
    return c && other ? m.stats_delta({ change: c, other, value: render(before ?? 0) }) : undefined;
  };
  const t = s.totals;
  const o = adv.seriesOutcome;
  const finishedShare = o.started > 0 ? Math.round((o.finished / o.started) * 100) : null;

  // Per month: the period and, beside it, the comparison by position in its period.
  const months = s.perMonth.map((x, i) => ({
    id: x.month,
    label: monthName(x.month),
    values: cmp ? [unit(x), cmp.perMonth[i] ? unit(cmp.perMonth[i]) : 0] : [unit(x)],
  }));

  // A period of 62 days or less is shown per day, the comparison beside it by day number.
  const days = adv.perDay;
  const dayUnit = (x: { minutes: number; plays: number }) =>
    plays ? x.plays : Math.round(x.minutes / 60);
  const dayRows = (days ?? []).map((x, i) => ({
    id: x.day,
    label: formatDate(x.day),
    short: String(Number(x.day.slice(8, 10))),
    values: cmp?.perDay ? [dayUnit(x), cmp.perDay[i] ? dayUnit(cmp.perDay[i]) : 0] : [dayUnit(x)],
  }));
  const perDay = days !== null;
  const rows: { id: string; label: string; short?: string; values: number[] }[] = perDay
    ? dayRows
    : months;
  const perMonthCaption = perDay
    ? plays
      ? m.stats_per_day_alt_plays()
      : m.stats_per_day_alt()
    : plays
      ? m.stats_per_month_alt_plays()
      : m.stats_per_month_alt();
  const rewatched = adv.rewatched;
  const compared = !!(cmp && other && (!perDay || cmp.perDay));

  const heat = adv.heat;
  const withTime = heat.total - heat.noTime;
  const detailHeat = (day: string, hour: number, n: number) =>
    m.stats_when_detail({ day, hour: `${String(hour).padStart(2, "0")}:00`, count: n });

  const src = groupSources(adv.bySource);
  const srcMonths = src.perMonth.map((x) => ({
    id: x.month,
    label: monthName(x.month),
    counts: x.counts,
  }));
  const srcNames = src.sources.map((id) => ({
    id,
    label: sourceLabel(id),
    neutral: id === "other",
  }));

  const sessions = adv.sessions.slice(0, 5);
  const vsT = adv.vsTmdb;
  const crew = adv.crew;
  const people: {
    name: string;
    titles: number;
    minutes: number;
    id?: number;
    profilePath?: string | null;
  }[] = crewTab === "directors" ? crew.directors : crew.actors;
  const peak = Math.max(0.5, ...[...vsT.above, ...vsT.below].map((x) => Math.abs(x.diff)));

  const outcomeParts = [
    { id: "finished", label: m.stats_finished(), value: o.finished },
    { id: "watching", label: m.stats_watching(), value: o.watching },
    { id: "stopped", label: m.stats_stopped(), value: o.stopped },
  ];

  return (
    <>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile
          label={m.stats_time_watched()}
          value={duration(t.minutes)}
          delta={vs(t.minutes, cmp?.totals.minutes, duration)}
        />
        <Tile
          label={m.stats_episodes()}
          value={count(t.episodes)}
          delta={vs(t.episodes, cmp?.totals.episodes, count)}
        />
        <Tile
          label={m.stats_films()}
          value={count(t.films)}
          delta={vs(t.films, cmp?.totals.films, count)}
        />
        <Tile
          label={m.stats_series_finished()}
          value={finishedShare === null ? "–" : `${finishedShare}%`}
          note={
            finishedShare === null
              ? undefined
              : m.stats_finished_note({ finished: o.finished, started: o.started })
          }
        />
      </dl>

      <AdvPanel
        title={perDay ? m.stats_per_day() : m.stats_per_month()}
        note={
          compared
            ? m.stats_per_month_cmp({
                measure: plays ? m.stats_f_plays() : m.stats_f_hours(),
                a: own,
                b: other,
              })
            : plays
              ? m.stats_f_plays()
              : m.stats_f_hours()
        }
        onDownload={() =>
          downloadCsv(
            perDay ? "per-day" : "per-month",
            [perDay ? m.stats_csv_date() : m.stats_csv_month(), own, ...(compared ? [other] : [])],
            rows.map((x) => [x.id, ...x.values]),
          )
        }
      >
        {compared && (
          <Legend
            items={[
              { id: "a", label: own, swatch: SERIES_BG[0] ?? "" },
              { id: "b", label: other, swatch: SERIES_BG[1] ?? "" },
            ]}
          />
        )}
        {compared ? (
          <CompareBars
            months={rows}
            names={[own, other]}
            {...(perDay ? { maxLabels: 8 } : {})}
            format={format}
            caption={perMonthCaption}
          />
        ) : (
          <BarChart
            data={rows.map((x) => ({
              id: x.id,
              label: x.label,
              ...(x.short ? { short: x.short } : {}),
              value: x.values[0] ?? 0,
            }))}
            {...(perDay ? { labelEvery: Math.max(1, Math.ceil(rows.length / 8)) } : {})}
            caption={perMonthCaption}
            format={format}
            animate={false}
          />
        )}
      </AdvPanel>

      <div className="flex items-center gap-2 pt-2">
        <h2 className="t-section-title">{m.stats_adv_title()}</h2>
        <span className="rounded-full bg-accent-soft px-2 py-0.5 t-micro text-accent">
          {m.stats_adv_only()}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
        <AdvPanel
          title={m.stats_when()}
          note={m.stats_when_note()}
          onDownload={
            withTime > 0
              ? () =>
                  downloadCsv(
                    "when-you-watch",
                    [m.stats_csv_day(), ...Array.from({ length: 24 }, (_, h) => `${h}:00`)],
                    [1, 2, 3, 4, 5, 6, 0].map((d) => [
                      weekdayNames[d] ?? "",
                      ...(heat.cells[d] ?? []),
                    ]),
                  )
              : undefined
          }
        >
          {withTime < HEAT_MIN ? (
            <Little>{m.stats_when_few()}</Little>
          ) : (
            <HourHeat
              cells={heat.cells}
              dayLabels={weekdayNames}
              caption={m.stats_when()}
              detail={detailHeat}
              less={m.stats_less()}
              more={m.stats_more()}
            />
          )}
          {heat.noTime > 0 && (
            <p className="t-meta text-ink-muted">{m.stats_when_none({ count: heat.noTime })}</p>
          )}
        </AdvPanel>

        <AdvPanel
          title={m.stats_by_source()}
          note={m.stats_by_source_note()}
          onDownload={
            src.sources.length
              ? () =>
                  downloadCsv(
                    "by-source",
                    [m.stats_csv_month(), ...srcNames.map((x) => x.label)],
                    srcMonths.map((x) => [x.id, ...x.counts]),
                  )
              : undefined
          }
        >
          {src.sources.length === 0 ? (
            <Little>{m.stats_few()}</Little>
          ) : (
            <>
              <Legend
                items={srcNames.map((x, i) => ({
                  id: x.id,
                  label: x.label,
                  swatch: x.neutral ? "bg-div-mid" : (SERIES_BG[i] ?? ""),
                }))}
              />
              <StackedBars
                months={srcMonths}
                series={srcNames}
                caption={m.stats_by_source()}
                format={(n) => m.count_viewings({ count: n })}
              />
            </>
          )}
        </AdvPanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
        <AdvPanel
          title={m.stats_sessions()}
          note={m.stats_sessions_note()}
          onDownload={
            sessions.length
              ? () =>
                  downloadCsv(
                    "longest-sessions",
                    [
                      m.stats_csv_title(),
                      m.stats_csv_day(),
                      m.stats_csv_count(),
                      m.stats_csv_minutes(),
                    ],
                    sessions.map((x) => [x.title, x.day, x.count, x.minutes]),
                  )
              : undefined
          }
        >
          {sessions.length === 0 ? (
            <Little>{m.stats_sessions_none()}</Little>
          ) : (
            <ol className="flex flex-col gap-2">
              {sessions.map((x) => (
                <li key={`${x.titleKey}:${x.startAt}`}>
                  <Link
                    to="/title/$key"
                    params={{ key: x.titleKey }}
                    className="flex items-center gap-3 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <Poster path={x.posterPath} title={x.title} size="row" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="t-row-title truncate" title={x.title}>
                        {x.title}
                      </span>
                      <span className="t-meta text-ink-muted">
                        {m.stats_session_line({ count: x.count, date: formatDate(x.day) })}
                      </span>
                    </span>
                    <span className="flex-none t-secondary tabular-nums">
                      {duration(x.minutes)}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </AdvPanel>

        <AdvPanel
          title={m.stats_outcome()}
          note={m.stats_outcome_note({ count: o.started })}
          onDownload={
            o.started > 0
              ? () =>
                  downloadCsv(
                    "series-started",
                    [m.stats_csv_outcome(), m.stats_csv_count()],
                    outcomeParts.map((x) => [x.label, x.value]),
                  )
              : undefined
          }
        >
          {o.started === 0 ? (
            <Little>{m.stats_outcome_none()}</Little>
          ) : (
            <>
              <OutcomeBar
                parts={outcomeParts}
                label={outcomeParts.map((x) => `${x.label}: ${x.value}`).join(", ")}
              />
              <ul className="flex flex-col gap-1">
                {outcomeParts.map((x, i) => (
                  <li key={x.id} className="flex min-h-8 items-center gap-3 t-secondary">
                    <span
                      aria-hidden="true"
                      className={`size-2.5 flex-none rounded-[3px] ${SERIES_BG[i]}`}
                    />
                    <span className="flex-1">{x.label}</span>
                    <span className="tabular-nums">
                      {x.value} · {Math.round((x.value / o.started) * 100)}%
                    </span>
                  </li>
                ))}
              </ul>
              {o.medianDaysToFinishSeason !== null && (
                <p className="t-meta text-ink-muted">
                  {m.stats_median({ days: o.medianDaysToFinishSeason })}
                </p>
              )}
            </>
          )}
        </AdvPanel>

        <AdvPanel
          title={m.stats_rewatched()}
          note={m.stats_rewatched_note()}
          onDownload={
            rewatched.length && f.rewatches
              ? () =>
                  downloadCsv(
                    "most-rewatched",
                    [m.stats_csv_title(), m.stats_csv_rewatches(), m.stats_csv_minutes()],
                    rewatched.map((x) => [x.title, x.count, x.minutes]),
                  )
              : undefined
          }
        >
          {!f.rewatches ? (
            <>
              <Little>{m.stats_rewatched_off()}</Little>
              {onRewatches && (
                <button
                  type="button"
                  onClick={onRewatches}
                  className="min-h-[var(--size-tap)] self-start rounded-full bg-raised px-5 t-label outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {m.stats_rewatched_on()}
                </button>
              )}
            </>
          ) : rewatched.length === 0 ? (
            <Little>{m.stats_rewatched_none()}</Little>
          ) : (
            <ol className="flex flex-col gap-2">
              {rewatched.map((x) => (
                <li key={x.titleKey}>
                  <Link
                    to="/title/$key"
                    params={{ key: x.titleKey }}
                    className="flex items-center gap-3 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="t-row-title truncate" title={x.title}>
                        {x.title}
                      </span>
                      <span className="t-meta text-ink-muted">
                        {x.kind === "movie"
                          ? m.stats_rewatched_film({ count: x.count + 1 })
                          : m.stats_rewatched_series({ count: x.count })}
                      </span>
                    </span>
                    <span className="flex-none t-secondary tabular-nums">
                      {duration(x.minutes)}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </AdvPanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
        <AdvPanel
          title={m.stats_vs()}
          note={m.stats_vs_note()}
          onDownload={
            vsT.count >= VS_MIN
              ? () =>
                  downloadCsv(
                    "you-against-tmdb",
                    [
                      m.stats_csv_title(),
                      m.stats_csv_you(),
                      m.stats_csv_tmdb(),
                      m.stats_csv_diff(),
                    ],
                    [...vsT.above, ...vsT.below].map((x) => [x.title, x.stars, x.tmdb, x.diff]),
                  )
              : undefined
          }
        >
          {vsT.count < VS_MIN ? (
            <Little>{m.stats_vs_none()}</Little>
          ) : (
            <>
              <Legend
                items={[
                  { id: "up", label: m.stats_vs_up(), swatch: "bg-div-up" },
                  { id: "down", label: m.stats_vs_down(), swatch: "bg-div-down" },
                ]}
              />
              <ul className="flex flex-col gap-2">
                {[...vsT.above, ...vsT.below].map((x) => (
                  <li key={x.titleKey}>
                    <Link
                      to="/title/$key"
                      params={{ key: x.titleKey }}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="t-row-title truncate" title={x.title}>
                          {x.title}
                        </span>
                        <span className="t-meta text-ink-muted">
                          {m.stats_vs_row({ you: stars(x.stars), tmdb: stars(x.tmdb) })}
                        </span>
                      </span>
                      <DivergingBar diff={x.diff} max={peak} />
                    </Link>
                  </li>
                ))}
              </ul>
              {vsT.average !== null && (
                <p className="t-meta text-ink-muted">
                  {vsT.average === 0
                    ? m.stats_vs_same()
                    : vsT.average > 0
                      ? m.stats_vs_avg_up({ stars: stars(Math.abs(vsT.average)) })
                      : m.stats_vs_avg_down({ stars: stars(Math.abs(vsT.average)) })}
                </p>
              )}
            </>
          )}
        </AdvPanel>

        <AdvPanel
          title={m.stats_crew()}
          note={m.stats_crew_note()}
          onDownload={
            people.length
              ? () =>
                  downloadCsv(
                    crewTab,
                    [m.stats_csv_name(), m.stats_csv_titles(), m.stats_csv_minutes()],
                    people.map((x) => [x.name, x.titles, x.minutes]),
                  )
              : undefined
          }
        >
          <Segmented
            label={m.stats_crew()}
            value={crewTab}
            onChange={setCrewTab}
            options={[
              { value: "directors", label: m.stats_directors() },
              { value: "actors", label: m.stats_actors() },
            ]}
          />
          {people.length === 0 ? (
            <Little>{m.stats_crew_none()}</Little>
          ) : (
            <ol className="flex flex-col gap-2">
              {people.slice(0, 5).map((p) => {
                const body = (
                  <>
                    <span className="flex size-10 flex-none items-center justify-center overflow-hidden rounded-full bg-raised text-ink-muted">
                      {p.profilePath ? (
                        <img
                          src={imageUrl(p.profilePath, "w185") ?? ""}
                          alt=""
                          loading="lazy"
                          className="size-full object-cover"
                        />
                      ) : (
                        <User size={18} aria-hidden="true" />
                      )}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="t-row-title truncate" title={p.name}>
                        {p.name}
                      </span>
                      <span className="t-meta text-ink-muted">
                        {m.stats_people_line({ count: p.titles })}
                      </span>
                    </span>
                    <span className="flex-none t-secondary tabular-nums">
                      {duration(p.minutes)}
                    </span>
                  </>
                );
                const cls =
                  "flex items-center gap-3 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent";
                return (
                  <li key={p.id ?? p.name}>
                    {p.id !== undefined ? (
                      <Link to="/person/$id" params={{ id: String(p.id) }} className={cls}>
                        {body}
                      </Link>
                    ) : (
                      <div className={cls}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </AdvPanel>
      </div>
    </>
  );
}
