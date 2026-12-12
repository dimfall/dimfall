import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { duration, monthLong, type StatsData } from "./StatsPage.tsx";

/**
 * One card of a year in review or a month recap. The same model is drawn on
 * screen and, for sharing, on a 1080 × 1920 canvas, so both always say the same.
 */
export interface StoryCard {
  id: string;
  eyebrow: string;
  headline: string;
  lines: string[];
  posters: { path: string | null; title: string }[];
  faces: { path: string | null; name: string }[];
  /** Ratings per half star, for the ratings card. */
  bars: number[];
  /** On screen only: the number in the headline counts up to this, written like the headline. */
  count?: { to: number; render: (n: number) => string };
  /** On screen only: a poster shown large and blurred behind the card. */
  backdrop?: string | null;
  /** On screen only: the genres as ranked bars (the shared image keeps the lines). */
  ranks?: { id: string; label: string; share: number }[];
}

/** "2026" is a year, "2026-10" a month. */
export const isMonth = (period: string) => /^\d{4}-\d{2}$/.test(period);
/** The title of a story's period: a month in words, or the year. */
export const periodLabel = (period: string) => (isMonth(period) ? monthLong(period) : period);

const card = (c: Partial<StoryCard> & Pick<StoryCard, "id" | "eyebrow" | "headline">) => ({
  lines: [],
  posters: [],
  faces: [],
  bars: [],
  ...c,
});

/** What the cards need: my full statistics, or what a public recap link gives. */
export type StoryStats = Pick<
  StatsData,
  | "totals"
  | "topTitles"
  | "topGenres"
  | "streaks"
  | "busiestDay"
  | "topPeople"
  | "ratings"
  | "first"
>;

/** The cards for what was watched in the period; empty when nothing was. */
export function storyCards(
  s: StoryStats,
  period: string,
  genreName: (id: number) => string,
): StoryCard[] {
  if (s.totals.episodes + s.totals.films === 0) return [];
  const month = isMonth(period);
  const label = periodLabel(period);
  const cards: StoryCard[] = [];
  // Behind every card without artwork of its own: the period's most watched title.
  const top = s.topTitles[0]?.posterPath ?? null;

  cards.push(
    card({
      id: "time",
      eyebrow: month
        ? m.review_month_eyebrow({ month: label })
        : m.review_year_eyebrow({ year: label }),
      headline: duration(s.totals.minutes),
      count: { to: s.totals.minutes, render: duration },
      backdrop: top,
      lines: [
        m.review_counts({ episodes: s.totals.episodes, films: s.totals.films }),
        m.review_days({ titles: s.totals.titles, days: s.totals.activeDays }),
      ],
      posters: s.topTitles.slice(0, 3).map((t) => ({ path: t.posterPath, title: t.title })),
    }),
  );

  const series = s.topTitles.find((t) => t.kind === "tv");
  if (series) {
    cards.push(
      card({
        id: "series",
        eyebrow: month ? m.review_series_month() : m.review_series_year(),
        headline: series.title,
        backdrop: series.posterPath,
        lines: [m.review_series_line({ time: duration(series.minutes), count: series.count })],
        posters: [{ path: series.posterPath, title: series.title }],
      }),
    );
  }
  const film = s.topTitles.find((t) => t.kind === "movie");
  if (film) {
    cards.push(
      card({
        id: "film",
        eyebrow: month ? m.review_film_month() : m.review_film_year(),
        headline: film.title,
        backdrop: film.posterPath,
        lines: film.count > 1 ? [m.review_film_again({ count: film.count })] : [],
        posters: [{ path: film.posterPath, title: film.title }],
      }),
    );
  }

  const genres = s.topGenres.filter((g) => genreName(g.genreId)).slice(0, 3);
  const topGenre = genres[0];
  if (topGenre) {
    cards.push(
      card({
        id: "genres",
        eyebrow: m.review_genres(),
        headline: genreName(topGenre.genreId),
        backdrop: top,
        lines: genres.map((g) => `${genreName(g.genreId)} · ${Math.round(g.share * 100)}%`),
        ranks: genres.map((g) => ({
          id: String(g.genreId),
          label: genreName(g.genreId),
          share: g.share,
        })),
      }),
    );
  }

  if (s.streaks.longest > 1 || s.busiestDay) {
    cards.push(
      card({
        id: "streak",
        eyebrow: m.review_streak(),
        headline: m.stats_days({ days: s.streaks.longest }),
        count: { to: s.streaks.longest, render: (days) => m.stats_days({ days }) },
        backdrop: top,
        lines: s.busiestDay
          ? [m.review_busiest({ date: formatDate(s.busiestDay.day), count: s.busiestDay.count })]
          : [],
      }),
    );
  }

  const people = s.topPeople.slice(0, 4);
  const face = people[0];
  if (face) {
    cards.push(
      card({
        id: "people",
        eyebrow: m.review_people(),
        headline: face.name,
        lines: [m.stats_people_line({ count: face.titles })],
        backdrop: top,
        faces: people.map((p) => ({ path: p.profilePath, name: p.name })),
      }),
    );
  }

  if (s.ratings.count > 0 && s.ratings.average !== null) {
    cards.push(
      card({
        id: "ratings",
        eyebrow: m.review_ratings(),
        headline: m.review_ratings_average({ average: s.ratings.average.toFixed(1) }),
        lines: [m.review_ratings_count({ count: s.ratings.count })],
        backdrop: top,
        bars: s.ratings.distribution,
      }),
    );
  }

  if (s.first) {
    cards.push(
      card({
        id: "first",
        eyebrow: m.review_first(),
        headline: s.first.title,
        lines: [formatDate(s.first.day)],
        backdrop: s.first.posterPath,
        posters: [{ path: s.first.posterPath, title: s.first.title }],
      }),
    );
  }
  return cards;
}
