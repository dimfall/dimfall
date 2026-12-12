// Builds the title page the API returns from the stored catalog rows.

import { type ShowState, showState, type TitleKey } from "@dimfall/core";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import {
  availability,
  episodes,
  episodeTexts,
  seasons,
  titles,
  titleTexts,
} from "../db/schema/catalog.ts";
import type { TitleExtras } from "./extras.ts";

/** An episode as the title page shows it. */
export interface EpisodeView {
  id: number;
  number: number;
  name: string;
  overview: string;
  airDate: string | null;
  runtime: number | null;
  stillPath: string | null;
}

/** A season with its episodes. */
export interface SeasonView {
  number: number;
  name: string;
  airDate: string | null;
  posterPath: string | null;
  episodes: EpisodeView[];
}

/** A watch provider for a title. */
export interface ProviderView {
  id: number;
  name: string;
  logoPath: string | null;
  type: "flatrate" | "free" | "ads" | "rent" | "buy";
}

/** The whole title page: texts, dates, seasons, cast and providers. */
export interface TitleView {
  key: TitleKey;
  kind: "movie" | "tv";
  title: string;
  originalTitle: string;
  overview: string;
  tagline: string;
  year: number | null;
  firstDate: string | null;
  lastAirDate: string | null;
  nextEpisodeAirDate: string | null;
  state: ShowState;
  genreIds: number[];
  runtime: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  voteAverage: number | null;
  imdbId: string | null;
  collectionId: number | null;
  cast: { personId: number; name: string; character: string; profilePath: string | null }[];
  originalLanguage: string | null;
  extras: (TitleExtras & { videos: NonNullable<TitleExtras["videos"]> }) | null;
  providers: ProviderView[];
  seasons: SeasonView[];
}

/** The text in the first language that has one: the user's, the instance's, English. */
function pick<T extends { lang: string }>(rows: T[], order: string[]): T | undefined {
  for (const lang of order) {
    const hit = rows.find((r) => r.lang === lang);
    if (hit) return hit;
  }
  return rows[0];
}

const nonEmpty = (s: string | null | undefined) => (s?.trim() ? s : undefined);

/** Builds the title page payload from the cache (ADR 0017); no TMDB call happens here. */
export function buildTitleView(
  db: NodeSQLiteDatabase,
  key: TitleKey,
  languages: string[],
  country: string | undefined,
  today: string,
): TitleView | undefined {
  const t = db.select().from(titles).where(eq(titles.key, key)).get();
  if (!t) return undefined;
  const order = [...languages, "en-US"];
  const texts = db.select().from(titleTexts).where(eq(titleTexts.titleKey, key)).all();
  const withName = texts.filter((x) => nonEmpty(x.name));
  const name = pick(withName, order)?.name ?? t.originalTitle;
  const overview =
    nonEmpty(
      pick(
        texts.filter((x) => nonEmpty(x.overview)),
        order,
      )?.overview,
    ) ?? "";
  const tagline =
    nonEmpty(
      pick(
        texts.filter((x) => nonEmpty(x.tagline)),
        order,
      )?.tagline,
    ) ?? "";

  const providers: ProviderView[] = country
    ? db
        .select()
        .from(availability)
        .where(and(eq(availability.titleKey, key), eq(availability.country, country)))
        .orderBy(asc(availability.priority))
        .all()
        .map((a) => ({
          id: a.providerId,
          name: a.providerName,
          logoPath: a.logoPath,
          type: a.type,
        }))
    : [];

  const seasonViews: SeasonView[] = [];
  if (t.kind === "tv") {
    const seasonRows = db
      .select()
      .from(seasons)
      .where(eq(seasons.titleKey, key))
      .orderBy(asc(seasons.number))
      .all();
    const episodeRows = db
      .select()
      .from(episodes)
      .where(eq(episodes.titleKey, key))
      .orderBy(asc(episodes.season), asc(episodes.number))
      .all();
    const ids = episodeRows.map((e) => e.id);
    const epTexts = new Map<
      number,
      { lang: string; name: string | null; overview: string | null }[]
    >();
    for (let i = 0; i < ids.length; i += 500) {
      for (const r of db
        .select()
        .from(episodeTexts)
        .where(inArray(episodeTexts.episodeId, ids.slice(i, i + 500)))
        .all()) {
        const list = epTexts.get(r.episodeId) ?? [];
        list.push(r);
        epTexts.set(r.episodeId, list);
      }
    }
    for (const s of seasonRows) {
      seasonViews.push({
        number: s.number,
        name: s.name ?? `Season ${s.number}`,
        airDate: s.airDate,
        posterPath: s.posterPath,
        episodes: episodeRows
          .filter((e) => e.season === s.number)
          .map((e) => {
            const list = epTexts.get(e.id) ?? [];
            return {
              id: e.id,
              number: e.number,
              name:
                pick(
                  list.filter((x) => nonEmpty(x.name)),
                  order,
                )?.name ?? `Episode ${e.number}`,
              overview:
                nonEmpty(
                  pick(
                    list.filter((x) => nonEmpty(x.overview)),
                    order,
                  )?.overview,
                ) ?? "",
              airDate: e.airDate,
              runtime: e.runtime,
              stillPath: e.stillPath,
            };
          }),
      });
    }
  }

  return {
    key,
    kind: t.kind,
    title: name,
    originalTitle: t.originalTitle,
    overview,
    tagline,
    year: t.firstDate ? Number(t.firstDate.slice(0, 4)) || null : null,
    firstDate: t.firstDate,
    lastAirDate: t.lastAirDate,
    nextEpisodeAirDate: t.nextEpisodeAirDate,
    state: showState(t.kind, t.tmdbStatus, t.firstDate, today),
    genreIds: t.genreIds,
    runtime: t.runtime,
    posterPath: t.posterPath,
    backdropPath: t.backdropPath,
    voteAverage: t.voteAverage,
    imdbId: t.imdbId,
    collectionId: t.collectionId,
    cast: t.cast,
    originalLanguage: t.originalLanguage,
    extras: t.extras ? { ...t.extras, videos: t.extras.videos ?? [] } : null,
    providers,
    seasons: seasonViews,
  };
}
