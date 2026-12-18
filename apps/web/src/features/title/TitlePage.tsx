// The title page: header, marking, seasons and episodes, cast and extras.
import {
  type CatalogEpisode,
  catchUp,
  expandMark,
  type Mark,
  progress as seriesProgress,
} from "@dimfall/core";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Bookmark,
  BookmarkCheck,
  CalendarClock,
  Check,
  ChevronDown,
  ExternalLink,
  MoreHorizontal,
  Star,
} from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import {
  dayToIso,
  episodeCode,
  formatDate,
  minutesLabel,
  relativeDay,
  showStateLabel,
  todayIn,
} from "../../lib.ts";
import { prefersReducedMotion } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Collapsible } from "../../ui/Collapsible.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { MarkButton } from "../../ui/MarkButton.tsx";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { Stars } from "../../ui/Stars.tsx";
import {
  handedBackdrop,
  handedPoster,
  SHARED_BACKDROP,
  SHARED_POSTER,
} from "../../ui/sharedPoster.ts";
import { useToast } from "../../ui/Toast.tsx";
import { Comments } from "../comments/Comments.tsx";
import { FriendReviews, WatchedTogether } from "../friends/FriendReviews.tsx";
import { AddToList } from "../lists/AddToList.tsx";
import { OpinionSheet } from "../opinions/OpinionSheet.tsx";
import { FinishedMoment, type Moment } from "../tracking/FinishedMoment.tsx";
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
import { type Dating, type EarlierDating, MarkSheet, type Period } from "./MarkSheet.tsx";
import { ServerStatus } from "./ServerStatus.tsx";
import { Facts, Franchise, MoreLikeThis, Scores, Videos } from "./TitleExtras.tsx";

type Episode = TitleView["seasons"][number]["episodes"][number];

const PROVIDER_TYPE = {
  flatrate: () => m.provider_flatrate(),
  free: () => m.provider_free(),
  ads: () => m.provider_ads(),
  rent: () => m.provider_rent(),
  buy: () => m.provider_buy(),
} as const;

/** The title page's poster, which the tapped card's poster grows into. */
function HeroPoster({ path, title }: { path: string | null | undefined; title: string }) {
  return (
    <div
      data-shared-poster
      style={{ viewTransitionName: SHARED_POSTER }}
      className="w-[var(--size-poster-rail)] flex-none lg:w-52"
    >
      <Poster path={path} title={title} size="grid" eager className="shadow-poster" />
    </div>
  );
}

/** Shaped like the header that follows, with the poster the card handed over already in place. */
function Loading({ titleKey }: { titleKey: string }) {
  const poster = handedPoster(titleKey);
  const wide = imageUrl(handedBackdrop(titleKey), "w780");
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
      const ids = expandMark(
        { kind: "upTo", episodeId: ep.id },
        episodes,
        watched,
        todayIn(timeZone),
        { includeSpecials },
      ).filter((id) => id !== ep.id);
      const before = episodes.filter((e) => ids.includes(e.id));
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
    if (ids.length) {
      remove.mutate({ ids, titleKeys: [view.key] });
      toast.show({
        message: m.title_removed_history(),
        actionLabel: m.undo(),
        onAction: () => restore.mutate({ ids, titleKeys: [view.key] }),
      });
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
  const providers = view.providers;
  // TMDB's watch page for this title in my country: JustWatch's links to each service are there.
  const watchPage = `https://www.themoviedb.org/${view.kind}/${view.key.split(":")[1]}/watch?locale=${country ?? ""}`;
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
        {!stateReady && !stateFailed && (
          <div
            role="status"
            aria-label={m.title_progress_loading()}
            className="flex flex-col gap-3"
          >
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-[var(--size-tap)] w-56 rounded-full" />
          </div>
        )}
        {stateFailed && (
          <p role="alert" className="t-secondary text-ink-muted">
            {m.title_progress_failed()}
          </p>
        )}
        {stateReady && (
          <>
            {isSeries && prog.aired > 0 && (
              <div className="flex flex-col gap-2">
                <p className="t-secondary text-ink-muted">
                  {m.title_progress_count({ watched: prog.watched, aired: prog.reached })}
                </p>
                <div
                  className="h-1 overflow-hidden rounded-full bg-track"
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
            {upcoming?.airDate && (
              <p className="t-secondary flex items-center gap-2">
                <CalendarClock size={18} aria-hidden="true" className="flex-none text-accent" />
                {m.title_next_airs({
                  code: episodeCode(upcoming.season, upcoming.number),
                  when: relativeDay(upcoming.airDate),
                })}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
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
                <span className="inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-accent-soft px-5 t-label text-accent">
                  <Check size={18} aria-hidden="true" />
                  {statusLabels[current] ?? current}
                </span>
              )}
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
          {(state?.opinions?.[view.key]?.reaction || state?.opinions?.[view.key]?.review) && (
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
                <span className="line-clamp-2 italic">
                  {state.opinions[view.key]?.review?.text}
                </span>
              )}
            </p>
          )}
        </section>
      )}

      <div
        className="title-part grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_380px]"
        style={{ "--i": 2 } as CSSProperties}
      >
        <div className="flex min-w-0 flex-col gap-8 xl:col-start-2 xl:row-start-1 xl:self-start">
          {view.overview && (
            <section aria-label={m.title_about()} className="flex max-w-[68ch] flex-col gap-2">
              <h2 className="t-section-title">{m.title_about()}</h2>
              {view.tagline && <p className="t-secondary italic text-ink-muted">{view.tagline}</p>}
              <p className="t-body">{view.overview}</p>
              {view.genres.length > 0 && (
                <ul aria-label={m.title_genres()} className="flex flex-wrap gap-x-2">
                  {view.genres.map((g) => (
                    <li key={g.id}>
                      <Link
                        to="/discover"
                        search={{ genre: g.id, kind: view.kind }}
                        className="group inline-flex min-h-[var(--size-tap)] items-center rounded-full outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <span className="rounded-full bg-raised px-3 py-1.5 t-meta text-ink group-hover:bg-raised-2">
                          {g.name}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <Collapsible title={m.title_where()}>
            {!country ? (
              <p className="t-secondary text-ink-muted">{m.title_choose_country()}</p>
            ) : providers.length === 0 ? (
              <p className="t-secondary text-ink-muted">{m.title_not_listed()}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {providers.map((p) => (
                  <li key={`${p.id}-${p.type}`}>
                    <a
                      href={watchPage}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised py-1 pl-1 pr-3 t-secondary outline-hidden transition-transform duration-[var(--duration-instant)] hover:bg-raised-2 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {p.logoPath ? (
                        <img
                          src={`/api/images/w92${p.logoPath}`}
                          alt=""
                          className="size-8 rounded-full"
                        />
                      ) : (
                        <span className="size-8 rounded-full bg-raised-2" />
                      )}
                      {p.name}
                      <span className="t-meta text-ink-muted">{PROVIDER_TYPE[p.type]()}</span>
                      <ExternalLink size={14} aria-hidden="true" className="text-ink-muted" />
                      <span className="sr-only">{m.opens_new_tab()}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <p className="t-meta text-ink-muted">{m.title_justwatch()}</p>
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
                  open={next?.season === s.number}
                  onMarkSeason={() => markSeason(s.number)}
                  onMarkEpisode={(e) =>
                    markEpisodes(
                      [e.id],
                      nowDating(),
                      m.title_marked_episode({ code: episodeCode(s.number, e.number) }),
                    )
                  }
                  onOptions={(e) => setSheet({ episode: e, season: s.number })}
                  onDetails={(e) => setDetails({ episode: e, season: s.number })}
                  mine={mine}
                  seriesId={seriesId}
                  onOpinion={(target, subject) => setOpinion({ target, subject })}
                />
              ))}
            </section>
          )}

          {view.cast.length > 0 && (
            <Collapsible title={m.title_cast()}>
              <ul className="-mx-5 -mt-1 -mb-1 flex gap-4 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
                {view.cast.map((c) => (
                  <li key={c.personId} className="w-24 flex-none lg:w-28">
                    <Link
                      to="/person/$id"
                      params={{ id: String(c.personId) }}
                      className="flex flex-col items-center gap-2 rounded-md text-center outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {c.profilePath ? (
                        <img
                          src={`/api/images/w185${c.profilePath}`}
                          alt=""
                          className="size-24 rounded-full object-cover lg:size-28"
                          loading="lazy"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex size-24 items-center justify-center rounded-full bg-raised-2 t-section-title lg:size-28"
                        >
                          {c.name.charAt(0)}
                        </span>
                      )}
                      <span className="t-meta line-clamp-2">{c.name}</span>
                      {c.character && (
                        <span className="t-micro line-clamp-2 text-ink-muted">{c.character}</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </Collapsible>
          )}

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

          <AddToList
            titleKey={view.key}
            title={view.title}
            isOpen={listsOpen}
            onOpenChange={setListsOpen}
          />
        </div>
      </div>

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
          viewings={
            state?.items[`episode:${details.episode.id}`]?.viewings ??
            Array.from(
              { length: state?.items[`episode:${details.episode.id}`]?.count ?? 0 },
              () => ({ watchedAt: null, precision: "unknown" }),
            )
          }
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
          onOpenChange={(o) => !o && setSheet(null)}
          subject={
            sheet.episode ? episodeCode(sheet.season ?? 0, sheet.episode.number) : view.title
          }
          airDate={sheet.episode?.airDate ?? (isSeries ? null : view.firstDate)}
          timeZone={timeZone}
          canMarkEarlier={isSeries && sheet.episode !== null}
          viewings={viewingsOf(sheet.episode)}
          onConfirm={confirm}
          onRemove={() => removeViewings(sheet.episode)}
        />
      )}
    </article>
  );
}

/** "★ 4.5 😮": what I said about a season or an episode, short. */
function summary(o: { rating: number | null; reaction: string | null } | undefined): string {
  if (!o) return "";
  return [
    o.rating === null ? "" : m.opinion_summary_rating({ value: o.rating }),
    o.reaction ? (EMOJI[o.reaction as keyof typeof EMOJI] ?? "") : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** A progress ring for a season poster: the share watched, or a check once it is done. */
function Ring({ progress }: { progress: number }) {
  const r = 14;
  const c = 2 * Math.PI * r;
  if (progress >= 1) {
    return (
      <span className="flex size-9 items-center justify-center rounded-full bg-accent text-on-accent shadow-float">
        <Check size={18} strokeWidth={2.75} aria-hidden="true" />
      </span>
    );
  }
  return (
    <svg width={36} height={36} viewBox="0 0 36 36" aria-hidden="true" className="drop-shadow">
      <circle cx={18} cy={18} r={17} className="fill-ground/80" />
      <circle cx={18} cy={18} r={r} fill="none" strokeWidth={3} className="stroke-track" />
      <circle
        cx={18}
        cy={18}
        r={r}
        fill="none"
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - progress)}
        transform="rotate(-90 18 18)"
        className="stroke-accent"
      />
    </svg>
  );
}

/** The seasons as posters with a ring of progress each (Serializd, TV Time); a tap opens one. */
function SeasonRail({
  seasons,
  watched,
  onPick,
}: {
  seasons: TitleView["seasons"];
  watched: Set<number>;
  onPick: (season: number) => void;
}) {
  return (
    <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
      {/* Specials go last, as a footnote to the seasons. */}
      {[...seasons.filter((s) => s.number > 0), ...seasons.filter((s) => s.number === 0)].map(
        (s) => {
          const seen = s.episodes.filter((e) => watched.has(e.id)).length;
          const total = s.episodes.length;
          return (
            <li key={s.number} className="w-28 flex-none">
              <AriaButton
                onPress={() => onPick(s.number)}
                aria-label={`${s.name}, ${m.season_watched_count({ seen, total })}`}
                className="flex w-full flex-col gap-2 rounded-md text-left outline-hidden transition-transform duration-[var(--duration-instant)] pressed:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="relative block">
                  <Poster path={s.posterPath} title="" size="grid" />
                  {seen > 0 && (
                    <span className="absolute right-1.5 bottom-1.5">
                      <Ring progress={seen / total} />
                    </span>
                  )}
                </span>
                <span className="flex flex-col">
                  <span className="t-row-title line-clamp-1">{s.name}</span>
                  <span className="t-meta text-ink-muted">{`${seen}/${total}`}</span>
                </span>
              </AriaButton>
            </li>
          );
        },
      )}
    </ul>
  );
}

function SeasonBlock({
  request,
  season,
  watched,
  today,
  shield,
  canMark,
  open: current,
  onMarkSeason,
  onMarkEpisode,
  onOptions,
  onDetails,
  mine,
  seriesId,
  onOpinion,
}: {
  /** When the season was picked on the rail (0 for never): it opens and scrolls into view. */
  request: number;
  season: TitleView["seasons"][number];
  watched: Set<number>;
  today: string;
  shield: boolean;
  canMark: boolean;
  /** This is the season the person is in: open it when the state arrives. */
  open: boolean;
  onMarkSeason: () => void;
  onMarkEpisode: (e: Episode) => void;
  onOptions: (e: Episode) => void;
  /** Opens the episode in full (its sheet). */
  onDetails: (e: Episode) => void;
  /** My opinion on a target, from the title state. */
  mine: (target: string) => { rating: number | null; reaction: string | null } | undefined;
  seriesId: string;
  onOpinion: (target: string, subject: string) => void;
}) {
  const [open, setOpen] = useState(current);
  // The watch state can arrive after the first draw: open it then, until the person decides. Never
  // close it by itself: marking its last episode would fold it away under the finger.
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched && current) setOpen(true);
  }, [current, touched]);
  const block = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!request) return;
    setTouched(true);
    setOpen(true);
    block.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "start",
    });
  }, [request]);
  // Episodes whose summary is unfolded.
  const [unfolded, setUnfolded] = useState<Set<number>>(new Set());
  const aired = season.episodes.filter((e) => e.airDate && e.airDate <= today);
  const seen = season.episodes.filter((e) => watched.has(e.id)).length;
  const id = `season-${season.number}`;

  return (
    <div ref={block} className="scroll-mt-24 border-b border-hairline last:border-b-0">
      <div className="flex min-h-[var(--size-tap)] flex-wrap items-center gap-x-2">
        <AriaButton
          aria-expanded={open}
          aria-controls={id}
          onPress={() => {
            setTouched(true);
            setOpen((o) => !o);
          }}
          className="flex min-h-[var(--size-tap)] flex-1 items-center gap-3 py-2 text-left outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ChevronDown
            size={20}
            aria-hidden="true"
            className={`flex-none transition-transform duration-[var(--duration-fast)] ${open ? "" : "-rotate-90"}`}
          />
          <span className="flex flex-col">
            <span className="t-row-title">{season.name}</span>
            <span className="t-meta text-ink-muted">
              {m.season_watched_count({ seen, total: season.episodes.length })}
            </span>
          </span>
        </AriaButton>
        <Button
          variant="quiet"
          onPress={() => onOpinion(`season:${seriesId}:${season.number}`, season.name)}
          aria-label={m.season_rate_label({ season: season.name })}
        >
          {summary(mine(`season:${seriesId}:${season.number}`)) || m.opinion_rate()}
        </Button>
        {canMark && aired.length > seen && (
          <Button
            variant="quiet"
            onPress={onMarkSeason}
            aria-label={m.season_mark_label({ season: season.name })}
          >
            {m.season_mark()}
          </Button>
        )}
      </div>
      {open && (
        <ul id={id} className="open-in flex flex-col pb-2">
          {season.episodes.map((e) => {
            const done = watched.has(e.id);
            const gated = shield && !done;
            const notAired = !e.airDate || e.airDate > today;
            const still = imageUrl(e.stillPath, "w185");
            const code = episodeCode(season.number, e.number);
            return (
              <li
                key={e.id}
                className="flex items-start gap-3 rounded-lg py-2 hover:bg-hover lg:px-2"
              >
                <AriaButton
                  onPress={() => onDetails(e)}
                  aria-label={m.episode_details({
                    short: m.episode_short({ number: e.number }),
                    code,
                  })}
                  className="t-episode-code-sm flex min-h-[var(--size-tap)] w-10 flex-none items-center rounded-md text-ink-muted underline decoration-hairline underline-offset-4 outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {m.episode_short({ number: e.number })}
                </AriaButton>
                {still && (
                  <Spoiler
                    gated={gated}
                    label={m.episode_reveal_picture({ code })}
                    className="hidden sm:block"
                  >
                    <img
                      src={still}
                      alt=""
                      loading="lazy"
                      className="aspect-video w-24 flex-none rounded-md object-cover"
                    />
                  </Spoiler>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <Spoiler gated={gated} label={m.episode_reveal_title({ code })}>
                    <span className="t-row-title line-clamp-2">{e.name}</span>
                  </Spoiler>
                  <span className="t-meta text-ink-muted">
                    {[
                      notAired
                        ? e.airDate
                          ? m.episode_airs({ date: formatDate(e.airDate) })
                          : m.episode_not_announced()
                        : formatDate(e.airDate),
                      minutesLabel(e.runtime),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {e.overview &&
                    (gated ? (
                      <Spoiler gated label={m.episode_reveal_overview({ code })}>
                        <span className="t-secondary line-clamp-2 text-ink-muted">
                          {e.overview}
                        </span>
                      </Spoiler>
                    ) : (
                      <AriaButton
                        aria-expanded={unfolded.has(e.id)}
                        onPress={() =>
                          setUnfolded((cur) => {
                            const n = new Set(cur);
                            if (!n.delete(e.id)) n.add(e.id);
                            return n;
                          })
                        }
                        className={`t-secondary text-left text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent ${unfolded.has(e.id) ? "" : "line-clamp-2"}`}
                      >
                        {e.overview}
                      </AriaButton>
                    ))}
                </div>
                {done && (
                  // On a phone a star stands in for the word, so the title keeps its room.
                  <AriaButton
                    onPress={() => onOpinion(`episode:${e.id}`, code)}
                    aria-label={m.episode_opinion_label({ code })}
                    className="flex min-h-[var(--size-tap)] min-w-[var(--size-tap)] flex-none items-center justify-center gap-1 rounded-full px-2 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {summary(mine(`episode:${e.id}`)) || (
                      <>
                        <Star size={18} aria-hidden="true" className="sm:hidden" />
                        <span className="hidden sm:inline">{m.opinion_rate()}</span>
                      </>
                    )}
                  </AriaButton>
                )}
                <AriaButton
                  aria-label={m.episode_more_options({ code })}
                  onPress={() => onOptions(e)}
                  className="flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <MoreHorizontal size={20} aria-hidden="true" />
                </AriaButton>
                <MarkButton
                  size="md"
                  done={done}
                  isDisabled={!canMark || (notAired && !done)}
                  label={done ? m.episode_watched_open({ code }) : m.episode_mark_label({ code })}
                  onPress={() => (done ? onOptions(e) : onMarkEpisode(e))}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
