// Public links to a list, review, profile or recap, readable without an account.

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { createNames } from "../catalog/names.ts";
import type { Databases } from "../db/open.ts";
import {
  listItems,
  lists,
  opinions,
  publicLinks,
  user,
  userPreferences,
} from "../db/schema/app.ts";
import { titles } from "../db/schema/catalog.ts";
import { nextSyncSeq } from "../db/seq.ts";
import { toOpinion } from "../tracking/opinions.ts";
import type { StatsService } from "../tracking/stats.ts";
import { isoDateIn } from "../tracking/tracking.ts";

/** What a public link can point to. */
export type LinkKind = "list" | "review" | "profile" | "recap";

/** A year (`2026`) or a month (`2026-10`). */
export const PERIOD = /^(19|20|21)\d{2}(-(0[1-9]|1[0-2]))?$/;

/** A refused links call; `code` becomes the problem code of the API answer. */
export class LinksFail extends Error {
  readonly code: "not_found" | "no_review" | "bad_period";
  constructor(code: "not_found" | "no_review" | "bad_period") {
    super(code);
    this.code = code;
  }
}

/**
 * Public links (phase 6): a list, a review or a profile that anyone with the link can
 * read, without an account. Making one is always the owner's choice, and taking it back works at
 * once. A public page shows only what was shared: never the watch history behind it.
 */
export function createLinks(o: {
  dbs: Databases;
  stats: StatsService;
  languages: () => string[];
  now: () => number;
}) {
  const app = o.dbs.appDb;
  const names = createNames(o.dbs.catalogDb, o.languages);

  const live = (id: string) =>
    app
      .select()
      .from(publicLinks)
      .where(and(eq(publicLinks.id, id), isNull(publicLinks.revokedAt)))
      .get();

  function mine(userId: string, kind?: LinkKind, target?: string) {
    return app
      .select()
      .from(publicLinks)
      .where(
        and(
          eq(publicLinks.userId, userId),
          isNull(publicLinks.revokedAt),
          kind ? eq(publicLinks.kind, kind) : undefined,
          target !== undefined ? eq(publicLinks.target, target) : undefined,
        ),
      )
      .orderBy(desc(publicLinks.createdAt))
      .all();
  }

  const review = (userId: string, target: string) =>
    app
      .select()
      .from(opinions)
      .where(and(eq(opinions.userId, userId), eq(opinions.target, target)))
      .get();

  /** Makes the link, or gives the one that is already there. */
  function create(userId: string, kind: LinkKind, target = "") {
    if (kind === "list") {
      const l = app
        .select({ id: lists.id })
        .from(lists)
        .where(and(eq(lists.id, target), eq(lists.userId, userId)))
        .get();
      if (!l) throw new LinksFail("not_found");
    }
    let titleKey: string | null = null;
    if (kind === "review") {
      const r = review(userId, target);
      if (!r || r.reviewText === null) throw new LinksFail("no_review");
      titleKey = r.titleKey;
      // A link reaches further than friends, and friends can read it too.
      app
        .update(opinions)
        .set({ reviewVisibility: "link", updatedAt: o.now(), seq: nextSyncSeq(app) })
        .where(and(eq(opinions.userId, userId), eq(opinions.target, target)))
        .run();
    }
    if (kind === "profile") target = "";
    if (kind === "recap" && !PERIOD.test(target)) throw new LinksFail("bad_period");
    const existing = mine(userId, kind, target)[0];
    if (existing) return existing;
    const row = {
      id: randomBytes(16).toString("base64url"),
      userId,
      kind,
      target,
      titleKey,
      createdAt: o.now(),
      revokedAt: null,
    };
    app.insert(publicLinks).values(row).run();
    return row;
  }

  /**
   * Takes a link back. A review goes back to private: what it was before the link is not kept,
   * and taking a link back must never let more people read it than before.
   */
  function revoke(userId: string, id: string) {
    const l = live(id);
    if (!l || l.userId !== userId) throw new LinksFail("not_found");
    app.update(publicLinks).set({ revokedAt: o.now() }).where(eq(publicLinks.id, id)).run();
    if (l.kind === "review") {
      app
        .update(opinions)
        .set({ reviewVisibility: "private", updatedAt: o.now(), seq: nextSyncSeq(app) })
        .where(
          and(
            eq(opinions.userId, userId),
            eq(opinions.target, l.target),
            eq(opinions.reviewVisibility, "link"),
          ),
        )
        .run();
    }
  }

  /** Whether an image may be served for a public page: any live link will do. */
  const opens = (id: string) => live(id) !== undefined;
  /** Whose live link this is (a public page may show only that person's photo). */
  const ownerOf = (id: string) => live(id)?.userId;

  function owner(userId: string) {
    const u = app
      .select({ name: user.name, banned: user.banned, createdAt: user.createdAt })
      .from(user)
      .where(eq(user.id, userId))
      .get();
    return u && !u.banned ? u : null;
  }

  function listItemsOf(listId: string) {
    const rows = app
      .select()
      .from(listItems)
      .where(eq(listItems.listId, listId))
      .orderBy(asc(listItems.position))
      .all();
    const info = names.titleNames(rows.map((r) => r.titleKey));
    return rows.map((r) => ({
      key: r.titleKey,
      kind: r.titleKey.startsWith("movie:") ? ("movie" as const) : ("tv" as const),
      title: info.get(r.titleKey)?.title ?? r.titleKey,
      year: info.get(r.titleKey)?.year ?? null,
      posterPath: info.get(r.titleKey)?.posterPath ?? null,
    }));
  }

  function reviewView(r: typeof opinions.$inferSelect) {
    const op = toOpinion(r);
    if (!op.review) return null;
    const info = names.titleNames([r.titleKey]).get(r.titleKey);
    const backdrop = o.dbs.catalogDb
      .select({ b: titles.backdropPath })
      .from(titles)
      .where(eq(titles.key, r.titleKey))
      .get()?.b;
    return {
      titleKey: r.titleKey,
      title: info?.title ?? r.titleKey,
      year: info?.year ?? null,
      posterPath: info?.posterPath ?? null,
      backdropPath: backdrop ?? null,
      target: r.target,
      season: r.season,
      episodeNumber: r.episodeNumber,
      rating: op.rating,
      reaction: op.reaction,
      text: op.review.text,
      containsSpoilers: op.review.containsSpoilers,
      updatedAt: op.review.updatedAt,
    };
  }

  /** What a public link shows, or null for a link that does not (or no longer) work. */
  function view(id: string) {
    const l = live(id);
    if (!l) return null;
    const who = owner(l.userId);
    if (!who) return null;
    const by = { name: who.name };
    if (l.kind === "list") {
      const list = app
        .select()
        .from(lists)
        .where(and(eq(lists.id, l.target), eq(lists.userId, l.userId)))
        .get();
      if (!list) return null;
      return {
        kind: "list" as const,
        by,
        list: { name: list.name, description: list.description, items: listItemsOf(list.id) },
      };
    }
    if (l.kind === "review") {
      const r = review(l.userId, l.target);
      if (r?.reviewVisibility !== "link") return null;
      const v = reviewView(r);
      return v ? { kind: "review" as const, by, review: v } : null;
    }
    if (l.kind === "recap") {
      // Only what the story cards show: no day-by-day history, no hours of the day.
      const month = l.target.length > 4 ? l.target : null;
      const s = o.stats.forUser(l.userId, Number(l.target.slice(0, 4)), o.now(), month);
      return {
        kind: "recap" as const,
        by,
        recap: {
          period: l.target,
          totals: s.totals,
          topTitles: s.topTitles.slice(0, 3),
          topGenres: s.topGenres.slice(0, 3),
          streaks: s.streaks,
          busiestDay: s.busiestDay,
          topPeople: s.topPeople.slice(0, 4),
          ratings: s.ratings,
          first: s.first,
        },
      };
    }
    // The profile: this year in numbers, most watched, and what was shared by link.
    // "This year" as the person's own calendar has it.
    const tz = app
      .select({ tz: userPreferences.timezone })
      .from(userPreferences)
      .where(eq(userPreferences.userId, l.userId))
      .get()?.tz;
    const year = Number(isoDateIn(o.now(), tz).slice(0, 4));
    const s = o.stats.forUser(l.userId, year, o.now());
    const reviews = app
      .select()
      .from(opinions)
      .where(
        and(
          eq(opinions.userId, l.userId),
          eq(opinions.reviewVisibility, "link"),
          sql`${opinions.reviewText} is not null`,
        ),
      )
      .orderBy(desc(opinions.reviewAt))
      .limit(12)
      .all()
      .flatMap((r) => reviewView(r) ?? []);
    const listLinks = app
      .select({ id: publicLinks.id, listId: publicLinks.target })
      .from(publicLinks)
      .where(
        and(
          eq(publicLinks.userId, l.userId),
          eq(publicLinks.kind, "list"),
          isNull(publicLinks.revokedAt),
        ),
      )
      .all();
    const listNames = new Map(
      listLinks.length
        ? app
            .select({ id: lists.id, name: lists.name })
            .from(lists)
            .where(
              inArray(
                lists.id,
                listLinks.map((x) => x.listId),
              ),
            )
            .all()
            .map((x) => [x.id, x.name])
        : [],
    );
    // The showcase: four films and four series the person picked, in their order.
    const picks = app
      .select({ showcase: userPreferences.showcase })
      .from(userPreferences)
      .where(eq(userPreferences.userId, l.userId))
      .get()?.showcase ?? { movies: [], series: [] };
    const pickKeys = [...picks.movies, ...picks.series];
    const pickInfo = names.titleNames(pickKeys);
    const showcase = pickKeys.flatMap((key) => {
      const i = pickInfo.get(key);
      return i
        ? [
            {
              key,
              title: i.title,
              posterPath: i.posterPath,
              kind: key.startsWith("movie:") ? ("movie" as const) : ("tv" as const),
            },
          ]
        : [];
    });
    return {
      kind: "profile" as const,
      by,
      profile: {
        year,
        showcase,
        memberSince: Number(isoDateIn(who.createdAt.getTime(), tz).slice(0, 4)),
        totals: {
          minutes: s.totals.minutes,
          episodes: s.totals.episodes,
          films: s.totals.films,
          titles: s.totals.titles,
        },
        topTitles: s.topTitles.slice(0, 8).map((t) => ({
          key: t.titleKey,
          title: t.title,
          posterPath: t.posterPath,
          kind: t.kind,
        })),
        reviews,
        lists: listLinks.flatMap((x) => {
          const name = listNames.get(x.listId);
          return name ? [{ link: x.id, name }] : [];
        }),
      },
    };
  }

  /** Who reads: my live links, for the share controls. */
  function list(userId: string, kind?: LinkKind, target?: string) {
    return (
      mine(userId, kind, target)
        // A review made private or friends-only again has no working link.
        .filter((l) => l.kind !== "review" || review(userId, l.target)?.reviewVisibility === "link")
        .map((l) => ({
          id: l.id,
          kind: l.kind,
          target: l.target,
          createdAt: l.createdAt,
        }))
    );
  }

  /**
   * What a chat app shows for a shared link (Open Graph): a title, one line, and an image path
   * from TMDB. Only what the page itself shows; a review with spoilers keeps its text back.
   */
  function preview(id: string): LinkPreview | null {
    const v = view(id);
    if (!v) return null;
    const who = v.by.name;
    if (v.kind === "list") {
      const n = v.list.items.length;
      return {
        title: v.list.name,
        description: clip(
          v.list.description || `A list by ${who} · ${n} ${n === 1 ? "title" : "titles"}`,
        ),
        image: v.list.items.find((i) => i.posterPath)?.posterPath ?? null,
      };
    }
    if (v.kind === "review") {
      const r = v.review;
      return {
        title: `${who} on ${r.title}${r.year ? ` (${r.year})` : ""}`,
        description: r.containsSpoilers ? "This review contains spoilers." : clip(r.text),
        image: r.backdropPath ?? r.posterPath,
      };
    }
    if (v.kind === "recap") {
      const t = v.recap.totals;
      return {
        title: `${who}'s ${v.recap.period} in film and TV`,
        description: `${t.films} films and ${t.episodes} episodes`,
        image: v.recap.topTitles.find((x) => x.posterPath)?.posterPath ?? null,
      };
    }
    const t = v.profile.totals;
    return {
      title: who,
      description: `${t.films} films and ${t.episodes} episodes in ${v.profile.year}`,
      image:
        [...v.profile.showcase, ...v.profile.topTitles].find((x) => x.posterPath)?.posterPath ??
        null,
    };
  }

  return { create, revoke, view, list, opens, ownerOf, preview };
}

export type Links = ReturnType<typeof createLinks>;

/** The text and image a shared link shows in a preview. */
export interface LinkPreview {
  title: string;
  description: string;
  /** A TMDB image path ("/abc.jpg"), served through our image cache with the link. */
  image: string | null;
}

/** One line for a preview: whitespace folded, at most 200 characters. */
function clip(text: string) {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length > 200 ? `${s.slice(0, 199).trimEnd()}…` : s;
}
