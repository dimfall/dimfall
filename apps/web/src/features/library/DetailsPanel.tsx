// The title beside the list on a desktop: mark what is next, status, rating, without leaving.
import { Link } from "@tanstack/react-router";
import { Check, ExternalLink, X } from "lucide-react";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { episodeCode, todayIn } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { MarkButton } from "../../ui/MarkButton.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { backdropSrcSet, imageUrl, Poster } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { Stars } from "../../ui/Stars.tsx";
import {
  filmStatusLabels,
  type Status,
  seriesStatusLabels,
  useTitle,
  useTitleState,
} from "../tracking/queries.ts";
import { useMark } from "../tracking/useMark.tsx";
import { useOpinion } from "../tracking/useOpinion.ts";
import { useStatusChange } from "../tracking/useStatus.ts";
import { choiceValue, nextEpisodes, statusChoices } from "./model.ts";

const iconButton =
  "flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full outline-hidden focus-visible:outline-2 focus-visible:outline-accent";

export function DetailsPanel({
  titleKey,
  title,
  timeZone,
  shield,
  onClose,
}: {
  titleKey: string;
  /** The title's name from the list, for the label while the details load. */
  title: string;
  timeZone: string | null;
  shield: boolean;
  onClose: () => void;
}) {
  const view = useTitle(titleKey);
  const state = useTitleState(titleKey);
  const online = useOnline();
  const data = view.data;
  const ready = data && state.data;
  const failed = view.isError || state.isError;
  const waiting = view.fetchStatus === "paused" || state.fetchStatus === "paused";

  return (
    <section
      aria-label={m.library_panel_label({ title: data?.title ?? title })}
      className="details-panel sticky top-20 flex max-h-[calc(100dvh-6rem)] min-w-0 flex-col self-start overflow-y-auto rounded-2xl bg-surface-card"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={m.library_panel_close()}
        className={`${iconButton} absolute top-2 right-2 z-10 bg-surface-card/80 text-ink hover:bg-hover`}
      >
        <X size={20} aria-hidden="true" />
      </button>
      {ready ? (
        // Keyed here, not on the frame: the arrow keys change the content without a new slide.
        <Loaded key={titleKey} view={data} state={state.data} timeZone={timeZone} shield={shield} />
      ) : failed ? (
        <div className="p-5 pt-14">
          <ErrorState
            body={online ? m.library_panel_error() : m.library_panel_offline()}
            onRetry={() => {
              void view.refetch();
              void state.refetch();
            }}
          />
        </div>
      ) : waiting ? (
        <p role="status" className="p-5 pt-14 t-body text-ink-muted">
          {m.library_panel_offline()}
        </p>
      ) : (
        <div
          role="status"
          aria-label={m.library_panel_loading()}
          className="flex flex-col gap-4 p-5"
        >
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}
    </section>
  );
}

function Loaded({
  view,
  state,
  timeZone,
  shield,
}: {
  view: NonNullable<ReturnType<typeof useTitle>["data"]>;
  state: NonNullable<ReturnType<typeof useTitleState>["data"]>;
  timeZone: string | null;
  shield: boolean;
}) {
  const { mark } = useMark();
  const status = useStatusChange();
  const { set } = useOpinion();
  const today = todayIn(timeZone);
  const series = view.kind === "tv";
  const episodes = series ? nextEpisodes(view, state, today) : [];
  const next = episodes[0];
  const filmSeen = !series && (state.items[view.key]?.count ?? 0) > 0;
  const filmOpen = !series && !filmSeen && view.firstDate !== null && view.firstDate <= today;
  const labels = series ? seriesStatusLabels() : filmStatusLabels();
  const choices = statusChoices(view.kind, state.status);
  const choiceText = {
    unwant: m.library_status_unwant(),
    resume: m.library_status_resume(),
    pause: m.library_status_pause(),
    stop: m.library_status_stop(),
  };

  const markOne = (episodeId: number | null, message: string) =>
    mark({
      titleKey: view.key,
      items: [{ episodeId, watchedAt: new Date().toISOString(), precision: "exact" }],
      message,
    });
  const markEpisode = (e: NonNullable<typeof next>) =>
    markOne(e.id, m.title_marked_episode({ code: episodeCode(e.season, e.number) }));

  const wide = imageUrl(view.backdropPath, "w780");
  return (
    <>
      <div className="relative h-36 flex-none overflow-hidden bg-raised">
        {wide && (
          <FadeImg
            src={wide}
            srcSet={backdropSrcSet(view.backdropPath)}
            sizes="22rem"
            alt=""
            className="size-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-surface-card to-transparent" />
      </div>
      <div className="relative -mt-14 flex flex-col gap-4 px-5 pb-6">
        <div className="flex items-end gap-4">
          <Poster path={view.posterPath} title={view.title} size="row" lift={false} />
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="t-section-title line-clamp-3">{view.title}</h2>
            <span className="t-meta text-ink-muted">
              {[
                view.year,
                view.voteAverage
                  ? m.library_panel_score({ score: view.voteAverage.toFixed(1) })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        </div>

        {next && (
          <Button onPress={() => markEpisode(next)}>
            <Check size={18} strokeWidth={2.5} aria-hidden="true" />
            {m.library_panel_mark({ code: episodeCode(next.season, next.number) })}
          </Button>
        )}
        {filmOpen && (
          <Button onPress={() => markOne(null, m.title_marked_film({ title: view.title }))}>
            <Check size={18} strokeWidth={2.5} aria-hidden="true" />
            {m.library_panel_mark_film()}
          </Button>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {state.status && (
            <PillSelect
              aria-label={m.library_panel_status()}
              value=""
              onChange={(e) => {
                const choice = choices.find((c) => c === e.target.value);
                if (!choice) return;
                const value = choiceValue[choice];
                status.set(
                  { key: view.key, status: value },
                  (state.manualStatus ?? null) as Status | null,
                  value
                    ? m.title_status_set({ status: labels[value]?.toLowerCase() ?? value })
                    : m.title_status_removed(),
                );
              }}
              disabled={choices.length === 0}
            >
              <option value="">{labels[state.status] ?? state.status}</option>
              {choices.map((c) => (
                <option key={c} value={c}>
                  {choiceText[c]}
                </option>
              ))}
            </PillSelect>
          )}
          <Link
            to="/title/$key"
            params={{ key: view.key }}
            className="inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised px-4 t-label text-ink outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ExternalLink size={16} aria-hidden="true" />
            {m.library_panel_full()}
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="t-label">{m.library_panel_rating()}</h3>
          <Stars
            label={m.library_panel_rating()}
            value={state.opinions?.[view.key]?.rating ?? null}
            onChange={(rating) => set(view.key, view.key as `movie:${number}`, { rating })}
          />
        </div>

        {series && episodes.length > 0 && (
          <div className="flex flex-col gap-1">
            <h3 className="t-label">{m.library_panel_next()}</h3>
            <ul className="flex flex-col">
              {episodes.map((e) => {
                const code = episodeCode(e.season, e.number);
                return (
                  <li
                    key={e.id}
                    className="flex items-center gap-3 border-t border-hairline py-1 first:border-t-0"
                  >
                    <span className="t-episode-code flex-none">{code}</span>
                    <span className="min-w-0 flex-1">
                      <Spoiler gated={shield} label={m.upnext_show_title({ code })}>
                        <span className="t-secondary line-clamp-2">{e.name}</span>
                      </Spoiler>
                    </span>
                    <MarkButton
                      size="md"
                      done={false}
                      label={m.library_panel_mark({ code })}
                      onPress={() => markEpisode(e)}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {series && episodes.length === 0 && (
          <p className="t-secondary text-ink-muted">{m.library_panel_done()}</p>
        )}
        {!series && (
          <p className="t-secondary text-ink-muted">
            {filmSeen ? m.library_panel_seen() : m.library_panel_unseen()}
          </p>
        )}
      </div>
    </>
  );
}
