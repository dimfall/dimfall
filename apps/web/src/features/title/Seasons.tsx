// Seasons on the title page: the posters with their progress, and the episodes of each.
import { Check, ChevronDown, MoreHorizontal, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { m } from "../../i18n.ts";
import { episodeCode, formatDate, minutesLabel } from "../../lib.ts";
import { prefersReducedMotion } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { MarkButton } from "../../ui/MarkButton.tsx";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { EMOJI } from "../tracking/ReactionPrompt.tsx";
import type { TitleView } from "../tracking/types.ts";
import { foldedCount } from "./layout.ts";

export type Episode = TitleView["seasons"][number]["episodes"][number];

/** "★ 4.5 😮": what I said about a season or an episode, short. */
export function summary(o: { rating: number | null; reaction: string | null } | undefined): string {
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
export function SeasonRail({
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

/** Which episodes' summaries are unfolded. */
const useUnfolded = () => useState<Set<number>>(new Set());

export interface EpisodeHandlers {
  onMarkEpisode: (e: Episode) => void;
  onOptions: (e: Episode) => void;
  /** The filled check of a watched episode was pressed. */
  onSeen: (e: Episode) => void;
  /** Opens the episode in full (its sheet). */
  onDetails: (e: Episode) => void;
  /** My opinion on a target, from the title state. */
  mine: (target: string) => { rating: number | null; reaction: string | null } | undefined;
  onOpinion: (target: string, subject: string) => void;
}

/** The episodes of a season, as rows. */
export function EpisodeRows({
  season,
  episodes,
  watched,
  today,
  shield,
  canMark,
  unfolded,
  setUnfolded,
  onMarkEpisode,
  onOptions,
  onSeen,
  onDetails,
  mine,
  onOpinion,
  roomStill = false,
  iconRate = false,
}: EpisodeHandlers & {
  season: number;
  episodes: Episode[];
  watched: Set<number>;
  today: string;
  shield: boolean;
  canMark: boolean;
  unfolded: Set<number>;
  setUnfolded: ReturnType<typeof useUnfolded>[1];
  /** The still shows by the room the list has, not by the window (the wide layout). */
  roomStill?: boolean;
  /** A star instead of the word "Rate", whatever the window: rows in a column are narrow. */
  iconRate?: boolean;
}) {
  return (
    <>
      {episodes.map((e) => {
        const done = watched.has(e.id);
        const gated = shield && !done;
        const notAired = !e.airDate || e.airDate > today;
        const still = imageUrl(e.stillPath, "w185");
        const code = episodeCode(season, e.number);
        return (
          <li key={e.id} className="flex items-start gap-3 rounded-lg py-2 hover:bg-hover lg:px-2">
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
              // A box of its own when by room: the veil's own display would override "hidden".
              <span className={`hidden flex-none ${roomStill ? "@lg:block" : "sm:block"}`}>
                <Spoiler gated={gated} label={m.episode_reveal_picture({ code })}>
                  <img
                    src={still}
                    alt=""
                    loading="lazy"
                    className="aspect-video w-24 flex-none rounded-md object-cover"
                  />
                </Spoiler>
              </span>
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
                    <span className="t-secondary line-clamp-2 text-ink-muted">{e.overview}</span>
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
                // The spoken name holds what is written on the button, so voice control finds it.
                aria-label={[m.episode_opinion_label({ code }), summary(mine(`episode:${e.id}`))]
                  .filter(Boolean)
                  .join(": ")}
                className="flex min-h-[var(--size-tap)] min-w-[var(--size-tap)] flex-none items-center justify-center gap-1 rounded-full px-2 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                {summary(mine(`episode:${e.id}`)) || (
                  <>
                    <Star size={18} aria-hidden="true" className={iconRate ? "" : "sm:hidden"} />
                    {!iconRate && <span className="hidden sm:inline">{m.opinion_rate()}</span>}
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
              onPress={() => (done ? onSeen(e) : onMarkEpisode(e))}
            />
          </li>
        );
      })}
    </>
  );
}

/**
 * The episodes of an open season, with the run already watched at its start folded into one line.
 * What folds is decided when the season opens: marking afterwards folds nothing under the finger.
 */
export function FoldedEpisodes({
  season,
  className = "",
  ...rows
}: Omit<Parameters<typeof EpisodeRows>[0], "season" | "episodes" | "unfolded" | "setUnfolded"> & {
  season: TitleView["seasons"][number];
  className?: string;
}) {
  const { watched } = rows;
  const [unfolded, setUnfolded] = useUnfolded();
  const [shown, setShown] = useState(false);
  const [atOpen] = useState(() => foldedCount(season.episodes, watched));
  const run = season.episodes.findIndex((e) => !watched.has(e.id));
  // Never hides an episode that is unwatched again after an Undo.
  const count = Math.min(atOpen, run < 0 ? atOpen : run);
  const folded = count >= 2 ? season.episodes.slice(0, count) : [];
  const id = `episodes-${season.number}`;
  return (
    <>
      {folded.length > 0 && (
        <AriaButton
          aria-expanded={shown}
          aria-controls={id}
          onPress={() => setShown((s) => !s)}
          className="flex min-h-[var(--size-tap)] w-full items-center gap-2 rounded-lg px-2 text-left outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={`flex-none text-ink-muted transition-transform duration-[var(--duration-fast)] ${shown ? "" : "-rotate-90"}`}
          />
          <span className="t-secondary flex-1 text-ink-muted">
            {m.title_watched_range({
              from: folded[0]?.number ?? 0,
              to: folded.at(-1)?.number ?? 0,
            })}
          </span>
          <span className="t-label">{shown ? m.title_watched_hide() : m.title_watched_show()}</span>
        </AriaButton>
      )}
      <ul id={id} className={`flex flex-col pb-2 ${className}`}>
        <EpisodeRows
          {...rows}
          season={season.number}
          episodes={shown ? season.episodes : season.episodes.slice(folded.length)}
          unfolded={unfolded}
          setUnfolded={setUnfolded}
        />
      </ul>
    </>
  );
}

export function SeasonBlock({
  request,
  season,
  ready,
  open: current,
  onMarkSeason,
  seriesId,
  ...rows
}: Omit<Parameters<typeof FoldedEpisodes>[0], "className"> & {
  /** When the season was picked on the rail (0 for never): it opens and scrolls into view. */
  request: number;
  /** The watch state is there: only then is it known what folds. */
  ready: boolean;
  /** This is the season the person is in: open it when the state arrives. */
  open: boolean;
  onMarkSeason: () => void;
  seriesId: string;
}) {
  const { watched, today, canMark, mine, onOpinion } = rows;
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
        <div id={id} className="open-in">
          <FoldedEpisodes key={String(ready)} season={season} {...rows} />
        </div>
      )}
    </div>
  );
}
