// The calendar: an agenda list and a month view of what airs.
import {
  bundleBySeries,
  type CalendarEntry,
  entryDay,
  episodeRange,
  groupByDay,
} from "@dimfall/core";
import { Link } from "@tanstack/react-router";
import { CalendarDays, ChevronLeft, ChevronRight, Info, List } from "lucide-react";
import { useRef, useState } from "react";
import { m } from "../../i18n.ts";
import { dayLabel, relativeDay, timeLabel, todayIn } from "../../lib.ts";
import { deviceTimeZone, storage } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { useFlip } from "../../ui/flip.ts";
import { MarkButton } from "../../ui/MarkButton.tsx";
import { duration } from "../../ui/motion-tokens.ts";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import { type CalendarFilter, useCalendar, usePreferences } from "../tracking/queries.ts";
import { useMark } from "../tracking/useMark.tsx";
import { CalendarLink } from "./CalendarLink.tsx";

const DAY = 86_400_000;
const STEP_DAYS = 30;
const MAX_DAYS = 90;
/** Storage key: the list or the month. */
const VIEW = "calendar-view";
const FILTER = "calendar-filter";

type ApiEntry = NonNullable<ReturnType<typeof useCalendar>["data"]>["entries"][number];
type Entry = CalendarEntry & { posterPath: string | null; watched: boolean };
type Bundle = { key: string; entries: Entry[] };

/** The server's entry, with its air time as the milliseconds the core helpers take. */
const toEntry = (e: ApiEntry): Entry => ({
  ...e,
  airstamp: e.airstamp === null ? null : Date.parse(e.airstamp),
});

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const focus = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";
/** Season premiere and finale: the same neutral info chip, an icon beside the words. */
const chipInfo =
  "inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 t-micro text-info";

/** One row: a film, an episode, or several episodes of one series on the same day. */
function BundleRow({ b, tz, today }: { b: Bundle; tz: string | null; today?: string }) {
  const first = b.entries[0] as Entry;
  const { mark } = useMark();
  const [marked, setMarked] = useState(false);
  const many = b.entries.length > 1;
  const watched = b.entries.every((e) => e.watched);
  const premiere = b.entries.find((e) => e.premiere)?.premiere ?? null;
  const finale = b.entries.some((e) => e.finale);
  // Episodes that aired today can be marked from here, as the missed ones above the list can.
  const open = b.entries.filter((e) => e.kind === "episode" && !e.watched && e.episodeId !== null);
  const aired =
    today !== undefined &&
    open.length > 0 &&
    entryDay(first, tz) === today &&
    open.every((e) => e.airstamp === null || e.airstamp <= Date.now());
  const range = episodeRange(b.entries);
  return (
    <li className="flex items-center gap-1 rounded-lg hover:bg-hover">
      <Link
        to="/title/$key"
        params={{ key: first.titleKey }}
        className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 ${focus} `}
      >
        <Poster path={first.posterPath} title="" size="row" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={`t-row-title line-clamp-1 ${watched ? "text-ink-dim" : ""}`}>
            {first.title}
          </span>
          <span className={`t-meta ${watched ? "text-ink-dim" : "text-ink-muted"}`}>
            {[
              first.kind === "film" ? m.calendar_film() : episodeRange(b.entries),
              many ? m.calendar_episodes({ count: b.entries.length }) : "",
              first.airstamp === null ? m.calendar_date_only() : timeLabel(first.airstamp, tz),
              watched ? m.calendar_watched() : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {(premiere || finale) && (
            <span className="flex flex-wrap gap-1.5 pt-0.5">
              {premiere && (
                <span className={chipInfo}>
                  <Info size={12} aria-hidden="true" className="flex-none" />
                  {premiere === "series"
                    ? m.calendar_series_premiere()
                    : m.calendar_season_premiere()}
                </span>
              )}
              {finale && (
                <span className={chipInfo}>
                  <Info size={12} aria-hidden="true" className="flex-none" />
                  {m.calendar_season_finale()}
                </span>
              )}
            </span>
          )}
        </span>
      </Link>
      {aired && (
        <MarkButton
          size="md"
          done={marked}
          label={m.calendar_mark_missed({ title: first.title, episodes: range })}
          onPress={() => {
            if (marked) return;
            setMarked(true);
            mark({
              titleKey: first.titleKey,
              items: open.map((e) => ({
                episodeId: e.episodeId,
                watchedAt: new Date().toISOString(),
                precision: "exact",
              })),
              message: m.calendar_marked_missed({ title: first.title, episodes: range }),
              onUndo: () => setMarked(false),
            });
          }}
        />
      )}
    </li>
  );
}

/** The agenda: days down the page, each with its titles beside the date. */
function ListView({ entries, tz, today }: { entries: Entry[]; tz: string | null; today: string }) {
  return (
    <div className="flex flex-col gap-4">
      {groupByDay(entries, tz).map((g) => (
        <section
          key={g.day}
          aria-label={dayLabel(g.day, today)}
          className="grid gap-x-6 gap-y-1 md:grid-cols-[160px_minmax(0,1fr)]"
        >
          <h2
            className={`t-label pt-2 md:sticky md:top-20 md:self-start ${g.day === today ? "text-accent" : "text-ink-muted"}`}
          >
            {dayLabel(g.day, today)}
            {/* From the day after tomorrow, how far away it is: "in 4 days". */}
            {g.day > addDays(today, 1) && (
              <span className="t-meta block font-normal text-ink-muted">
                {relativeDay(g.day, new Date(`${today}T12:00:00`))}
              </span>
            )}
          </h2>
          <ul className="grid gap-x-6 lg:grid-cols-2">
            {bundleBySeries(g.entries).map((b) => (
              <BundleRow key={b.key} b={b} tz={tz} today={today} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * Missed this week (TV Time's "watch list" for the days just gone): episodes of the last seven
 * days I have not watched, one row per series, each marked in one tap.
 */
function MissedWeek({
  today,
  filter,
  tz,
}: {
  today: string;
  filter: CalendarFilter;
  tz: string | null;
}) {
  const { data } = useCalendar(addDays(today, -7), addDays(today, -1), filter);
  const { mark } = useMark();
  const [done, setDone] = useState<Set<string>>(new Set());
  // A marked row leaves (fast, exit), then the rest close up (FLIP).
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const list = useRef<HTMLUListElement>(null);
  useFlip(list);
  const missed = (data?.entries ?? [])
    .map(toEntry)
    .filter((e) => e.kind === "episode" && !e.watched && e.episodeId !== null);
  const bundles = bundleBySeries(missed).filter((b) => !done.has(b.key));
  if (bundles.length === 0) return null;
  return (
    <section aria-label={m.calendar_missed()} className="flex flex-col gap-2">
      <h2 className="t-section-title">{m.calendar_missed()}</h2>
      <ul ref={list} className="relative grid gap-x-6 lg:grid-cols-2">
        {bundles.map((b) => {
          const first = b.entries[0] as Entry;
          const range = episodeRange(b.entries);
          return (
            <li
              key={b.key}
              data-flip={b.key}
              className={`flex items-center gap-3 rounded-lg px-2 py-1.5 transition-[opacity,transform,translate] duration-[var(--duration-fast)] ease-[var(--ease-exit)] hover:bg-hover ${leaving.has(b.key) ? "-translate-y-2 opacity-0" : ""}`}
            >
              <Link
                to="/title/$key"
                params={{ key: first.titleKey }}
                className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg ${focus}`}
              >
                <Poster path={first.posterPath} title="" size="row" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="t-row-title line-clamp-1">{first.title}</span>
                  <span className="t-meta text-ink-muted">
                    {[
                      range,
                      b.entries.length > 1 ? m.calendar_episodes({ count: b.entries.length }) : "",
                      dayLabel(entryDay(first, tz), today),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </Link>
              <MarkButton
                size="md"
                done={leaving.has(b.key)}
                label={m.calendar_mark_missed({ title: first.title, episodes: range })}
                onPress={() => {
                  if (leaving.has(b.key)) return;
                  setLeaving((cur) => new Set(cur).add(b.key));
                  setTimeout(() => setDone((cur) => new Set(cur).add(b.key)), duration.fast * 1000);
                  mark({
                    titleKey: first.titleKey,
                    items: b.entries.map((e) => ({
                      episodeId: e.episodeId,
                      watchedAt: new Date().toISOString(),
                      precision: "exact",
                    })),
                    message: m.calendar_marked_missed({ title: first.title, episodes: range }),
                    onUndo: () => {
                      const without = (cur: Set<string>) => {
                        const next = new Set(cur);
                        next.delete(b.key);
                        return next;
                      };
                      setDone(without);
                      setLeaving(without);
                    },
                  });
                }}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const monthName = (first: string) =>
  new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    Date.parse(`${first}T12:00:00Z`),
  );
const weekdays = () =>
  [0, 1, 2, 3, 4, 5, 6].map((i) =>
    new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(
      Date.UTC(2024, 0, 1 + i),
    ),
  );

/**
 * A month in squares, Monday first. The titles of the chosen day are below it, or beside it on a
 * wide screen; until one is chosen that is today, or the month's first day with something on it.
 */
function MonthView({
  first,
  entries,
  tz,
  today,
  pending,
}: {
  first: string;
  entries: Entry[];
  tz: string | null;
  today: string;
  pending: boolean;
}) {
  const offset = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(first, -offset);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const byDay = new Map(groupByDay(entries, tz).map((g) => [g.day, bundleBySeries(g.entries)]));
  const [chosen, setChosen] = useState<string | null>(null);
  const month = first.slice(0, 7);
  const shown =
    chosen ??
    (today.startsWith(month)
      ? today
      : (cells.find((d) => d.startsWith(month) && byDay.has(d)) ?? null));

  return (
    <div className="flex flex-col gap-4 min-[90rem]:grid min-[90rem]:grid-cols-[minmax(0,1fr)_20rem] min-[90rem]:items-start min-[90rem]:gap-8">
      <div className="card-sheen overflow-hidden rounded-2xl border border-hairline bg-surface-card">
        <div aria-hidden="true" className="grid grid-cols-7 border-b border-hairline">
          {weekdays().map((w) => (
            <span key={w} className="px-2 py-2 text-center t-micro uppercase text-ink-muted">
              {w}
            </span>
          ))}
        </div>
        {/* Another month fades in; the buttons that change it are outside, so focus stays. */}
        <div key={month} className="fade-in grid grid-cols-7">
          {cells.map((day) => {
            const bundles = byDay.get(day) ?? [];
            const outside = !day.startsWith(month);
            const isToday = day === today;
            const isShown = day === shown;
            return (
              <button
                key={day}
                type="button"
                onClick={() => setChosen(day)}
                aria-pressed={isShown}
                className={`relative flex min-h-16 flex-col gap-1.5 border-b border-r border-hairline p-1.5 text-left hover:bg-hover lg:min-h-28 lg:p-2 [&:nth-child(7n)]:border-r-0 ${isShown ? "bg-accent-soft" : ""} ${focus}`}
              >
                {/* Beside the visible words, not instead of them: voice control goes by what is seen. */}
                <span className="sr-only">
                  {`${dayLabel(day, today)}: ${bundles.length === 0 ? m.calendar_cell_none() : bundles.length === 1 ? m.calendar_cell_one() : m.calendar_cell({ count: bundles.length })}`}
                </span>
                <span
                  className={`flex size-6 items-center justify-center rounded-full t-micro ${isToday ? "bg-accent text-on-accent" : outside ? "text-ink-dim" : "text-ink-muted"}`}
                >
                  {Number(day.slice(8))}
                </span>
                {pending || bundles.length === 0 ? null : (
                  <>
                    {/* Phone: a dot per series (up to three) and the rest as a count. */}
                    <span
                      aria-hidden="true"
                      className="flex flex-wrap items-center gap-1 pl-1 lg:hidden"
                    >
                      {bundles.slice(0, 3).map((b) => (
                        <span key={b.key} className="size-2 rounded-full bg-accent" />
                      ))}
                      {bundles.length > 3 && (
                        <span className="t-micro text-ink-muted">+{bundles.length - 3}</span>
                      )}
                    </span>
                    {/* Wider: a small poster and the title per series. */}
                    <span className="hidden min-w-0 flex-col gap-1 lg:flex">
                      {bundles.slice(0, 3).map((b) => {
                        const e = b.entries[0] as Entry;
                        const poster = imageUrl(e.posterPath, "w92");
                        return (
                          <span
                            key={b.key}
                            className="flex min-w-0 items-center gap-1.5 rounded-md bg-raised/60 p-0.5 pr-1.5"
                          >
                            {poster ? (
                              <img
                                src={poster}
                                alt=""
                                loading="lazy"
                                className="h-7 w-5 flex-none rounded-[3px] object-cover"
                              />
                            ) : (
                              <span className="h-7 w-5 flex-none rounded-[3px] bg-raised-2" />
                            )}
                            <span className="min-w-0 truncate t-micro">
                              {e.kind === "episode" && (
                                <span className="text-accent">{episodeRange(b.entries)} </span>
                              )}
                              {e.title}
                            </span>
                          </span>
                        );
                      })}
                      {bundles.length > 3 && (
                        <span className="t-micro text-ink-muted">+{bundles.length - 3}</span>
                      )}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {shown && (
        <section
          aria-label={dayLabel(shown, today)}
          className="flex min-w-0 flex-col gap-1 min-[90rem]:sticky min-[90rem]:top-20"
        >
          <h2 className="t-section-title">{dayLabel(shown, today)}</h2>
          {(byDay.get(shown) ?? []).length === 0 ? (
            <p className="t-secondary text-ink-muted">{m.calendar_nothing_that_day()}</p>
          ) : (
            <ul className="grid gap-x-6 lg:grid-cols-2 min-[90rem]:grid-cols-1">
              {(byDay.get(shown) ?? []).map((b) => (
                <BundleRow key={b.key} b={b} tz={tz} today={today} />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * Calendar: what is coming, as a list of days or as a month of squares, in my time
 * zone. Episodes of one series on one day are one row ("S2E1–E8"). Premieres and finales are
 * marked, an exact time is shown when TVmaze knows it and "Date only" when it does not. Episode
 * names are never shown here: the calendar is where the spoiler shield cannot help.
 */
export function CalendarPage() {
  const prefs = usePreferences();
  const tz = prefs.data?.timezone ?? deviceTimeZone() ?? null;
  const today = todayIn(tz);
  const [filter, setFilterState] = useState<CalendarFilter>(() => {
    const kept = storage.get(FILTER);
    return kept === "watching" || kept === "watchlist" ? kept : "all";
  });
  const setFilter = (next: CalendarFilter) => {
    setFilterState(next);
    storage.set(FILTER, next);
  };
  const [days, setDays] = useState(STEP_DAYS);
  const [month, setMonth] = useState(monthStart(today));
  const [subscribing, setSubscribing] = useState(false);
  // A phone has no room for the filter's three words beside the switch: it gets a menu.
  const roomy = useMedia("(min-width: 768px)");
  // Until one is picked on this device: the month where it fits, the list on a phone.
  const [picked, setPicked] = useState(() => storage.get(VIEW));
  const view = picked === "month" || picked === "list" ? picked : roomy ? "month" : "list";

  // The list runs from today; the month covers its six weeks of squares.
  const gridStart = addDays(month, -((new Date(`${month}T12:00:00Z`).getUTCDay() + 6) % 7));
  const from = view === "list" ? today : gridStart;
  const to = view === "list" ? addDays(today, days - 1) : addDays(gridStart, 41);
  const { data, isPending, isError, refetch } = useCalendar(from, to, filter);
  // Missed this week sits above the list: both wait for each other, so neither pushes the other
  // down when it arrives (CLS budget). The same query MissedWeek reads, shared.
  const missed = useCalendar(addDays(today, -7), addDays(today, -1), filter);
  const listLoading = view === "list" && (isPending || missed.isPending);
  const entries = (data?.entries ?? []).map(toEntry);
  const shiftMonth = (n: number) => {
    const d = new Date(`${month}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    setMonth(d.toISOString().slice(0, 10));
  };

  const filterLabels: Record<CalendarFilter, string> = {
    all: m.calendar_all(),
    watching: m.calendar_watching(),
    watchlist: m.calendar_watchlist(),
  };
  const filterSwitch = (
    <Segmented
      label={m.calendar_filter()}
      value={filter}
      onChange={setFilter}
      options={(["all", "watching", "watchlist"] as const).map((value) => ({
        value,
        label: filterLabels[value],
      }))}
    />
  );
  const viewSwitch = (
    <fieldset className="m-0 flex rounded-full border-0 bg-raised p-1">
      <legend className="sr-only">{m.calendar_view()}</legend>
      {(
        [
          ["list", m.calendar_view_list(), List],
          ["month", m.calendar_view_month(), CalendarDays],
        ] as const
      ).map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          aria-label={label}
          title={label}
          onClick={() => {
            setPicked(value);
            storage.set(VIEW, value);
          }}
          className={`flex size-[var(--size-tap)] items-center justify-center rounded-full ${view === value ? "bg-raised-2 text-ink" : "text-ink-muted hover:text-ink"} ${focus}`}
        >
          <Icon size={18} aria-hidden="true" />
        </button>
      ))}
    </fieldset>
  );
  const subscribe = (
    <Button variant={roomy ? "secondary" : "quiet"} onPress={() => setSubscribing(true)}>
      {m.calendar_subscribe()}
    </Button>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="t-large-title">{m.calendar_title()}</h1>
        {roomy ? (
          <div className="flex flex-wrap items-center gap-2">
            {filterSwitch}
            {viewSwitch}
            {subscribe}
          </div>
        ) : (
          subscribe
        )}
      </div>

      {!roomy && (
        <div className="flex flex-wrap items-center gap-2">
          {viewSwitch}
          <PillSelect
            aria-label={m.calendar_filter()}
            value={filter}
            active={filter !== "all"}
            onChange={(e) => setFilter(e.target.value as CalendarFilter)}
          >
            {(["all", "watching", "watchlist"] as const).map((value) => (
              <option key={value} value={value}>
                {filterLabels[value]}
              </option>
            ))}
          </PillSelect>
        </div>
      )}

      {view === "month" && (
        <div className="flex items-center gap-2">
          <Button
            variant="quiet"
            aria-label={m.calendar_previous_month()}
            onPress={() => shiftMonth(-1)}
            className="px-3"
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </Button>
          <h2 className="t-section-title min-w-[10ch] text-center capitalize">
            {monthName(month)}
          </h2>
          <Button
            variant="quiet"
            aria-label={m.calendar_next_month()}
            onPress={() => shiftMonth(1)}
            className="px-3"
          >
            <ChevronRight size={20} aria-hidden="true" />
          </Button>
          {month !== monthStart(today) && (
            <Button variant="quiet" onPress={() => setMonth(monthStart(today))}>
              {m.calendar_this_month()}
            </Button>
          )}
        </div>
      )}

      {listLoading && (
        <ul aria-label={m.calendar_loading()} className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-3 py-1.5">
              <Skeleton style={{ width: "var(--size-poster-row)", aspectRatio: "2 / 3" }} />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-1/3" />
              </div>
            </li>
          ))}
        </ul>
      )}

      {isError && (
        <ErrorState
          title={m.calendar_error_title()}
          body={m.calendar_error_body()}
          onRetry={() => void refetch()}
        />
      )}

      {view === "list" && data && entries.length === 0 && (
        <EmptyState
          title={m.calendar_empty_title()}
          body={m.calendar_empty_body()}
          action={{ to: "/discover", label: m.calendar_find() }}
          art="calendar"
        />
      )}

      {view === "list" ? (
        !listLoading && (
          <>
            <MissedWeek today={today} filter={filter} tz={tz} />
            <ListView entries={entries} tz={tz} today={today} />
            {data && days < MAX_DAYS && (
              <div>
                <Button
                  variant="secondary"
                  onPress={() => setDays((d) => Math.min(MAX_DAYS, d + STEP_DAYS))}
                >
                  {m.calendar_more()}
                </Button>
              </div>
            )}
          </>
        )
      ) : (
        <MonthView
          key={month}
          first={month}
          entries={entries.filter((e) => entryDay(e, tz) >= gridStart)}
          tz={tz}
          today={today}
          pending={isPending}
        />
      )}

      <Sheet isOpen={subscribing} onOpenChange={setSubscribing} title={m.link_title()}>
        <CalendarLink />
      </Sheet>
    </div>
  );
}
