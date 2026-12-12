// Finds TMDB episode ids for the episodes an import names.

import {
  type EpisodeAsk,
  type KnownEpisode,
  matchEpisodes,
  type TitleKey,
  type TmdbEpisode,
} from "@dimfall/core";
import { eq, inArray } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { episodes, episodeTexts } from "../db/schema/catalog.ts";
import type { Catalog } from "./catalog.ts";

/**
 * The TMDB episodes for an import's questions about one series (by season and number, or by
 * name): the series is fetched when the catalog does not have it, then matched in `core`.
 */
export async function findImportEpisodes(
  db: NodeSQLiteDatabase,
  catalog: Catalog,
  key: TitleKey,
  asks: EpisodeAsk[],
): Promise<(number | null)[]> {
  if (!(await catalog.ensure(key))) return asks.map(() => null);
  const rows = db
    .select({ id: episodes.id, season: episodes.season, number: episodes.number })
    .from(episodes)
    .where(eq(episodes.titleKey, key))
    .all();
  const names = new Map<number, string[]>();
  // Names only when a question needs one: most exports give numbers.
  if (asks.some((a) => a.number === undefined && a.name)) {
    const ids = rows.map((r) => r.id);
    for (let i = 0; i < ids.length; i += 500) {
      for (const t of db
        .select({ id: episodeTexts.episodeId, name: episodeTexts.name })
        .from(episodeTexts)
        .where(inArray(episodeTexts.episodeId, ids.slice(i, i + 500)))
        .all()) {
        if (t.name) names.set(t.id, [...(names.get(t.id) ?? []), t.name]);
      }
    }
  }
  const known: KnownEpisode[] = rows.map((r) => ({ ...r, names: names.get(r.id) ?? [] }));
  return matchEpisodes(asks, known);
}

/**
 * A series' TMDB episodes with their air days, for the matching of episodes a server numbers
 * differently (`rematchEpisode`); names for every season (specials and numbering disputes are settled by name).
 */
export async function tmdbEpisodes(
  db: NodeSQLiteDatabase,
  catalog: Catalog,
  key: TitleKey,
): Promise<TmdbEpisode[]> {
  if (!(await catalog.ensure(key))) return [];
  const rows = db
    .select({
      id: episodes.id,
      season: episodes.season,
      number: episodes.number,
      airDate: episodes.airDate,
    })
    .from(episodes)
    .where(eq(episodes.titleKey, key))
    .all();
  const names = new Map<number, string[]>();
  const allIds = rows.map((r) => r.id);
  for (let i = 0; i < allIds.length; i += 500) {
    for (const t of db
      .select({ id: episodeTexts.episodeId, name: episodeTexts.name })
      .from(episodeTexts)
      .where(inArray(episodeTexts.episodeId, allIds.slice(i, i + 500)))
      .all()) {
      if (t.name) names.set(t.id, [...(names.get(t.id) ?? []), t.name]);
    }
  }
  return rows.map((r) => ({ ...r, names: names.get(r.id) ?? [] }));
}
