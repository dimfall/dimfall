// The sheet that shows one episode in full.
import { m } from "../../i18n.ts";
import { formatDate, minutesLabel } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { Stars } from "../../ui/Stars.tsx";
import { Comments } from "../comments/Comments.tsx";
import type { TitleView } from "../tracking/types.ts";
import { type CastMember, CharacterVote } from "./CharacterVote.tsx";

type Episode = TitleView["seasons"][number]["episodes"][number];

/** Props of the episode sheet. */
export interface EpisodeSheetProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  episode: Episode;
  /** The series, for the comments. */
  titleKey: string;
  /** "S2E5": the sheet's title, never the episode's name (that may spoil). */
  code: string;
  /** The series' name, before the code in the title. */
  series?: string;
  /** The spoiler shield is on and I have not watched it: the name, picture and summary wait. */
  gated: boolean;
  /** Whether it has aired; an episode still to come cannot be marked. */
  aired: boolean;
  /** My viewings with their dates, oldest first. */
  viewings: { watchedAt: string | null; precision: string }[];
  rating: number | null;
  onRate: (rating: number | null) => void;
  /** The series' cast, for the character of the episode. */
  cast: CastMember[];
  /** My character vote (TMDB person ID), and the change of it (null takes it back). */
  character: number | null;
  onVote: (personId: number | null) => void;
  /** Opens the full opinion sheet (reaction, review). */
  onOpinion: () => void;
  /** Mark it now (first viewing). */
  onMark: () => void;
  /** Opens the date sheet: another day, watch again, remove. */
  onOptions: () => void;
}

/**
 * An episode in full: its picture, name and summary (behind the spoiler shield until
 * watched), when it aired and how long it is, my rating, and every time I watched it with the
 * date. Marking, watching again and the opinion are one tap from here.
 */
export function EpisodeSheet({
  isOpen,
  onOpenChange,
  episode: e,
  titleKey,
  code,
  series,
  gated,
  aired,
  viewings,
  rating,
  onRate,
  cast,
  character,
  onVote,
  onOpinion,
  onMark,
  onOptions,
}: EpisodeSheetProps) {
  const still = imageUrl(e.stillPath, "w780");
  const done = viewings.length > 0;
  return (
    <Sheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={series ? `${series} · ${code}` : code}
    >
      {still && (
        <Spoiler gated={gated} label={m.episode_reveal_picture({ code })} className="w-full">
          <FadeImg
            src={still}
            alt=""
            className="aspect-video w-full rounded-lg bg-raised-2 object-cover"
          />
        </Spoiler>
      )}
      <div className="flex flex-col gap-1">
        <Spoiler gated={gated} label={m.episode_reveal_title({ code })}>
          <span className="t-section-title">{e.name}</span>
        </Spoiler>
        <p className="t-meta text-ink-muted">
          {[
            aired
              ? formatDate(e.airDate)
              : e.airDate
                ? m.episode_airs({ date: formatDate(e.airDate) })
                : m.episode_not_announced(),
            minutesLabel(e.runtime),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {e.overview && (
        <Spoiler gated={gated} label={m.episode_reveal_overview({ code })}>
          <span className="t-body text-ink-muted">{e.overview}</span>
        </Spoiler>
      )}

      {done && (
        <div className="flex flex-wrap items-center gap-3">
          <Stars label={m.opinion_my_rating()} value={rating} onChange={onRate} />
          <Button variant="quiet" onPress={onOpinion}>
            {m.opinion_edit()}
          </Button>
        </div>
      )}

      {done && <CharacterVote episodeId={e.id} cast={cast} mine={character} onVote={onVote} />}

      {done && (
        <section aria-label={m.episode_viewings()} className="flex flex-col gap-1">
          <h3 className="t-label text-ink-muted">{m.episode_viewings()}</h3>
          <ol className="flex flex-col">
            {[...viewings].reverse().map((v, i) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: viewings have no ID of their own here
                key={i}
                className="flex min-h-9 items-center justify-between gap-3 border-b border-hairline t-secondary last:border-b-0"
              >
                <span>
                  {v.watchedAt && v.precision !== "unknown"
                    ? formatDate(v.watchedAt.slice(0, 10))
                    : m.episode_viewing_undated()}
                </span>
                {viewings.length - i > 1 && (
                  <span className="t-meta text-ink-muted">
                    {m.episode_rewatch({ n: viewings.length - i - 1 })}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="flex flex-wrap gap-3">
        {done ? (
          <Button onPress={onOptions}>{m.sheet_watch_again()}</Button>
        ) : (
          <>
            <Button isDisabled={!aired} onPress={onMark}>
              {m.sheet_mark_watched()}
            </Button>
            <Button variant="secondary" isDisabled={!aired} onPress={onOptions}>
              {m.title_mark_with_date()}
            </Button>
          </>
        )}
      </div>
      <Comments titleKey={titleKey} target={`episode:${e.id}`} gated={gated} watched={done} />
    </Sheet>
  );
}
