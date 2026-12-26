// The title page: header, marking, seasons and episodes, cast and extras.
import {
  type CatalogEpisode,
  catchUp,
  expandMark,
  type Mark,
  progress as seriesProgress,
} from "@dimfall/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bookmark, BookmarkCheck, CalendarClock, Check, ChevronDown } from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import {
  dayToIso,
  episodeCode,
  minutesLabel,
  relativeDay,
  showStateLabel,
  todayIn,
} from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { Collapsible } from "../../ui/Collapsible.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Stars } from "../../ui/Stars.tsx";
import {
  handedBackdrop,
  handedPoster,
  SHARED_BACKDROP,
  SHARED_POSTER,
} from "../../ui/sharedPoster.ts";
import { useToast } from "../../ui/Toast.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import { Comments } from "../comments/Comments.tsx";
import { FriendReviews, WatchedTogether } from "../friends/FriendReviews.tsx";
import { AddToList } from "../lists/AddToList.tsx";
import { OpinionSheet } from "../opinions/OpinionSheet.tsx";
import { FinishedMoment, type Moment } from "../tracking/FinishedMoment.tsx";
import { keys } from "../tracking/keys.ts";
import {
  filmStatusLabels,
  type Status,
  seriesStatusLabels,
  usePreferences,
  useTitle,
  useTitleState,
} from "../tracking/queries.ts";
import { EMOJI, reactionName } from "../tracking/ReactionPrompt.tsx";
import type { TitleView } from "../tracking/types.ts";
import { type MarkRequest, useMark } from "../tracking/useMark.tsx";
import { useOpinion } from "../tracking/useOpinion.ts";
import { useStatusChange } from "../tracking/useStatus.ts";
import { EpisodeSheet } from "./EpisodeSheet.tsx";
import { openingSeason } from "./layout.ts";
import { type Dating, type EarlierDating, MarkSheet, type Period } from "./MarkSheet.tsx";
import { type Episode, SeasonBlock, SeasonRail } from "./Seasons.tsx";
import { ServerStatus } from "./ServerStatus.tsx";
import { Facts, Franchise, MoreLikeThis, Scores, Videos } from "./TitleExtras.tsx";
import { About, Cast, WhereToWatch } from "./TitleSections.tsx";
import { WatchedSheet } from "./WatchedSheet.tsx";
import { Overview, SeasonTabs, WideFrame } from "./WideTitle.tsx";

/** From a tablet up the page has two columns. */
const WIDE = "(min-width: 768px)";

/** The title page's poster, which the tapped card's poster grows into. */
function HeroPoster({
  path,
  title,
  fill = false,
}: {
  path: string | null | undefined;
  title: string;
  /** Fills its column instead of the phone's size. */
  fill?: boolean;
}) {
  return (
    <div
      data-shared-poster
      style={{ viewTransitionName: SHARED_POSTER }}
      className={fill ? "w-full" : "w-[var(--size-poster-rail)] flex-none lg:w-52"}
    >
      <Poster path={path} title={title} size="grid" eager className="shadow-poster" />
    </div>
  );
}

/** Shaped like the header that follows, with the poster the card handed over already in place. */
function Loading({ titleKey }: { titleKey: string }) {
  const poster = handedPoster(titleKey);
  const wide = imageUrl(handedBackdrop(titleKey), "w780");
  const columns = useMedia(WIDE);
  if (columns) {
    return (
      <div aria-label={m.title_loading()} role="status">
        <WideFrame
          backdrop={wide}
          column={
            <>
              <div className="mx-auto w-[min(100%,30dvh)]">
                {poster !== undefined ? (
                  <HeroPoster path={poster} title="" fill />
                ) : (
                  <Skeleton className="w-full" style={{ aspectRatio: "2 / 3" }} />
                )}
              </div>
              <Skeleton className="h-[var(--size-tap)] w-full rounded-full" />
            </>
          }
          words={
            <>
              <Skeleton className="h-12 w-2/3" />
              <Skeleton className="h-5 w-1/3" />
            </>
          }
        >
          <Skeleton className="h-24 w-full" />
        </WideFrame>
      </div>
    );
  }
  return (
    <div aria-label={m.title_loading()} role="status" className="flex flex-col gap-6">
      <div className="relative -mx-5 -mt-6 lg:mx-0 lg:mt-0">
        {wide ? (
          <div
            data-shared-backdrop
            style={{ viewTransitionName: SHARED_BACKDROP }}
            className="title-backdrop-in relative h-48 overflow-hidden lg:h-72 lg:rounded-xl"
          >
            <FadeImg src={wide} alt="" fetchPriority="high" className="size-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[var(--c-ground)] to-transparent" />
          </div>
        ) : (
          <Skeleton className="h-48 w-full lg:h-72 lg:rounded-xl" />
        )}
        <div className="relative z-10 -mt-20 flex items-end gap-4 px-5 lg:-mt-28 lg:px-6">
          {poster !== undefined ? (
            <HeroPoster path={poster} title="" />
          ) : (
            <Skeleton
              className="w-[var(--size-poster-rail)] flex-none lg:w-52"
              style={{ aspectRatio: "2 / 3" }}
            />
          )}
          <div className="flex flex-1 flex-col gap-2 pb-1">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
          </div>
        </div>
      </div>
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

/** Today's date in the user's time zone, kept fresh so a page left open past midnight is right. */
function useToday(timeZone: string | null) {
  const [today, setToday] = useState(() => todayIn(timeZone));
  useEffect(() => {
    setToday(todayIn(timeZone));
    const t = setInterval(() => setToday(todayIn(timeZone)), 60_000);
    return () => clearInterval(t);
  }, [timeZone]);
  return today;
}

/** Title page for a series or a film: header, my progress, seasons, cast. */
export function TitlePage({ titleKey }: { titleKey: string }) {
  const title = useTitle(titleKey);
  const state = useTitleState(titleKey);
  const prefs = usePreferences();

  if (title.isPending) return <Loading titleKey={titleKey} />;
  if (title.isError || !title.data) {
    return (
      <div role="alert" className="flex max-w-[480px] flex-col gap-3">
        <h1 className="t-section-title">{m.title_error_title()}</h1>
        <p className="t-body text-ink-muted">{m.title_error_body()}</p>
        <div>
          <Button variant="secondary" onPress={() => void title.refetch()}>
            {m.try_again()}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Loaded
      view={title.data}
      state={state.data}
      // Marking waits for the watch state: without it every episode would look unwatched and a
      // tap would add a second viewing.
      stateReady={state.data !== undefined}
      stateFailed={state.isError && state.data === undefined}
      country={prefs.data?.country ?? null}
      timeZone={prefs.data?.timezone ?? null}
      shield={prefs.data?.spoilerShield ?? true}
    />
  );
}

function Loaded({
  view,
  state,
  stateReady,
  stateFailed,
  country,
  timeZone,
  shield,
}: {
  view: TitleView;
  state: ReturnType<typeof useTitleState>["data"];
  stateReady: boolean;
  stateFailed: boolean;
  country: string | null;
  timeZone: string | null;
  shield: boolean;
}) {
  const isSeries = view.kind === "tv";
  const { mark } = useMark();
  const toast = useToast();
  const status = useStatusChange();
  const remove = useMutation<unknown, Error, { ids: string[]; titleKeys: string[] }>({
    mutationKey: mutationKeys.deleteEvents,
  });
  const restore = useMutation<unknown, Error, { ids: string[]; titleKeys: string[] }>({
    mutationKey: mutationKeys.restoreEvents,
  });
  const [listsOpen, setListsOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  // The opinion sheet: for the title itself, a season or an episode.
  const [opinion, setOpinion] = useState<{ target: string; subject: string } | null>(null);
  const { set: setOpinionFields } = useOpinion();
  const mine = (target: string) => state?.opinions?.[target];
  const seriesId = view.key.split(":")[1] ?? "";
  const [sheet, setSheet] = useState<{ episode: Episode | null; season: number | null } | null>(
    null,
  );
  // The watched episode whose check was pressed.
  const [seen, setSeen] = useState<{ episode: Episode; season: number } | null>(null);
  const client = useQueryClient();
  const today = useToday(timeZone);

  const episodes: CatalogEpisode[] = useMemo(
    () =>
      view.seasons.flatMap((s) =>
        s.episodes.map((e) => ({
          id: e.id,
          season: s.number,
          number: e.number,
          airDate: e.airDate,
        })),
      ),
    [view],
  );
  const byId = useMemo(
    () =>
      new Map(
        view.seasons.flatMap((s) =>
          s.episodes.map((e) => [e.id, { ...e, season: s.number }] as const),
        ),
      ),
    [view],
  );
  const watched = useMemo(
    () =>
      new Set(
        Object.entries(state?.items ?? {})
          .filter(([k, v]) => k.startsWith("episode:") && v.count > 0)
          .map(([k]) => Number(k.slice(8))),
      ),
    [state],
  );
  const includeSpecials = state?.includeSpecials ?? false;
  const viewingsOf = (e: Episode | null) =>
    e ? (state?.items[`episode:${e.id}`]?.count ?? 0) : (state?.items[view.key]?.count ?? 0);

  const viewingDates = (e: Episode) =>
    state?.items[`episode:${e.id}`]?.viewings ??
    Array.from({ length: viewingsOf(e) }, () => ({ watchedAt: null, precision: "unknown" }));

  // "Now" is read when a button is pressed, not when the page last drew.
  const nowDating = (): Dating => ({ at: new Date().toISOString(), precision: "exact" });
  // The episode whose detail sheet is open.
  const [details, setDetails] = useState<{ episode: Episode; season: number } | null>(null);
  // A season or the series finished by a mark here gets the same card as on Up Next.
  const [moment, setMoment] = useState<Moment | null>(null);
  const request = (
    items: MarkRequest["items"],
    message: string,
    withIds: string[] = [],
    onUndo?: () => void,
  ) =>
    mark({
      titleKey: view.key,
      items,
      message,
      ...(withIds.length ? { with: withIds } : {}),
      ...(onUndo ? { onUndo } : {}),
    });

  /** The last season these marks complete (every episode aired and now watched), if any. */
  const finishedBy = (ids: number[]) => {
    const now = todayIn(timeZone);
    const after = new Set([...watched, ...ids]);
    const complete = (s: TitleView["seasons"][number], seen: Set<number>) =>
      s.episodes.length > 0 &&
      s.episodes.every((e) => e.airDate && e.airDate <= now && seen.has(e.id));
    const real = view.seasons.filter((s) => s.number > 0);
    const done = real.filter((s) => complete(s, after) && !complete(s, watched));
    const last = done.at(-1);
    if (!last) return null;
    const whole =
      (view.state === "ended" || view.state === "cancelled") &&
      real.every((s) => complete(s, after));
    return { season: last.number, whole };
  };

  const markEpisodes = (ids: number[], dating: Dating, message: string, withIds?: string[]) => {
    const fin = finishedBy(ids);
    request(
      ids.map((id) => ({ episodeId: id, watchedAt: dating.at, precision: dating.precision })),
      message,
      withIds,
      fin ? () => setMoment(null) : undefined,
    );
    if (fin) {
      setMoment({
        id: Date.now(),
        message: fin.whole
          ? m.finished_series({ title: view.title })
          : m.finished_season({ season: fin.season }),
        titleKey: view.key,
        title: view.title,
        posterPath: view.posterPath,
        number: fin.season,
        whole: fin.whole,
        rate: true,
      });
    }
  };

  const markSeason = (season: number) => {
    const ids = expandMark(
      { kind: "season", season } satisfies Mark,
      episodes,
      watched,
      todayIn(timeZone),
      { includeSpecials },
    );
    if (!ids.length) return toast.show({ message: m.title_season_all_watched() });
    markEpisodes(
      ids,
      nowDating(),
      m.title_marked_season({ episodes: m.count_episodes({ count: ids.length }), season }),
    );
  };

  const markFilm = (d: Dating, message: string, withIds?: string[]) =>
    request([{ episodeId: null, watchedAt: d.at, precision: d.precision }], message, withIds);

  /** Aired before this episode and not watched yet. */
  const earlierThan = (ep: Episode) => {
    const ids = expandMark(
      { kind: "upTo", episodeId: ep.id },
      episodes,
      watched,
      todayIn(timeZone),
      { includeSpecials },
    );
    return episodes.filter((e) => e.id !== ep.id && ids.includes(e.id));
  };

  /** This episode now (unless it was watched already) and the earlier ones by their air dates. */
  const markUpTo = (ep: Episode) => {
    setSheet(null);
    const items: MarkRequest["items"] = catchUp(earlierThan(ep), { mode: "airDates" }).map((c) => ({
      episodeId: c.episodeId,
      watchedAt: c.watchedAt === null ? null : new Date(c.watchedAt).toISOString(),
      precision: c.precision,
    }));
    if (!watched.has(ep.id)) {
      const now = nowDating();
      items.push({ episodeId: ep.id, watchedAt: now.at, precision: now.precision });
    }
    request(
      items,
      m.title_marked_up_to({
        episodes: m.count_episodes({ count: items.length }),
        code: episodeCode(byId.get(ep.id)?.season ?? 0, ep.number),
      }),
    );
  };

  const confirm = (v: {
    date: Dating;
    earlier: boolean;
    earlierDating: EarlierDating;
    period: Period;
    with: string[];
  }) => {
    const s = sheet;
    setSheet(null);
    if (!s) return;
    if (!isSeries) return markFilm(v.date, m.title_marked_film({ title: view.title }), v.with);
    const ep = s.episode;
    if (!ep) return;
    const code = episodeCode(byId.get(ep.id)?.season ?? 0, ep.number);
    if (v.earlier) {
      const before = earlierThan(ep);
      const dated =
        v.earlierDating === "air"
          ? catchUp(before, { mode: "airDates" })
          : v.earlierDating === "spread"
            ? catchUp(before, {
                mode: "spread",
                from: Date.parse(dayToIso(v.period.from)),
                to: Date.parse(dayToIso(v.period.to)),
              })
            : catchUp(before, { mode: "unknown" }).map((c) =>
                v.earlierDating === "now"
                  ? { ...c, watchedAt: Date.now(), precision: "exact" as const }
                  : c,
              );
      request(
        [
          ...dated.map((c) => ({
            episodeId: c.episodeId,
            watchedAt: c.watchedAt === null ? null : new Date(c.watchedAt).toISOString(),
            precision: c.precision,
          })),
          { episodeId: ep.id, watchedAt: v.date.at, precision: v.date.precision },
        ],
        m.title_marked_up_to({ episodes: m.count_episodes({ count: dated.length + 1 }), code }),
        v.with,
      );
      return;
    }
    markEpisodes([ep.id], v.date, m.title_marked_episode({ code }), v.with);
  };

  const removeViewings = (ep: Episode | null) => {
    const ids = state?.items[ep ? `episode:${ep.id}` : view.key]?.eventIds ?? [];
    setSheet(null);
    setSeen(null);
    if (ids.length) {
      remove.mutate({ ids, titleKeys: [view.key] });
      toast.show({
        message: m.title_removed_history(),
        actionLabel: m.undo(),
        onAction: () => restore.mutate({ ids, titleKeys: [view.key] }),
      });
    }
  };

  const changeDate = async (ep: Episode, watchedAt: string) => {
    const ids = state?.items[`episode:${ep.id}`]?.eventIds ?? [];
    setSeen(null);
    try {
      unwrap(await api.PATCH("/events", { body: { ids, watchedAt, precision: "day" } }));
      toast.show({ message: m.diary_changed({ viewings: m.count_viewings({ count: 1 }) }) });
    } catch {
      toast.show({ message: m.watched_sheet_change_failed() });
    }
    for (const k of [keys.titleState(view.key), keys.diary, keys.library, keys.upNext]) {
      void client.invalidateQueries({ queryKey: k });
    }
  };

  const prog = useMemo(
    () => seriesProgress(episodes, watched, { today, includeSpecials }),
    [episodes, watched, today, includeSpecials],
  );
  const next = prog.next ? byId.get(prog.next.id) : undefined;
  const filmWatched = !isSeries && viewingsOf(null) > 0;
  // Against what has aired, plus a premiere seen early: never "4 of 3".
  const progress = prog.reached ? prog.watched / prog.reached : 0;
  const statusLabels = isSeries ? seriesStatusLabels() : filmStatusLabels();
  const network = view.extras?.networks?.find((n) => n.logoPath);
  // The next episode still to air, for the countdown under the progress.
  const upcoming = isSeries
    ? view.seasons
        .filter((s) => s.number > 0)
        .flatMap((s) => s.episodes.map((e) => ({ ...e, season: s.number })))
        .filter((e) => e.airDate && e.airDate >= today && !watched.has(e.id))
        .sort((a, b) => (a.airDate ?? "").localeCompare(b.airDate ?? ""))[0]
    : undefined;
  // A season picked on the poster rail: its block opens and comes into view.
  const [picked, setPicked] = useState<{ season: number; at: number } | null>(null);
  const columns = useMedia(WIDE);
  const [moreOpen, setMoreOpen] = useState(false);
  const backdrop = imageUrl(view.backdropPath, "w780");
  const manual = (state?.manualStatus ?? null) as Status | null;
  const current = (state?.status ?? null) as Status | null;
  // What follows from my viewings (watching, up to date, completed, watched) is never chosen by
  // hand; I only choose to want something, or to pause or stop a series, and to undo that.
  const choices: { label: string; value: Status | null }[] =
    current === null
      ? []
      : current === "want"
        ? [{ label: m.title_status_unwant(), value: null }]
        : current === "paused" || current === "stopped"
          ? [{ label: m.title_status_resume(), value: null }]
          : isSeries && current !== "completed"
            ? [
                { label: m.title_status_pause(), value: "paused" },
                { label: m.title_status_stop(), value: "stopped" },
              ]
            : [];

  const chooseStatus = (value: Status | null) => {
    setStatusOpen(false);
    status.set(
      { key: view.key, status: value },
      manual,
      value
        ? m.title_status_set({ status: statusLabels[value]?.toLowerCase() ?? value })
        : m.title_status_removed(),
    );
  };

  const markButton = (
    <>
      {isSeries ? (
        next ? (
          <Button
            onPress={() =>
              markEpisodes(
                [next.id],
                nowDating(),
                m.title_marked_episode({ code: episodeCode(next.season, next.number) }),
              )
            }
          >
            {m.title_mark_next({ code: episodeCode(next.season, next.number) })}
          </Button>
        ) : null
      ) : (
        <Button
          onPress={() =>
            filmWatched
              ? setSheet({ episode: null, season: null })
              : markFilm(nowDating(), m.title_marked_film({ title: view.title }))
          }
        >
          {filmWatched ? m.sheet_watch_again() : m.sheet_mark_watched()}
        </Button>
      )}
    </>
  );
  const statusControl = (
    <>
      {current === null ? (
        <Button variant="secondary" onPress={() => chooseStatus("want")}>
          <Bookmark size={18} aria-hidden="true" />
          {m.status_want()}
        </Button>
      ) : choices.length > 0 ? (
        <Button
          variant="secondary"
          aria-label={m.title_status_menu({ status: statusLabels[current] ?? current })}
          onPress={() => setStatusOpen(true)}
        >
          {current === "want" ? <BookmarkCheck size={18} aria-hidden="true" /> : null}
          {statusLabels[current] ?? current}
          <ChevronDown size={16} aria-hidden="true" />
        </Button>
      ) : (
        <span className="inline-flex min-h-[var(--size-tap)] items-center justify-center gap-2 rounded-full bg-accent-soft px-5 t-label text-accent">
          <Check size={18} aria-hidden="true" />
          {statusLabels[current] ?? current}
        </span>
      )}
    </>
  );
  const progressBlock = (row: boolean) => (
    <>
      {isSeries && prog.aired > 0 && (
        <div className={row ? "flex items-center gap-3" : "flex flex-col gap-2"}>
          <p className="t-secondary text-ink-muted">
            {m.title_progress_count({ watched: prog.watched, aired: prog.reached })}
          </p>
          <div
            className={`h-1 overflow-hidden rounded-full bg-track ${row ? "flex-1" : ""}`}
            role="img"
            aria-label={m.title_progress_percent({ percent: Math.round(progress * 100) })}
          >
            <div
              className="h-full origin-left bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
              style={{ transform: `scaleX(${progress})`, width: "100%" }}
            />
          </div>
        </div>
      )}
    </>
  );
  const upcomingLine = (
    <>
      {upcoming?.airDate && (
        <p className="t-secondary flex items-center gap-2">
          <CalendarClock size={18} aria-hidden="true" className="flex-none text-accent" />
          {m.title_next_airs({
            code: episodeCode(upcoming.season, upcoming.number),
            when: relativeDay(upcoming.airDate),
          })}
        </p>
      )}
    </>
  );
  const stateNotice = (
    <>
      {!stateReady && !stateFailed && (
        <div role="status" aria-label={m.title_progress_loading()} className="flex flex-col gap-3">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-[var(--size-tap)] w-56 rounded-full" />
        </div>
      )}
      {stateFailed && (
        <p role="alert" className="t-secondary text-ink-muted">
          {m.title_progress_failed()}
        </p>
      )}
    </>
  );
  const opinionLine = (
    <p className="flex w-full min-w-0 items-baseline gap-2 t-secondary text-ink-muted">
      {state?.opinions?.[view.key]?.reaction && (
        <>
          <span aria-hidden="true" className="flex-none text-[1.25em] leading-none">
            {EMOJI[state.opinions[view.key]?.reaction as keyof typeof EMOJI]}
          </span>
          <span className="sr-only">
            {reactionName(state.opinions[view.key]?.reaction as keyof typeof EMOJI)}
          </span>
        </>
      )}
      {state?.opinions?.[view.key]?.review && (
        <span className="line-clamp-2 italic">{state.opinions[view.key]?.review?.text}</span>
      )}
    </p>
  );
  const ratingSection = (
    <>
      {stateReady && (
        <section aria-label={m.opinion_my_rating()} className="flex flex-wrap items-center gap-4">
          <Stars
            label={m.opinion_my_rating()}
            value={mine(view.key)?.rating ?? null}
            onChange={(rating) => setOpinionFields(view.key, view.key, { rating })}
          />
          <Button
            variant="quiet"
            onPress={() => setOpinion({ target: view.key, subject: view.title })}
          >
            {m.opinion_edit()}
          </Button>
          {/* What I said about it, at a glance: my reaction and the start of my review. */}
          {(state?.opinions?.[view.key]?.reaction || state?.opinions?.[view.key]?.review) &&
            opinionLine}
        </section>
      )}
    </>
  );
  const addToList = (
    <AddToList
      titleKey={view.key}
      title={view.title}
      isOpen={listsOpen}
      onOpenChange={setListsOpen}
    />
  );
  const sheets = (
    <>
      <Sheet
        isOpen={statusOpen}
        onOpenChange={setStatusOpen}
        title={current ? (statusLabels[current] ?? current) : m.title_my_status()}
      >
        <p className="t-secondary -mt-2 text-ink-muted">
          {current === "want" ? m.title_status_want_hint() : m.title_status_auto_hint()}
        </p>
        <ul className="flex flex-col">
          {choices.map((c) => (
            <li key={c.label} className="border-b border-hairline last:border-b-0">
              <AriaButton
                onPress={() => chooseStatus(c.value)}
                className="flex min-h-[var(--size-tap)] w-full items-center py-2 text-left t-body outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
              >
                {c.label}
              </AriaButton>
            </li>
          ))}
        </ul>
      </Sheet>

      {opinion && (
        <OpinionSheet
          isOpen
          onOpenChange={(o) => !o && setOpinion(null)}
          titleKey={view.key as `tv:${number}`}
          target={opinion.target}
          subject={opinion.subject}
        />
      )}

      {details && (
        <EpisodeSheet
          isOpen
          onOpenChange={(o) => !o && setDetails(null)}
          episode={details.episode}
          titleKey={view.key}
          code={episodeCode(details.season, details.episode.number)}
          series={view.title}
          gated={shield && !watched.has(details.episode.id)}
          aired={Boolean(details.episode.airDate && details.episode.airDate <= today)}
          viewings={viewingDates(details.episode)}
          rating={mine(`episode:${details.episode.id}`)?.rating ?? null}
          onRate={(rating) =>
            setOpinionFields(`episode:${details.episode.id}`, view.key, { rating })
          }
          cast={view.cast}
          character={mine(`episode:${details.episode.id}`)?.character ?? null}
          onVote={(character) =>
            setOpinionFields(`episode:${details.episode.id}`, view.key, { character })
          }
          onOpinion={() => {
            const d = details;
            setDetails(null);
            setOpinion({
              target: `episode:${d.episode.id}`,
              subject: episodeCode(d.season, d.episode.number),
            });
          }}
          onMark={() => {
            const d = details;
            markEpisodes(
              [d.episode.id],
              nowDating(),
              m.title_marked_episode({ code: episodeCode(d.season, d.episode.number) }),
            );
          }}
          onOptions={() => {
            const d = details;
            setDetails(null);
            setSheet({ episode: d.episode, season: d.season });
          }}
        />
      )}

      {moment && <FinishedMoment key={moment.id} moment={moment} onDone={() => setMoment(null)} />}

      {sheet && (
        <MarkSheet
          isOpen
          titleKey={view.key}
          onOpenChange={(o) => !o && setSheet(null)}
          subject={
            sheet.episode ? episodeCode(sheet.season ?? 0, sheet.episode.number) : view.title
          }
          airDate={sheet.episode?.airDate ?? (isSeries ? null : view.firstDate)}
          timeZone={timeZone}
          earlier={sheet.episode ? earlierThan(sheet.episode).length : 0}
          onUpTo={() => sheet.episode && markUpTo(sheet.episode)}
          viewings={viewingsOf(sheet.episode)}
          onConfirm={confirm}
          onRemove={() => removeViewings(sheet.episode)}
        />
      )}

      {seen && (
        <WatchedSheet
          subject={episodeCode(seen.season, seen.episode.number)}
          viewings={viewingDates(seen.episode)}
          timeZone={timeZone}
          onClose={() => setSeen(null)}
          onRemove={() => removeViewings(seen.episode)}
          onChangeDate={(iso) => void changeDate(seen.episode, iso)}
          onAgain={() => {
            setSeen(null);
            setSheet(seen);
          }}
        />
      )}
    </>
  );
  const seasonHandlers = (season: number) => ({
    onMarkEpisode: (e: Episode) =>
      markEpisodes(
        [e.id],
        nowDating(),
        m.title_marked_episode({ code: episodeCode(season, e.number) }),
      ),
    onOptions: (e: Episode) => setSheet({ episode: e, season }),
    onSeen: (e: Episode) => setSeen({ episode: e, season }),
    onDetails: (e: Episode) => setDetails({ episode: e, season }),
  });

  if (columns) {
    // What the phone has as buttons of its own and is rarely needed goes in More.
    const extras: { label: string; run: () => void }[] = [
      { label: m.lists_add_button(), run: () => setListsOpen(true) },
    ];
    if (stateReady && !isSeries) {
      extras.push({
        label: m.title_mark_with_date(),
        run: () => setSheet({ episode: null, season: null }),
      });
    } else if (stateReady && next) {
      extras.push({
        label: m.title_code_with_date({ code: episodeCode(next.season, next.number) }),
        run: () => setSheet({ episode: next, season: next.season }),
      });
    }
    if (stateReady) {
      extras.push({
        label: m.opinion_edit(),
        run: () => setOpinion({ target: view.key, subject: view.title }),
      });
    }
    const said = state?.opinions?.[view.key];
    const rest = (
      <>
        <Franchise view={view} />
        <About view={view} bare />
        <Cast view={view} />
        <WatchedTogether titleKey={view.key} />
        {!isSeries && (
          <Comments
            titleKey={view.key}
            target={view.key}
            gated={shield && !filmWatched}
            watched={filmWatched}
          />
        )}
        <FriendReviews titleKey={view.key} />
        <Videos view={view} />
        <Facts view={view} />
        <MoreLikeThis view={view} />
      </>
    );
    return (
      <article>
        <WideFrame
          backdrop={backdrop}
          column={
            <>
              <div className="mx-auto w-[min(100%,30dvh)] flex-none">
                <HeroPoster path={view.posterPath} title={view.title} fill />
              </div>
              <section
                aria-label={m.title_progress()}
                className="title-part flex flex-col gap-3"
                style={{ "--i": 1 } as CSSProperties}
              >
                {stateNotice}
                {stateReady && (
                  <>
                    {markButton}
                    {statusControl}
                  </>
                )}
                <Button variant="secondary" onPress={() => setMoreOpen(true)}>
                  {m.title_more()}
                  <ChevronDown size={16} aria-hidden="true" />
                </Button>
              </section>
              {stateReady && (
                <section
                  aria-label={m.opinion_my_rating()}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
                >
                  <span aria-hidden="true" className="t-label">
                    {m.title_your_rating()}
                  </span>
                  <Stars
                    label={m.opinion_my_rating()}
                    value={mine(view.key)?.rating ?? null}
                    onChange={(rating) => setOpinionFields(view.key, view.key, { rating })}
                  />
                  {(said?.reaction || said?.review) && opinionLine}
                </section>
              )}
            </>
          }
          words={
            <>
              <header
                className="title-part flex flex-col gap-2"
                style={{ "--i": 0 } as CSSProperties}
              >
                <h1 className="t-large-title xl:t-display-hero break-words">{view.title}</h1>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <p className="t-secondary flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
                    {network?.logoPath && (
                      <span className="inline-flex h-6 items-center rounded-md bg-ink px-1.5">
                        <img
                          src={`/api/images/w92${network.logoPath}`}
                          alt={network.name}
                          className="h-3.5 w-auto max-w-20 object-contain"
                        />
                      </span>
                    )}
                    {[
                      view.year,
                      isSeries
                        ? m.count_seasons({
                            count: view.seasons.filter((x) => x.number > 0).length,
                          })
                        : minutesLabel(view.runtime),
                      showStateLabel(view.state),
                      view.genres.map((g) => g.name).join(", "),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <Scores view={view} />
                </div>
              </header>
              <div className="title-part flex flex-col gap-3" style={{ "--i": 1 } as CSSProperties}>
                {view.overview && <Overview text={view.overview} />}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  {stateReady && upcomingLine}
                  <section aria-label={m.title_where()} className="flex min-w-0 items-center gap-3">
                    <h2 className="sr-only">{m.title_where()}</h2>
                    <WhereToWatch view={view} country={country} oneLine />
                  </section>
                  <ServerStatus titleKey={view.key} />
                </div>
                {stateReady && progressBlock(true)}
              </div>
            </>
          }
        >
          {isSeries && view.seasons.length > 0 ? (
            <SeasonTabs
              seasons={view.seasons}
              opening={openingSeason(view.seasons, next?.season, upcoming?.season)}
              ready={stateReady}
              more={rest}
              watched={watched}
              today={today}
              shield={shield}
              canMark={stateReady}
              seriesId={seriesId}
              onMarkSeason={markSeason}
              mine={mine}
              onOpinion={(target, subject) => setOpinion({ target, subject })}
              onMarkEpisode={(e) => seasonHandlers(byId.get(e.id)?.season ?? 0).onMarkEpisode(e)}
              onOptions={(e) => seasonHandlers(byId.get(e.id)?.season ?? 0).onOptions(e)}
              onSeen={(e) => seasonHandlers(byId.get(e.id)?.season ?? 0).onSeen(e)}
              onDetails={(e) => seasonHandlers(byId.get(e.id)?.season ?? 0).onDetails(e)}
            />
          ) : (
            <div className="title-part flex flex-col gap-8" style={{ "--i": 2 } as CSSProperties}>
              {rest}
            </div>
          )}
        </WideFrame>
        <Sheet isOpen={moreOpen} onOpenChange={setMoreOpen} title={m.title_more()}>
          <ul className="flex flex-col">
            {extras.map((x) => (
              <li key={x.label} className="border-b border-hairline last:border-b-0">
                <AriaButton
                  onPress={() => {
                    setMoreOpen(false);
                    x.run();
                  }}
                  className="flex min-h-[var(--size-tap)] w-full items-center py-2 text-left t-body outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {x.label}
                </AriaButton>
              </li>
            ))}
          </ul>
        </Sheet>
        {addToList}
        {sheets}
      </article>
    );
  }

  return (
    <article className="flex flex-col gap-8">
      <header className="relative -mx-5 -mt-6 lg:mx-0 lg:mt-0">
        {backdrop && (
          <div
            data-shared-backdrop
            style={{ viewTransitionName: SHARED_BACKDROP }}
            className="relative h-48 overflow-hidden lg:h-72 lg:rounded-xl"
          >
            <FadeImg
              src={backdrop}
              alt=""
              fetchPriority="high"
              className="size-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[var(--c-ground)] to-transparent" />
          </div>
        )}
        <div
          className={`relative z-10 flex items-end gap-4 px-5 lg:px-6 ${backdrop ? "-mt-20 lg:-mt-28" : "pt-6"}`}
        >
          <HeroPoster path={view.posterPath} title={view.title} />
          <div
            className="title-part flex min-w-0 flex-col gap-1 pb-1"
            style={{ "--i": 0 } as CSSProperties}
          >
            <h1 className="t-large-title lg:t-display-hero break-words">{view.title}</h1>
            <p className="t-secondary text-ink-muted">
              {[
                view.year,
                isSeries
                  ? m.count_seasons({ count: view.seasons.filter((s) => s.number > 0).length })
                  : minutesLabel(view.runtime),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <p className="t-meta flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
              {network?.logoPath && (
                <span className="inline-flex h-6 items-center rounded-md bg-ink px-1.5">
                  <img
                    src={`/api/images/w92${network.logoPath}`}
                    alt={network.name}
                    className="h-3.5 w-auto max-w-20 object-contain"
                  />
                </span>
              )}
              {[showStateLabel(view.state), view.genres.map((g) => g.name).join(", ")]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <Scores view={view} />
          </div>
        </div>
      </header>

      <section
        aria-label={m.title_progress()}
        className="title-part flex flex-col gap-4"
        style={{ "--i": 1 } as CSSProperties}
      >
        {stateNotice}
        {stateReady && (
          <>
            {progressBlock(false)}
            {upcomingLine}
            <div className="flex flex-wrap gap-3">
              {markButton}
              {statusControl}
              <Button
                variant="secondary"
                onPress={() => setListsOpen(true)}
                className="whitespace-nowrap"
              >
                {m.lists_add_button()}
              </Button>
              {!isSeries && (
                <Button variant="quiet" onPress={() => setSheet({ episode: null, season: null })}>
                  {m.title_mark_with_date()}
                </Button>
              )}
            </div>
          </>
        )}
        <ServerStatus titleKey={view.key} />
      </section>

      {ratingSection}

      <div
        className="title-part grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_380px]"
        style={{ "--i": 2 } as CSSProperties}
      >
        <div className="flex min-w-0 flex-col gap-8 xl:col-start-2 xl:row-start-1 xl:self-start">
          <About view={view} />

          <Collapsible title={m.title_where()}>
            <WhereToWatch view={view} country={country} />
          </Collapsible>

          <Videos view={view} />

          <Facts view={view} />
        </div>
        <div className="flex min-w-0 flex-col gap-8 xl:col-start-1 xl:row-start-1">
          <Franchise view={view} />

          {isSeries && (
            <section aria-label={m.title_seasons()} className="flex flex-col gap-2">
              <h2 className="t-section-title">{m.title_seasons()}</h2>
              {view.seasons.filter((s) => s.posterPath).length >= 2 && (
                <SeasonRail
                  seasons={view.seasons}
                  watched={watched}
                  onPick={(season) => setPicked({ season, at: Date.now() })}
                />
              )}
              {view.seasons.map((s) => (
                <SeasonBlock
                  key={s.number}
                  request={picked?.season === s.number ? picked.at : 0}
                  season={s}
                  watched={watched}
                  today={today}
                  shield={shield}
                  canMark={stateReady}
                  ready={stateReady}
                  // Before my state is there the first episode looks like the next one.
                  open={(stateReady || stateFailed) && next?.season === s.number}
                  onMarkSeason={() => markSeason(s.number)}
                  {...seasonHandlers(s.number)}
                  mine={mine}
                  seriesId={seriesId}
                  onOpinion={(target, subject) => setOpinion({ target, subject })}
                />
              ))}
            </section>
          )}

          <Cast view={view} />

          <WatchedTogether titleKey={view.key} />

          {!isSeries && (
            <Comments
              titleKey={view.key}
              target={view.key}
              gated={shield && !filmWatched}
              watched={filmWatched}
            />
          )}

          <FriendReviews titleKey={view.key} />

          <MoreLikeThis view={view} />

          {addToList}
        </div>
      </div>

      {sheets}
    </article>
  );
}
