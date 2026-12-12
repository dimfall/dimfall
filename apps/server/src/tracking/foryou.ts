// The For you rails on Discover, built from TMDB recommendations.

import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Browse, ListItem } from "../catalog/browse.ts";
import { createNames } from "../catalog/names.ts";
import type { Databases } from "../db/open.ts";
import { opinions, userTitles, watchEvents } from "../db/schema/app.ts";

const SEEDS = 3;
const PER_RAIL = 12;
const MIN_RAIL = 2;
/** 4 stars or more. */
const LIKED = 8;

/** One rail: the title it is based on and its recommended titles. */
export interface Rail {
  because: { key: string; title: string };
  items: ListItem[];
}

/**
 * "Because you watched X" (Trakt's recommendations): TMDB's recommendations for titles I liked, or
 * failing that watched lately, without anything I already have. A title appears under the first
 * rail that has it.
 */
export function createForYou(o: { dbs: Databases; browse: Browse; languages: () => string[] }) {
  const app = o.dbs.appDb;
  const names = createNames(o.dbs.catalogDb, o.languages);

  /** Titles to build rails from: liked ones first (newest rating first), then recent viewings. */
  function seeds(userId: string): string[] {
    const out: string[] = [];
    const add = (k: string) => {
      if (!out.includes(k)) out.push(k);
    };
    const likedRows = app
      .select({ key: opinions.titleKey, target: opinions.target, halves: opinions.ratingHalves })
      .from(opinions)
      .where(and(eq(opinions.userId, userId), isNotNull(opinions.ratingHalves)))
      .orderBy(desc(opinions.ratingAt))
      .all();
    for (const r of likedRows) if ((r.halves ?? 0) >= LIKED) add(r.key);
    if (out.length < SEEDS) {
      const recent = app
        .select({ key: watchEvents.titleKey })
        .from(watchEvents)
        .where(
          and(
            eq(watchEvents.userId, userId),
            isNull(watchEvents.deletedAt),
            isNotNull(watchEvents.watchedAt),
          ),
        )
        .orderBy(desc(watchEvents.watchedAt))
        .limit(60)
        .all();
      for (const r of recent) add(r.key);
    }
    return out.slice(0, SEEDS * 3);
  }

  async function forUser(userId: string): Promise<{ rails: Rail[] }> {
    const picks = seeds(userId);
    if (picks.length === 0) return { rails: [] };

    const have = new Set<string>([
      ...app
        .select({ key: userTitles.titleKey })
        .from(userTitles)
        .where(and(eq(userTitles.userId, userId), isNull(userTitles.deletedAt)))
        .all()
        .map((r) => r.key),
      // One row per title, not per viewing: the index on (user, title) answers it.
      ...app
        .selectDistinct({ key: watchEvents.titleKey })
        .from(watchEvents)
        .where(and(eq(watchEvents.userId, userId), isNull(watchEvents.deletedAt)))
        .all()
        .map((r) => r.key),
    ]);
    const info = names.titleNames(picks);
    const rails: Rail[] = [];
    const shown = new Set<string>();
    for (const key of picks) {
      if (rails.length >= SEEDS) break;
      const [kind, id] = key.split(":") as ["movie" | "tv", string];
      let recs: ListItem[];
      try {
        recs = await o.browse.recommendations(kind, Number(id));
      } catch {
        // One seed TMDB cannot answer for does not spoil the others.
        continue;
      }
      const items = recs.filter((r) => !have.has(r.key) && !shown.has(r.key)).slice(0, PER_RAIL);
      if (items.length < MIN_RAIL) continue;
      for (const r of items) shown.add(r.key);
      rails.push({ because: { key, title: info.get(key)?.title ?? key }, items });
    }
    return { rails };
  }

  return { forUser };
}

export type ForYou = ReturnType<typeof createForYou>;
