// Following people: the list, and the check that announces their new titles.

import { and, asc, eq } from "drizzle-orm";
import type { People, PersonCredit } from "../catalog/people.ts";
import type { Databases } from "../db/open.ts";
import { followedPeople } from "../db/schema/app.ts";

/** At most this many people per person; following is a short list of favourites. */
export const MAX_FOLLOWS = 200;
/** A burst (a filmography filled in at once) announces no more than this per person and check. */
const PER_CHECK = 3;
const DAY = 86_400_000;
/** Titles that came out long ago are not news, however late TMDB adds them. */
const RECENT_DAYS = 60;

/** Following is refused; `code` says why. */
export class FollowError extends Error {
  readonly code: "too_many";
  constructor() {
    super("You follow the most people you can");
    this.code = "too_many";
  }
}

/** Real work: a role that is not "Self" (talk shows, award shows), or any job behind the camera. */
const real = (c: PersonCredit) =>
  c.departments.some((d) => d !== "Acting") ||
  c.roles.length === 0 ||
  c.roles.some((r) => !/^(self|himself|herself|themselves)\b/i.test(r));

/**
 * Follow people: a new film or series with an actor or director I follow is announced.
 * What they had when I followed them is known; each check (daily) announces what was added since,
 * if it is new: coming out, or out within the last two months.
 */
export function createFollows(o: {
  dbs: Databases;
  people: People;
  now: () => number;
  announce: (
    userId: string,
    p: { personId: number; personName: string; credit: PersonCredit },
  ) => Promise<void>;
}) {
  const app = o.dbs.appDb;

  function list(userId: string) {
    return app
      .select({
        id: followedPeople.personId,
        name: followedPeople.name,
        profilePath: followedPeople.profilePath,
        followedAt: followedPeople.followedAt,
      })
      .from(followedPeople)
      .where(eq(followedPeople.userId, userId))
      .orderBy(asc(followedPeople.name))
      .all();
  }

  const isFollowing = (userId: string, personId: number) =>
    app
      .select({ id: followedPeople.personId })
      .from(followedPeople)
      .where(and(eq(followedPeople.userId, userId), eq(followedPeople.personId, personId)))
      .get() !== undefined;

  async function follow(userId: string, personId: number) {
    if (isFollowing(userId, personId)) return list(userId);
    if (list(userId).length >= MAX_FOLLOWS) throw new FollowError();
    const p = await o.people.person(personId);
    app
      .insert(followedPeople)
      .values({
        userId,
        personId,
        name: p.name,
        profilePath: p.profilePath,
        known: p.credits.map((c) => c.key),
        followedAt: o.now(),
        checkedAt: o.now(),
      })
      .onConflictDoNothing()
      .run();
    return list(userId);
  }

  function unfollow(userId: string, personId: number) {
    app
      .delete(followedPeople)
      .where(and(eq(followedPeople.userId, userId), eq(followedPeople.personId, personId)))
      .run();
    return list(userId);
  }

  /** Looks at every followed person once (however many follow them) and announces what is new. */
  async function check(): Promise<number> {
    const rows = app.select().from(followedPeople).all();
    const byPerson = new Map<number, typeof rows>();
    for (const r of rows) byPerson.set(r.personId, [...(byPerson.get(r.personId) ?? []), r]);
    const since = new Date(o.now() - RECENT_DAYS * DAY).toISOString().slice(0, 10);
    let announced = 0;
    for (const [personId, followers] of byPerson) {
      let credits: PersonCredit[];
      let name: string;
      let profilePath: string | null;
      try {
        const p = await o.people.person(personId);
        credits = p.credits;
        name = p.name;
        profilePath = p.profilePath;
      } catch {
        // TMDB not answering: the next check tries again.
        continue;
      }
      for (const f of followers) {
        const known = new Set(f.known);
        const fresh = credits.filter(
          (c) => !known.has(c.key) && real(c) && (c.date === null || c.date >= since),
        );
        // Coming soon first, then the newest.
        fresh.sort((a, b) => (b.date ?? "9999").localeCompare(a.date ?? "9999"));
        for (const credit of fresh.slice(0, PER_CHECK)) {
          await o.announce(f.userId, { personId, personName: name, credit });
          announced++;
        }
        app
          .update(followedPeople)
          .set({ known: credits.map((c) => c.key), name, profilePath, checkedAt: o.now() })
          .where(and(eq(followedPeople.userId, f.userId), eq(followedPeople.personId, personId)))
          .run();
      }
    }
    return announced;
  }

  return { list, isFollowing, follow, unfollow, check };
}

export type Follows = ReturnType<typeof createFollows>;
