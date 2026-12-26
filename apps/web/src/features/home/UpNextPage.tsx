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
import { useMedia } from "../../ui/useMedia.ts";
import { type Dating, MarkSheet } from "../title/MarkSheet.tsx";
import { FinishedMoment, type Moment } from "../tracking/FinishedMoment.tsx";
import { useCalendar, useLibrary, usePreferences, useUpNext } from "../tracking/queries.ts";
import { useMark } from "../tracking/useMark.tsx";
import { byDay, nextPerSeries } from "./comingUp.ts";
import { HeroMore, useHeroServer } from "./HeroSecond.tsx";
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
function RowArt({ row, shield, small }: { row: Row; shield: boolean; small: boolean }) {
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
    <span
      className={`relative block aspect-video w-20 flex-none overflow-hidden rounded-md bg-raised-2 ${small ? "sm:w-24" : "sm:w-32"}`}
    >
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
 * Coming up (TV Time): the next new episode of each series I follow in the coming two weeks.
 * Today's are in Up Next already.
 */
function useComingUp(timeZone: string | null, enabled: boolean) {
  const today = todayIn(timeZone);
  const until = new Date(Date.parse(`${today}T12:00:00Z`) + 14 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const { data } = useCalendar(today, until, "watching", enabled);
  return { today, next: nextPerSeries(data?.entries ?? [], today) };
}

type ComingUp = ReturnType<typeof useComingUp>;

const comingCode = (e: ComingUp["next"][number]) =>
  `${episodeCode(e.season ?? 0, e.number ?? 0)}${e.premiere ? ` · ${m.calendar_season_premiere()}` : ""}`;

const away = (day: string, today: string) => relativeDay(day, new Date(`${today}T12:00:00`));

/** Below the rows: posters in a row, each with how far away it is. */
function ComingUpRail({ today, next }: ComingUp) {
  if (next.length === 0) return null;
  return (
    <section aria-label={m.upnext_coming_up()} className="flex flex-col gap-3">
      <h2 className="t-section-title">{m.upnext_coming_up()}</h2>
      <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
        {next.map((e) => (
          <li key={e.titleKey} className="w-28 flex-none">
            <Link
              to="/title/$key"
              params={{ key: e.titleKey }}
              className="flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="relative block">
                <Poster path={e.posterPath} title={e.title} size="grid" />
                <span className="absolute inset-x-1 bottom-1 rounded-full bg-ground/80 px-2 py-0.5 text-center t-micro text-ink backdrop-blur-sm">
                  {away(e.airDate, today)}
                </span>
              </span>
              <span className="flex flex-col">
                <span className="t-row-title line-clamp-1">{e.title}</span>
                <span className="t-meta text-ink-muted">{comingCode(e)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Beside the rows on a desktop: the same episodes, listed by day. */
function ComingUpColumn({ today, next }: ComingUp) {
  return (
    <section
      aria-label={m.upnext_coming_up()}
      className="flex flex-col gap-3 self-start rounded-2xl bg-surface-card p-5"
    >
      <h2 className="t-section-title">{m.upnext_coming_up()}</h2>
      {byDay(next).map(({ day, entries }) => (
        <div key={day} className="flex flex-col border-t border-hairline pt-3">
          <h3 className="t-meta text-ink-muted first-letter:uppercase">{away(day, today)}</h3>
          <ul className="flex flex-col">
            {entries.map((e) => (
              <li key={e.titleKey}>
                <Link
                  to="/title/$key"
                  params={{ key: e.titleKey }}
                  className="-mx-2 flex min-h-[var(--size-tap)] flex-col justify-center rounded-lg px-2 py-1 outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className="t-row-title line-clamp-2 break-words">{e.title}</span>
                  <span className="t-meta text-ink-muted">{comingCode(e)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <Link
        to="/calendar"
        className="-mx-2 inline-flex min-h-[var(--size-tap)] items-center self-start rounded-full px-2 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        {m.upnext_open_calendar()}
      </Link>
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

/** The mark choreography: fill and check at once, a moment of rest, the text leaves, then the row. */
type Phase = "filled" | "leaving";
/**
 * A marked episode stays in its place this long before the next one takes over, so a second tap
 * lands on what was marked (and takes it back) instead of marking the next.
 */
const HOLD_MS = 1500;
/** The second tap of a double tap is not a change of mind. */
const DOUBLE_TAP_MS = 500;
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
 * until tapped when the shield is on. A marked row stays put with its filled button for a moment,
 * then leaves; pressing it again takes the mark back.
 */
export function UpNextPage() {
  const { data: live, isPending, isError, refetch } = useUpNext();
  // While a marked episode rests, the screen is drawn from the list as it was: nothing moves
  // under the finger when the server answers.
  const [still, setStill] = useState<UpNext | null>(null);
  const data = still ?? live;
  const prefs = usePreferences();
  const shield = prefs.data?.spoilerShield ?? true;
  // A new account with nothing in it starts with the welcome step (pick what you watch).
  const library = useLibrary("all");
  const navigate = useNavigate();
  const fresh = prefs.data?.onboarded === false && library.data?.items.length === 0;
  useEffect(() => {
    if (fresh) void navigate({ to: "/welcome", replace: true });
  }, [fresh, navigate]);
  const { mark, takeBack } = useMark();
  // Episode IDs marked on this screen. The list follows the server when it answers.
  const [marked, setMarked] = useState<Map<number, Phase | "gone">>(new Map());
  const [dismissed, setDismissed] = useState<Set<number>>(new Set());
  const toast = useToast();
  const [moment, setMoment] = useState<Moment | null>(null);
  const coming = useComingUp(prefs.data?.timezone ?? null, data !== undefined);
  const shownEpisode = useRef(new Map<string, number>());
  // Rows whose words came in as a swap: the class stays so the entrance is never cut short by a
  // later render (the animation runs once, when the keyed words mount).
  const swapKeys = useRef(new Set<string>());
  // The row whose mark button had focus when it was marked: focus follows to the next episode's.
  const refocus = useRef<string | null>(null);
  const page = useRef<HTMLDivElement>(null);
  // From 1024 px Coming up stands beside the rest, unless nothing is coming.
  const desktop = useMedia("(min-width: 1024px)");
  // The list change motion measures the direct parent of the sections: the column on a desktop.
  const column = useRef<HTMLDivElement>(null);
  useFlip(desktop ? column : page);
  const phase = (id: number, p: Phase | "gone" | null) =>
    setMarked((cur) => {
      const n = new Map(cur);
      if (p === null) n.delete(id);
      else n.set(id, p);
      return n;
    });

  // The episodes at rest, and every mark made here with its viewings, to take it back by itself.
  const resting = useRef(new Set<number>());
  const made = useRef(new Map<number, { titleKey: string; ids: string[]; at: number }>());
  const restTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** All that rests leaves together; each new mark starts the time again. */
  const rest = () => {
    clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => {
      const ids = [...resting.current];
      resting.current.clear();
      const all = (from: Phase | "gone", to: Phase | "gone", which = ids) =>
        setMarked((cur) => {
          const n = new Map(cur);
          for (const id of which) if (n.get(id) === from) n.set(id, to);
          return n;
        });
      all("filled", "leaving");
      setTimeout(() => {
        all("leaving", "gone");
        if (resting.current.size === 0) setStill(null);
      }, GONE_AFTER_MS);
      setTimeout(() => {
        const shown = [...shownEpisode.current.values()];
        all(
          "gone",
          "filled",
          ids.filter((id) => shown.includes(id)),
        );
      }, GONE_AFTER_MS + BACK_AFTER_MS);
    }, HOLD_MS);
  };
  /** A mark taken back: the row is open again, and what waits moves on a moment later. */
  const reopen = (id: number) => {
    resting.current.delete(id);
    made.current.delete(id);
    phase(id, null);
    setMoment((cur) => (cur?.id === id ? null : cur));
    rest();
  };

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
    if (marked.has(row.episode.id)) return;
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      setDating(row);
    }, LONG_PRESS_MS);
  };

  const markRow = (row: Row, when?: Dating, withIds: string[] = []) => {
    const id = row.episode.id;
    if (marked.has(id)) {
      const mine = made.current.get(id);
      if (!mine || Date.now() - mine.at < DOUBLE_TAP_MS) return;
      takeBack(mine.titleKey, mine.ids);
      return reopen(id);
    }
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
    resting.current.add(id);
    setStill((cur) => cur ?? live ?? null);
    rest();
    const ids = mark({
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
      onUndo: () => reopen(id),
    });
    made.current.set(id, { titleKey: row.titleKey, ids, at: Date.now() });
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
  const seen = (it: UpNext["items"][number]) => it.watchedCount + (marked.has(it.next.id) ? 1 : 0);
  const continueRows: Row[] = (data?.items ?? []).map((it) => ({
    id: `continue:${it.key}`,
    titleKey: it.key,
    title: it.title,
    posterPath: it.posterPath,
    backdropPath: it.backdropPath,
    state: it.state,
    episode: it.next,
    // One further as soon as it is marked.
    progress: it.airedCount ? seen(it) / it.airedCount : 0,
    watched: seen(it),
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
  const heroDone = hero !== undefined && marked.has(hero.episode.id);
  const pickHeroDate = () => hero && !heroDone && setDating(hero);
  const heroServer = useHeroServer(hero ?? null, pickHeroDate);
  const heroCode = hero ? episodeCode(hero.episode.season, hero.episode.number) : "";
  // Something playing or stopped halfway on a media server is something to watch next: then the
  // empty state would only push those rows down.
  const fromServers = (useNowWatching().data?.items.length ?? 0) > 0;
  const heroImage = hero
    ? (imageUrl(hero.backdropPath, "w1280") ?? imageUrl(hero.episode.stillPath, "w780"))
    : null;

  const beside = desktop && data !== undefined && coming.next.length > 0;
  // Beside the column the rows go by the room there is, not by the window.
  const columns = beside ? "@2xl:grid-cols-2 @7xl:grid-cols-3" : "lg:grid-cols-2 2xl:grid-cols-3";

  const main = (
    <>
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
            className={`flex min-h-[300px] flex-col justify-end gap-3 p-6 xl:min-h-[380px] xl:p-10 ${beside ? "@2xl:max-w-[60%]" : "lg:max-w-[60%]"} ${swapIn(hero)} ${leaveUp(marked.get(hero.episode.id))}`}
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
              {heroServer.line ??
                [
                  hero.left && hero.left > 0 ? m.upnext_more_aired({ count: hero.left }) : "",
                  hero.episode.runtime ? minutesLabel(hero.episode.runtime) : "",
                  formatDate(hero.episode.airDate),
                  showStateLabel(hero.state),
                ]
                  .filter(Boolean)
                  .join(" · ")}
            </p>
            {/* Beside each other, also where the words above keep to part of the card. */}
            <div className="mt-2 flex flex-wrap items-center gap-2 md:w-max md:gap-3">
              {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click shortcut on top of the real button, as on the rows */}
              <span
                onContextMenu={(e) => {
                  e.preventDefault();
                  pickHeroDate();
                }}
              >
                <Button
                  data-mark=""
                  variant={heroDone ? "secondary" : "primary"}
                  className="max-md:!px-4"
                  // The spoken name starts with what is written on the button.
                  aria-label={
                    heroDone
                      ? m.upnext_hero_done_label({ code: heroCode, title: hero.title })
                      : m.upnext_hero_label({ code: heroCode, title: hero.title })
                  }
                  onPress={() => markRow(hero)}
                >
                  <Check
                    key={heroDone ? "done" : "todo"}
                    size={20}
                    strokeWidth={2.5}
                    aria-hidden="true"
                    className={heroDone ? "check-in text-accent" : ""}
                  />
                  {heroDone
                    ? m.upnext_hero_done({ code: heroCode })
                    : m.upnext_hero_mark({ code: heroCode })}
                </Button>
              </span>
              {heroServer.second && (
                <span className="fade-in inline-flex">{heroServer.second}</span>
              )}
            </div>
          </div>
          {heroServer.date === "menu" && <HeroMore title={hero.title} onPickDate={pickHeroDate} />}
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
        <section
          key={g.id}
          data-flip={g.id}
          // Named as its heading reads: the card above is already "Continue watching".
          aria-label={g.id === "continue" ? m.upnext_also() : g.label}
          className="flex flex-col gap-2"
        >
          <h2 className="t-section-title">{g.id === "continue" ? m.upnext_also() : g.label}</h2>
          <FlipList className={`grid gap-x-10 gap-y-2 ${columns}`}>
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
                      <RowArt row={row} shield={shield} small={beside} />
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
                          // A desktop row has no room to say that a series goes on.
                          desktop && row.state === "returning" ? "" : showStateLabel(row.state),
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
                        if (p === undefined) setDating(row);
                      }}
                    >
                      <MarkButton
                        done={p !== undefined}
                        label={
                          p === undefined
                            ? m.upnext_mark_label({ code, title: row.title })
                            : m.upnext_done_label({ code, title: row.title })
                        }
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

      {data && !desktop && <ComingUpRail {...coming} />}
    </>
  );

  return (
    <div ref={page} className="rise relative flex flex-col gap-8">
      <h1 className="t-large-title">{m.upnext_title()}</h1>

      {desktop ? (
        <div
          className={`grid gap-6 xl:gap-8 ${beside ? "grid-cols-[minmax(0,1fr)_--spacing(72)] xl:grid-cols-[minmax(0,1fr)_--spacing(80)]" : "grid-cols-[minmax(0,1fr)]"}`}
        >
          <div
            ref={column}
            className={`relative flex min-w-0 flex-col gap-8 ${beside ? "@container" : ""}`}
          >
            {main}
          </div>
          {beside && <ComingUpColumn {...coming} />}
        </div>
      ) : (
        main
      )}

      {moment && <FinishedMoment key={moment.id} moment={moment} onDone={() => setMoment(null)} />}

      {dating && (
        <MarkSheet
          isOpen
          onOpenChange={(o) => !o && setDating(null)}
          titleKey={dating.titleKey}
          subject={episodeCode(dating.episode.season, dating.episode.number)}
          airDate={dating.episode.airDate ?? null}
          timeZone={prefs.data?.timezone ?? null}
          earlier={0}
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
