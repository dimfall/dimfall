// The Up Next screen: Continue, New episodes and Start watching.
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { api } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import {
  episodeCode,
  formatDate,
  minutesLabel,
  relativeDay,
  showStateLabel,
  todayIn,
} from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { useFlip } from "../../ui/flip.ts";
import { MarkButton } from "../../ui/MarkButton.tsx";
import { backdropSrcSet, imageUrl, Poster } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { SwipeToMark } from "../../ui/SwipeToMark.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { type Dating, MarkSheet } from "../title/MarkSheet.tsx";
import { FinishedMoment, type Moment } from "../tracking/FinishedMoment.tsx";
import { useCalendar, useLibrary, usePreferences, useUpNext } from "../tracking/queries.ts";
import { useMark } from "../tracking/useMark.tsx";
import { NowWatching, useNowWatching } from "./NowWatching.tsx";

type UpNext = NonNullable<ReturnType<typeof useUpNext>["data"]>;
type Episode = UpNext["items"][number]["next"];

/** One episode to show: the same row serves Continue, New episodes and Start watching. */
interface Row {
  /** Unique on the screen: a series can be in Continue and in New at once. */
  id: string;
  titleKey: string;
  title: string;
  posterPath: string | null;
  /** The series' wide image, for the hero. */
  backdropPath?: string | null;
  state: string;
  episode: Episode;
  progress?: number;
  /** Continue rows: episodes watched of those aired. */
  watched?: number;
  aired?: number;
  /** Episodes aired and still unwatched after this one. */
  left?: number;
  /** Set on Continue rows: what finishing this episode finishes. */
  finishes?: "season" | "series" | "upToDate" | null;
  badge?: string;
  onDismiss?: () => void;
}

/**
 * A row's picture: the episode's still (16:9), blurred while the spoiler shield is on, as TV Time
 * and Trakt show it; the series' wide image without a still, its poster without either. Continue
 * rows carry the series' progress on the bottom edge.
 */
function RowArt({ row, shield }: { row: Row; shield: boolean }) {
  const still = imageUrl(row.episode.stillPath, "w185");
  const src = still ?? imageUrl(row.backdropPath, "w780");
  if (!src) {
    return (
      <Poster
        path={row.posterPath}
        title=""
        size="row"
        {...(row.progress !== undefined ? { progress: row.progress } : {})}
      />
    );
  }
  return (
    <span className="relative block aspect-video w-20 flex-none overflow-hidden rounded-md bg-raised-2 sm:w-32">
      <FadeImg
        key={src}
        src={src}
        alt=""
        loading="lazy"
        className={`size-full object-cover ${shield && still ? "scale-110 blur-md" : ""}`}
      />
      <span className="pointer-events-none absolute inset-0 rounded-md shadow-[inset_0_0_0_1px_var(--c-poster-edge)]" />
      {row.progress !== undefined && (
        <span className="absolute inset-x-0 bottom-0 h-1 bg-poster-scrim">
          <span
            className="block h-full origin-left bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
            style={{ transform: `scaleX(${Math.min(1, Math.max(0, row.progress))})` }}
          />
        </span>
      )}
    </span>
  );
}

/**
 * Films to watch (Sequel, TV Time): the films on my watchlist, the latest added first, each marked
 * watched in one tap from here. Up Next is otherwise about series.
 */
function FilmsToWatch() {
  // The same library query Up Next already holds; no second request.
  const library = useLibrary();
  const { mark } = useMark();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const films = (library.data?.items ?? [])
    .filter((f) => f.kind === "movie" && f.status === "want" && !gone.has(f.key))
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
    .slice(0, 12);
  if (films.length === 0) return null;
  return (
    <section aria-label={m.upnext_films()} className="flex flex-col gap-3">
      <h2 className="t-section-title">{m.upnext_films()}</h2>
      <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
        {films.map((f) => (
          <li key={f.key} className="relative w-28 flex-none">
            <Link
              to="/title/$key"
              params={{ key: f.key }}
              className="flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Poster path={f.posterPath} title={f.title} size="grid" />
              <span className="flex flex-col">
                <span className="t-row-title line-clamp-1">{f.title}</span>
                {f.year && <span className="t-meta text-ink-muted">{f.year}</span>}
              </span>
            </Link>
            <span className="absolute top-1 right-1">
              <MarkButton
                size="md"
                done={false}
                label={m.title_mark_film_label({ title: f.title })}
                onPress={() => {
                  setGone((cur) => new Set(cur).add(f.key));
                  mark({
                    titleKey: f.key,
                    items: [
                      { episodeId: null, watchedAt: new Date().toISOString(), precision: "exact" },
                    ],
                    message: m.title_marked_film({ title: f.title }),
                    onUndo: () =>
                      setGone((cur) => {
                        const next = new Set(cur);
                        next.delete(f.key);
                        return next;
                      }),
                  });
                }}
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Coming up (TV Time): the next new episode of each series I follow in the coming two weeks, as
 * posters with how far away it is. Today's are in Up Next already.
 */
function ComingUp({ timeZone }: { timeZone: string | null }) {
  const today = todayIn(timeZone);
  const until = new Date(Date.parse(`${today}T12:00:00Z`) + 14 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const { data } = useCalendar(today, until, "watching");
  const firsts = new Map<string, NonNullable<typeof data>["entries"][number]>();
  for (const e of data?.entries ?? []) {
    if (e.kind !== "episode" || e.watched) continue;
    const day = e.airDate;
    if (day <= today) continue;
    const seen = firsts.get(e.titleKey);
    if (!seen || day < seen.airDate) firsts.set(e.titleKey, e);
  }
  const next = [...firsts.values()].sort((a, b) => a.airDate.localeCompare(b.airDate));
  if (next.length === 0) return null;
  return (
    <section aria-label={m.upnext_coming_up()} className="flex flex-col gap-3">
      <h2 className="t-section-title">{m.upnext_coming_up()}</h2>
      <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
        {next.map((e) => {
          const code = episodeCode(e.season ?? 0, e.number ?? 0);
          return (
            <li key={e.titleKey} className="w-28 flex-none">
              <Link
                to="/title/$key"
                params={{ key: e.titleKey }}
                className="flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="relative block">
                  <Poster path={e.posterPath} title={e.title} size="grid" />
                  <span className="absolute inset-x-1 bottom-1 rounded-full bg-ground/80 px-2 py-0.5 text-center t-micro text-ink backdrop-blur-sm">
                    {relativeDay(e.airDate, new Date(`${today}T12:00:00`))}
                  </span>
                </span>
                <span className="flex flex-col">
                  <span className="t-row-title line-clamp-1">{e.title}</span>
                  <span className="t-meta text-ink-muted">
                    {code}
                    {e.premiere ? ` · ${m.calendar_season_premiere()}` : ""}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A list whose rows move into place when one leaves or arrives (motion.json listChange). */
function FlipList({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  useFlip(ref);
  return (
    <ul ref={ref} className={`relative ${className}`}>
      {children}
    </ul>
  );
}

/**
 * Rows off screen are laid out and painted only when scrolled near, so a long Up Next costs its
 * first screenful at start, not every row. The size hint is a row's own height: the
 * poster's (2:3 of its width) plus the row's padding.
 */
const ROW_OFFSCREEN =
  "[content-visibility:auto] [contain-intrinsic-size:auto_calc(var(--size-poster-row)*1.5+var(--spacing)*4)]";

/** The marked episode's words leave 8px upwards (fast, exit) before the next one rises in. */
const leaveUp = (p: Phase | "gone" | undefined) =>
  p === "leaving" || p === "gone"
    ? "-translate-y-2 opacity-0 transition-[opacity,transform,translate] duration-[var(--duration-fast)] ease-[var(--ease-exit)]"
    : "";

/** The mark choreography (motion.json): fill and check at once, the text leaves, then the row. */
type Phase = "filled" | "leaving";
const LEAVE_AFTER_MS = 100;
const GONE_AFTER_MS = 250;
/** Offline the next episode is not known, so the marked card would stay empty: it returns, done. */
const BACK_AFTER_MS = 1500;
const LONG_PRESS_MS = 500;

/** What marking this next episode completes, when it is the last one of its kind. */
function finishes(it: UpNext["items"][number]): Row["finishes"] {
  const lastAired = it.airedCount - it.watchedCount === 1;
  // The last one left of a season that has aired in full; a weekly season still airing is not done.
  if (it.seasonLeft === 1 && it.seasonComplete) {
    return lastAired && (it.state === "ended" || it.state === "cancelled") ? "series" : "season";
  }
  return lastAired ? "upToDate" : null;
}

/**
 * Up Next: Continue (the next episode of every series being watched), New episodes since the last
 * visit, and Start watching, with one tap to mark. The episode title is behind the spoiler veil
 * until tapped when the shield is on. A marked row stays put with its filled button,
 * then leaves; a second tap cannot add a second viewing.
 */
export function UpNextPage() {
  const { data, isPending, isError, refetch } = useUpNext();
  const prefs = usePreferences();
  const shield = prefs.data?.spoilerShield ?? true;
  // A new account with nothing in it starts with the welcome step (pick what you watch).
  const library = useLibrary("all");
  const navigate = useNavigate();
  const fresh = prefs.data?.onboarded === false && library.data?.items.length === 0;
  useEffect(() => {
    if (fresh) void navigate({ to: "/welcome", replace: true });
  }, [fresh, navigate]);
  const { mark } = useMark();
  // Episode IDs marked on this screen. The list follows the server when it answers.
  const [marked, setMarked] = useState<Map<number, Phase | "gone">>(new Map());
  const [dismissed, setDismissed] = useState<Set<number>>(new Set());
  const toast = useToast();
  const [moment, setMoment] = useState<Moment | null>(null);
  const shownEpisode = useRef(new Map<string, number>());
  // Rows whose words came in as a swap: the class stays so the entrance is never cut short by a
  // later render (the animation runs once, when the keyed words mount).
  const swapKeys = useRef(new Set<string>());
  // The row whose mark button had focus when it was marked: focus follows to the next episode's.
  const refocus = useRef<string | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useFlip(page);
  const phase = (id: number, p: Phase | "gone" | null) =>
    setMarked((cur) => {
      const n = new Map(cur);
      if (p === null) n.delete(id);
      else n.set(id, p);
      return n;
    });

  // Leaving Up Next counts as a visit: later, only episodes that aired after now are new.
  useEffect(
    () => () => {
      void api.POST("/up-next/seen").catch(() => {});
    },
    [],
  );

  // The episode whose date sheet is open (long-press or right-click on its mark button).
  const [dating, setDating] = useState<Row | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longPressed = useRef(false);
  const cancelPress = () => clearTimeout(pressTimer.current);
  const startPress = (row: Row) => {
    longPressed.current = false;
    cancelPress();
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      setDating(row);
    }, LONG_PRESS_MS);
  };

  const markRow = (row: Row, when?: Dating, withIds: string[] = []) => {
    const id = row.episode.id;
    if (marked.has(id)) return;
    const box = row.id === hero?.id ? "hero" : row.id;
    // A keyboard mark that finishes a season hands focus to the finished card instead (it can be
    // rated from there), so focus does not also follow to the next episode.
    let byKeys = false;
    try {
      byKeys = document.activeElement?.matches(":focus-visible") ?? false;
    } catch {
      // No :focus-visible: treat it as a pointer.
    }
    if (
      !(row.finishes && byKeys) &&
      page.current?.querySelector(`[data-flip="${box}"]`)?.contains(document.activeElement)
    ) {
      refocus.current = box;
    }
    phase(id, "filled");
    setTimeout(() => phase(id, "leaving"), LEAVE_AFTER_MS);
    setTimeout(
      () => setMarked((cur) => (cur.has(id) ? new Map(cur).set(id, "gone") : cur)),
      GONE_AFTER_MS + LEAVE_AFTER_MS,
    );
    setTimeout(
      () =>
        setMarked((cur) => {
          const stillThere = [...shownEpisode.current.values()].includes(id);
          return cur.get(id) === "gone" && stillThere ? new Map(cur).set(id, "filled") : cur;
        }),
      GONE_AFTER_MS + LEAVE_AFTER_MS + BACK_AFTER_MS,
    );
    mark({
      ...(withIds.length ? { with: withIds } : {}),
      titleKey: row.titleKey,
      items: [
        {
          episodeId: id,
          watchedAt: when ? when.at : new Date().toISOString(),
          precision: when ? when.precision : "exact",
        },
      ],
      message: m.upnext_marked_message({
        code: episodeCode(row.episode.season, row.episode.number),
        title: row.title,
      }),
      onUndo: () => {
        phase(id, null);
        setMoment((cur) => (cur?.id === id ? null : cur));
      },
    });
    if (row.finishes) {
      const message =
        row.finishes === "season"
          ? m.finished_season({ season: row.episode.season })
          : row.finishes === "series"
            ? m.finished_series({ title: row.title })
            : m.finished_up_to_date({ title: row.title });
      setMoment({
        id,
        message,
        titleKey: row.titleKey,
        title: row.title,
        posterPath: row.posterPath,
        number: row.episode.season,
        whole: row.finishes === "series",
        rate: row.finishes === "season" || row.finishes === "series",
      });
    }
  };

  const visible = (rows: Row[]) =>
    rows.filter((r) => marked.get(r.episode.id) !== "gone" && !dismissed.has(r.episode.id));

  // A series being continued keeps its place when its episode is marked: the next episode takes
  // the old one's place in the same row (or the hero) once the list knows it.
  const continueRows: Row[] = (data?.items ?? []).map((it) => ({
    id: `continue:${it.key}`,
    titleKey: it.key,
    title: it.title,
    posterPath: it.posterPath,
    backdropPath: it.backdropPath,
    state: it.state,
    episode: it.next,
    progress: it.airedCount ? it.watchedCount / it.airedCount : 0,
    watched: it.watchedCount,
    aired: it.airedCount,
    left: it.airedCount - it.watchedCount - 1,
    finishes: finishes(it),
  }));
  const newRows: Row[] = visible(
    (data?.newEpisodes ?? []).flatMap((s) =>
      s.episodes.map((e) => ({
        id: `new:${e.id}`,
        titleKey: s.key,
        title: s.title,
        posterPath: s.posterPath,
        state: s.state,
        episode: e,
        onDismiss: () => {
          setDismissed((cur) => new Set(cur).add(e.id));
          const sent = api
            .POST("/new-episodes/{id}/dismiss", { params: { path: { id: e.id } } })
            .catch(() => {});
          toast.show({
            message: m.upnext_dismissed({
              code: episodeCode(e.season, e.number),
              title: s.title,
            }),
            actionLabel: m.undo(),
            onAction: () => {
              setDismissed((cur) => {
                const next = new Set(cur);
                next.delete(e.id);
                return next;
              });
              void sent.then(() =>
                api
                  .DELETE("/new-episodes/{id}/dismiss", { params: { path: { id: e.id } } })
                  .catch(() => {}),
              );
            },
          });
        },
      })),
    ),
  );
  const startRows: Row[] = visible(
    (data?.startWatching ?? []).map((s) => ({
      id: `start:${s.key}`,
      titleKey: s.key,
      title: s.title,
      posterPath: s.posterPath,
      state: s.state,
      episode: s.next,
      ...(s.premiered ? { badge: m.upnext_premiered() } : {}),
    })),
  );
  // The first series to continue is the hero; the rest follow as rows.
  const hero = continueRows[0];
  const groups = [
    { id: "continue", label: m.upnext_continue(), rows: continueRows.slice(1) },
    { id: "new", label: m.upnext_new_title(), rows: newRows },
    { id: "start", label: m.upnext_start(), rows: startRows },
  ].filter((g) => g.rows.length);
  // Which episode each continued row showed last: a different one now has just taken its place.
  // Until the list knows the next episode (offline, the queue waits) the marked one stays, done.
  const swapIn = (row: Row) => {
    const key = `${row.id}:${row.episode.id}`;
    const was = shownEpisode.current.get(row.id);
    if (was !== undefined && was !== row.episode.id) swapKeys.current.add(key);
    return swapKeys.current.has(key) ? "swap-in" : "";
  };
  useEffect(() => {
    for (const r of continueRows) shownEpisode.current.set(r.id, r.episode.id);
    // The words (and the hero's button) were replaced: put focus on the new mark button.
    const box = refocus.current;
    if (!box) return;
    const el = page.current?.querySelector(`[data-flip="${box}"]`);
    // Someone already moved on to the finished card (to rate it): focus stays there.
    if (!el || document.activeElement?.closest("[data-finished]")) refocus.current = null;
    else if (!el.contains(document.activeElement)) {
      el.querySelector<HTMLElement>("[data-mark]")?.focus();
      refocus.current = null;
    }
  });
  const heroCode = hero ? episodeCode(hero.episode.season, hero.episode.number) : "";
  // Something playing or stopped halfway on a media server is something to watch next: then the
  // empty state would only push those rows down.
  const fromServers = (useNowWatching().data?.items.length ?? 0) > 0;
  const heroImage = hero
    ? (imageUrl(hero.backdropPath, "w1280") ?? imageUrl(hero.episode.stillPath, "w780"))
    : null;

  return (
    <div ref={page} className="rise relative flex flex-col gap-8">
      <h1 className="t-large-title">{m.upnext_title()}</h1>

      {isPending && (
        // The hero's shape first, so nothing moves down when Up Next arrives.
        <Skeleton className="min-h-[300px] w-full rounded-2xl" />
      )}
      {isPending && (
        <ul aria-label={m.upnext_loading()} className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-4 py-2">
              <Skeleton style={{ width: "var(--size-poster-row)", aspectRatio: "2 / 3" }} />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-1/3" />
              </div>
              <Skeleton className="size-[var(--size-mark)] rounded-full" />
            </li>
          ))}
        </ul>
      )}

      {isError && (
        <ErrorState
          title={m.upnext_error_title()}
          body={m.upnext_error_body()}
          onRetry={() => void refetch()}
        />
      )}

      {hero && (
        <section
          aria-label={m.upnext_continue()}
          data-flip="hero"
          className="relative isolate overflow-hidden rounded-2xl bg-surface-card"
        >
          {heroImage && (
            <FadeImg
              key={heroImage}
              src={heroImage}
              srcSet={hero.backdropPath ? backdropSrcSet(hero.backdropPath) : undefined}
              sizes="100vw"
              fetchPriority="high"
              alt=""
              data-backdrop
              data-backdrop-path={hero.backdropPath ?? hero.episode.stillPath ?? undefined}
              shownClass="opacity-90 lg:opacity-60"
              className="absolute inset-0 -z-10 size-full object-cover"
            />
          )}
          {/* On a phone the words run the full width: the scrim rises from the bottom instead. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-gradient-to-t from-ground/90 via-ground/40 to-transparent lg:bg-gradient-to-r lg:from-ground lg:via-ground/80 lg:to-transparent"
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 -z-10 h-1/2 bg-gradient-to-t from-ground/90 to-transparent"
          />
          {/* The words of this episode; when it is marked they leave upwards, and the next
          episode's come up in their place. */}
          <div
            key={`${hero.titleKey}:${hero.episode.id}`}
            className={`flex min-h-[300px] flex-col justify-end gap-3 p-6 lg:min-h-[380px] lg:max-w-[60%] lg:p-10 ${swapIn(hero)} ${leaveUp(marked.get(hero.episode.id))}`}
          >
            <h2 className="t-micro uppercase tracking-[0.12em] text-accent">
              {m.upnext_continue()}
            </h2>
            <Link
              to="/title/$key"
              params={{ key: hero.titleKey }}
              className="t-large-title md:t-display-hero line-clamp-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            >
              {hero.title}
            </Link>
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="t-episode-code text-accent">{heroCode}</span>
              <Spoiler gated={shield} label={m.upnext_show_title({ code: heroCode })}>
                <span className="t-row-title">{hero.episode.name}</span>
              </Spoiler>
            </p>
            {hero.aired ? (
              <div className="flex max-w-xs items-center gap-3">
                <span className="h-1 flex-1 overflow-hidden rounded-full bg-track">
                  <span
                    className="block h-full origin-left bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
                    style={{ transform: `scaleX(${hero.progress ?? 0})` }}
                  />
                </span>
                <span className="t-meta flex-none text-ink-muted">
                  {m.upnext_progress({ watched: hero.watched ?? 0, aired: hero.aired })}
                </span>
              </div>
            ) : null}
            <p className="t-meta text-ink-muted">
              {[
                hero.left && hero.left > 0 ? m.upnext_more_aired({ count: hero.left }) : "",
                hero.episode.runtime ? minutesLabel(hero.episode.runtime) : "",
                formatDate(hero.episode.airDate),
                showStateLabel(hero.state),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click shortcut on top of the real button, as on the rows */}
              <span
                onContextMenu={(e) => {
                  e.preventDefault();
                  setDating(hero);
                }}
              >
                <Button
                  data-mark=""
                  aria-label={m.upnext_mark_label({ code: heroCode, title: hero.title })}
                  onPress={() => markRow(hero)}
                >
                  <Check size={20} strokeWidth={2.5} aria-hidden="true" />
                  {m.upnext_hero_mark({ code: heroCode })}
                </Button>
              </span>
              <Button variant="secondary" onPress={() => setDating(hero)}>
                {m.upnext_hero_other_day()}
              </Button>
            </div>
          </div>
        </section>
      )}

      {data && !hero && groups.length === 0 && !fromServers && (
        <EmptyState
          data-flip="empty"
          title={m.upnext_empty_title()}
          body={m.upnext_empty_body()}
          action={{ to: "/discover", label: m.upnext_add_series() }}
          secondary={{ to: "/import", label: m.upnext_import_history() }}
        />
      )}

      {groups.map((g) => (
        <section key={g.id} data-flip={g.id} aria-label={g.label} className="flex flex-col gap-2">
          <h2 className="t-section-title">{g.id === "continue" ? m.upnext_also() : g.label}</h2>
          <FlipList className="grid gap-x-10 gap-y-2 lg:grid-cols-2 2xl:grid-cols-3">
            {g.rows.map((row) => {
              const p = marked.get(row.episode.id);
              const code = episodeCode(row.episode.season, row.episode.number);
              return (
                <li
                  key={row.id}
                  data-flip={row.id}
                  className={`${ROW_OFFSCREEN} ${
                    g.id === "continue"
                      ? ""
                      : `transition-[opacity,transform,translate] duration-[var(--duration-fast)] ease-[var(--ease-exit)] ${p === "leaving" ? "-translate-y-2 opacity-0" : ""}`
                  }`}
                >
                  <SwipeToMark
                    label={m.upnext_swipe_label()}
                    disabled={p !== undefined}
                    onMark={() => markRow(row)}
                    className="flex items-center gap-4 rounded-lg py-2 hover:bg-hover lg:px-2"
                  >
                    <Link
                      to="/title/$key"
                      params={{ key: row.titleKey }}
                      tabIndex={-1}
                      aria-hidden="true"
                      className="flex-none"
                    >
                      <RowArt row={row} shield={shield} />
                    </Link>
                    <div
                      key={row.episode.id}
                      className={`flex min-w-0 flex-1 flex-col gap-1 ${g.id === "continue" ? `${swapIn(row)} ${leaveUp(p)}` : ""}`}
                    >
                      {/* The series leads: it is what people scan for; the episode follows. */}
                      <Link
                        to="/title/$key"
                        params={{ key: row.titleKey }}
                        className="t-row-title line-clamp-1 outline-hidden focus-visible:underline"
                      >
                        {row.title}
                      </Link>
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="t-episode-code flex-none">{code}</span>
                        <Spoiler gated={shield} label={m.upnext_show_title({ code })}>
                          <span className="t-secondary line-clamp-1 text-ink-muted">
                            {row.episode.name}
                          </span>
                        </Spoiler>
                      </span>
                      <span className="t-meta text-ink-muted">
                        {[
                          row.badge ?? "",
                          row.left && row.left > 0 ? m.upnext_more_aired({ count: row.left }) : "",
                          row.episode.runtime ? minutesLabel(row.episode.runtime) : "",
                          formatDate(row.episode.airDate),
                          showStateLabel(row.state),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    {row.onDismiss && (
                      <AriaButton
                        onPress={row.onDismiss}
                        aria-label={m.upnext_dismiss_label({ code, title: row.title })}
                        className="flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <X size={20} aria-hidden="true" />
                      </AriaButton>
                    )}
                    {/* A press and hold, or a right-click, opens the date sheet; a tap marks now. Keyboard users
                    reach the same options from the title page. */}
                    {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer shortcut on top of the real button */}
                    <span
                      className="flex-none"
                      onPointerDown={() => startPress(row)}
                      onPointerUp={cancelPress}
                      onPointerLeave={cancelPress}
                      onPointerCancel={cancelPress}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        cancelPress();
                        setDating(row);
                      }}
                    >
                      <MarkButton
                        done={p !== undefined}
                        label={m.upnext_mark_label({ code, title: row.title })}
                        onPress={() => {
                          if (longPressed.current) {
                            longPressed.current = false;
                            return;
                          }
                          markRow(row);
                        }}
                      />
                    </span>
                  </SwipeToMark>
                </li>
              );
            })}
          </FlipList>
        </section>
      ))}

      {data && <NowWatching />}
      {data && <FilmsToWatch />}

      {data && <ComingUp timeZone={prefs.data?.timezone ?? null} />}

      {moment && <FinishedMoment key={moment.id} moment={moment} onDone={() => setMoment(null)} />}

      {dating && (
        <MarkSheet
          isOpen
          onOpenChange={(o) => !o && setDating(null)}
          subject={episodeCode(dating.episode.season, dating.episode.number)}
          airDate={dating.episode.airDate ?? null}
          timeZone={prefs.data?.timezone ?? null}
          canMarkEarlier={false}
          viewings={0}
          onConfirm={(v) => {
            const row = dating;
            setDating(null);
            markRow(row, v.date, v.with);
          }}
        />
      )}
    </div>
  );
}
