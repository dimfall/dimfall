import { m } from "../../i18n.ts";
import { minutesLabel } from "../../lib.ts";
import { Finished } from "../../ui/Finished.tsx";
import { useTitle, useTitleState } from "./queries.ts";
import { useOpinion } from "./useOpinion.ts";

/** What was just finished, for the finished card. */
export interface Moment {
  id: number;
  message: string;
  titleKey: string;
  title: string;
  posterPath: string | null;
  /** The season the episode was in. */
  number: number;
  /** The whole series was finished, not one season. */
  whole: boolean;
  /** Offer to rate the season. */
  rate: boolean;
}

/**
 * The finished card with what the title page already knows: the season's poster, how
 * long it took to watch, and my average rating of its episodes. While the title is still loading
 * the card shows the series' poster and the time follows. Up Next and the title page both show it.
 */
export function FinishedMoment({ moment, onDone }: { moment: Moment; onDone: () => void }) {
  const { set } = useOpinion();
  const view = useTitle(moment.titleKey).data;
  const state = useTitleState(moment.titleKey).data;
  const seasons = (view?.seasons ?? []).filter((s) =>
    moment.whole ? s.number > 0 : s.number === moment.number,
  );
  // Up to date with a season still airing: only what has aired counts as watched.
  const today = new Date().toISOString().slice(0, 10);
  const episodes = seasons
    .flatMap((s) => s.episodes)
    .filter((e) => e.airDate === null || e.airDate <= today);
  const minutes = episodes.reduce((sum, e) => sum + (e.runtime ?? 0), 0);
  const ratings = episodes
    .map((e) => state?.opinions?.[`episode:${e.id}`]?.rating)
    .filter((r): r is number => typeof r === "number");
  const average = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
  const season = moment.whole ? undefined : seasons[0];
  // "Rate this season" rises inside the card; the stars save like the rating step always did.
  const target = `season:${moment.titleKey.split(":")[1]}:${moment.number}`;
  const mine = state?.opinions?.[target]?.rating ?? null;
  return (
    <Finished
      message={moment.message}
      onDone={onDone}
      poster={season?.posterPath ?? moment.posterPath}
      lines={[
        moment.title,
        [
          episodes.length ? m.count_episodes({ count: episodes.length }) : "",
          minutesLabel(minutes),
          average === null ? "" : m.opinion_summary_rating({ value: average.toFixed(1) }),
        ]
          .filter(Boolean)
          .join(" · "),
      ].filter(Boolean)}
      {...(moment.rate
        ? {
            rate: {
              label: m.opinion_rate_season(),
              value: mine,
              onChange: (rating: number | null) =>
                set(target, moment.titleKey as `tv:${number}`, { rating }),
            },
          }
        : {})}
    />
  );
}
