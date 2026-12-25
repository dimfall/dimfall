import {
  decodeCursor,
  encodeCursor,
  isHalfStar,
  opinionTargetSchema,
  REACTIONS,
  type ShowState,
  titleKeySchema,
  UUID_V7,
} from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { inArray } from "drizzle-orm";
import { createNames } from "../../catalog/names.ts";
import { TmdbAuthError, TmdbError } from "../../catalog/tmdb.ts";
import { episodes } from "../../db/schema/catalog.ts";
import type { Opinion } from "../../tracking/opinions.ts";
import {
  FILM_STATUSES,
  isValidTimeZone,
  SERIES_STATUSES,
  TrackingError,
} from "../../tracking/tracking.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** The tracker core: watch events, sync, Up Next, the library, preferences and opinions. */

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, ...json(schema) } });

const ALL_STATUSES = [...new Set([...SERIES_STATUSES, ...FILM_STATUSES])] as [string, ...string[]];

const newEvent = z.object({
  id: z.string().regex(UUID_V7, "A UUIDv7 made by the client"),
  titleKey: titleKeySchema,
  episodeId: z.number().int().positive().nullable(),
  /** ISO 8601 in UTC; null when the date is unknown ("I don't remember"). */
  watchedAt: z.iso.datetime({ offset: true }).nullable(),
  precision: z.enum(["exact", "day", "unknown"]),
  /** Where it came from: typed in by hand (the default), or an import such as `import:trakt`. */
  source: z
    .string()
    .regex(/^(manual|import:[a-z0-9-]{1,24})$/)
    .optional(),
  /**
   * Imports only: the ID an earlier version of the app gave this viewing. When I already have it,
   * or deleted it, the viewing counts as existing or deleted, so a second run adds nothing twice.
   */
  legacyId: z.string().regex(UUID_V7).optional(),
});

const auth = { 401: problemResponse("Not signed in") };

const opinionSchema = z.object({
  target: z.string(),
  titleKey: z.string(),
  /** Half stars, 0.5 to 5; null when not rated (or cleared). */
  rating: z.number().nullable(),
  reaction: z.enum(REACTIONS).nullable(),
  /** Episodes: the character of the episode I voted for, by the actor's TMDB person ID. */
  character: z.number().int().nullable(),
  review: z
    .object({
      text: z.string(),
      containsSpoilers: z.boolean(),
      visibility: z.enum(["private", "friends", "link"]),
      createdAt: z.string(),
      updatedAt: z.string(),
    })
    .nullable(),
  updatedAt: z.string(),
});

const characterVotesRoute = createRoute({
  method: "get",
  path: "/episodes/{id}/character-votes",
  tags: ["tracking"],
  summary: "How everyone here voted for the character of an episode (counts, once I voted)",
  request: { params: z.object({ id: z.coerce.number().int().positive() }) },
  responses: {
    200: {
      description: "My pick, the number of votes, and per character the count once I voted",
      ...json(
        z.object({
          mine: z.number().int().nullable(),
          total: z.number().int(),
          votes: z.array(z.object({ personId: z.number().int(), votes: z.number().int() })),
        }),
      ),
    },
    ...auth,
  },
});

const titleStateSchema = z.object({
  titleKey: z.string(),
  status: z.string().nullable(),
  manualStatus: z.string().nullable(),
  includeSpecials: z.boolean(),
  watchedCount: z.number(),
  airedCount: z.number(),
  totalCount: z.number(),
  nextEpisodeId: z.number().nullable(),
  lastViewingAt: z.string().nullable(),
  /** Per episode (`episode:<id>`) or film (its key): viewings, last date, and the event IDs. */
  items: z.record(
    z.string(),
    z.object({
      count: z.number(),
      lastWatchedAt: z.string().nullable(),
      eventIds: z.array(z.string()),
      /** Each viewing with its date, oldest first (absent in a client's own estimate). */
      viewings: z
        .array(
          z.object({
            watchedAt: z.string().nullable(),
            precision: z.enum(["exact", "day", "unknown"]),
          }),
        )
        .optional(),
    }),
  ),
  /** My ratings, reactions and reviews for the title, its seasons and episodes, by target. */
  opinions: z.record(z.string(), opinionSchema),
});

const setOpinionRoute = createRoute({
  method: "patch",
  path: "/opinions/{target}",
  tags: ["tracking"],
  summary: "Rate, react to or review a film, series, season or episode (null clears a field)",
  request: {
    params: z.object({ target: opinionTargetSchema }),
    ...body(
      z
        .object({
          titleKey: titleKeySchema,
          /** When the person made the change (device clock); the newest change wins per field. */
          at: z.iso.datetime({ offset: true }),
          /** The device clock when sending, so the server can take out its offset. */
          sentAt: z.iso.datetime({ offset: true }).optional(),
          rating: z.number().refine(isHalfStar, "Half stars from 0.5 to 5").nullable().optional(),
          reaction: z.enum(REACTIONS).nullable().optional(),
          /** Episodes only: who stood out, by TMDB person ID, from the series' cast. */
          character: z.number().int().positive().nullable().optional(),
          review: z
            .object({
              text: z.string().trim().min(1).max(10_000),
              containsSpoilers: z.boolean(),
              /** Who may read it: only me (the default) or my friends too. */
              visibility: z.enum(["private", "friends"]).optional(),
            })
            .nullable()
            .optional(),
        })
        .refine(
          (b) =>
            b.rating !== undefined ||
            b.reaction !== undefined ||
            b.review !== undefined ||
            b.character !== undefined,
          "Change at least one of rating, reaction, review or character",
        ),
    ),
  },
  responses: {
    200: { description: "The opinion after the change", ...json(opinionSchema) },
    ...auth,
    404: problemResponse("No such title, season or episode"),
    422: problemResponse("The change does not fit the target"),
    502: problemResponse("TMDB could not be reached"),
    503: problemResponse("No usable TMDB key"),
  },
});

const libraryItem = z.object({
  key: z.string(),
  kind: z.enum(["movie", "tv"]),
  title: z.string(),
  year: z.number().nullable(),
  posterPath: z.string().nullable(),
  status: z.string().nullable(),
  watchedCount: z.number(),
  airedCount: z.number(),
  totalCount: z.number(),
  lastViewingAt: z.string().nullable(),
  addedAt: z.string(),
});

const nextEpisode = z.object({
  id: z.number(),
  season: z.number(),
  number: z.number(),
  name: z.string(),
  airDate: z.string().nullable(),
  runtime: z.number().nullable(),
  stillPath: z.string().nullable(),
});

const showStateSchema = z.enum(["returning", "ended", "cancelled", "upcoming", "released"]);

const upNextItem = z.object({
  key: z.string(),
  title: z.string(),
  posterPath: z.string().nullable(),
  /** The series' wide artwork, for the "continue watching" hero. */
  backdropPath: z.string().nullable(),
  watchedCount: z.number(),
  airedCount: z.number(),
  lastViewingAt: z.string().nullable(),
  /** Whether the show is returning, ended or cancelled. */
  state: showStateSchema,
  /** Aired, unwatched episodes left in the next episode's season, counting the next one. */
  seasonLeft: z.number(),
  /** Every episode of the next episode's season has aired. */
  seasonComplete: z.boolean(),
  next: nextEpisode,
});

const startWatchingItem = z.object({
  key: z.string(),
  title: z.string(),
  posterPath: z.string().nullable(),
  state: showStateSchema,
  /** The first episode aired in the last 30 days. */
  premiered: z.boolean(),
  next: nextEpisode,
});

const newEpisodesItem = z.object({
  key: z.string(),
  title: z.string(),
  posterPath: z.string().nullable(),
  state: showStateSchema,
  episodes: z.array(nextEpisode),
});

const prefsSchema = z.object({
  spoilerShield: z.boolean(),
  country: z.string().nullable(),
  timezone: z.string().nullable(),
  stoppedAfterMonths: z.number(),
  /** TMDB provider IDs of the streaming services I have. */
  services: z.array(z.number()),
  /** Whether the welcome step (pick what you watch) was finished or skipped. */
  onboarded: z.boolean(),
  /** Public instance: whether someone typing my exact e-mail address can send me a friend request. */
  findableByEmail: z.boolean(),
  /** Whether friends see what I watched lately in their feed (off until I choose). */
  shareActivity: z.boolean(),
  /** Whether switching to me on a shared device asks for a PIN. */
  hasSwitchPin: z.boolean(),
  /** The profile showcase: up to four films and four series, in order. */
  showcase: z.object({ movies: z.array(z.string()), series: z.array(z.string()) }),
});

const SHOWCASE = 4;

const addRoute = createRoute({
  method: "post",
  path: "/events",
  tags: ["tracking"],
  summary: "Record viewings (idempotent on the client IDs)",
  request: body(
    z.object({
      events: z.array(newEvent).min(1).max(1000),
      /** Friends I watched these with: each gets a request to approve. */
      with: z.array(z.string().max(64)).max(10).optional(),
      /**
       * Also mark these as played on every media server I am linked to (an import I chose to
       * send; self-hosted). What is played there already is left alone (ADR 0007).
       */
      markOnServers: z.boolean().optional(),
    }),
  ),
  responses: {
    200: {
      description: "What was stored, what was already there, and what was refused",
      ...json(
        z.object({
          created: z.array(z.string()),
          existing: z.array(z.string()),
          rejected: z.array(z.object({ id: z.string(), code: z.string() })),
        }),
      ),
    },
    ...auth,
    502: problemResponse("TMDB could not be reached"),
    503: problemResponse("No usable TMDB key"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/events",
  tags: ["tracking"],
  summary: "Undo or remove viewings by their IDs",
  request: body(z.object({ ids: z.array(z.string().max(64)).min(1).max(1000) })),
  responses: {
    200: { description: "Removed", ...json(z.object({ deleted: z.array(z.string()) })) },
    ...auth,
  },
});

const restoreRoute = createRoute({
  method: "post",
  path: "/events/restore",
  tags: ["tracking"],
  summary: "Undo a removal: viewings I removed come back as they were",
  request: body(z.object({ ids: z.array(z.string().max(64)).min(1).max(1000) })),
  responses: {
    200: { description: "Back", ...json(z.object({ restored: z.array(z.string()) })) },
    ...auth,
  },
});

const stateRoute = createRoute({
  method: "get",
  path: "/library/titles/{key}",
  tags: ["tracking"],
  summary: "My state for one title: status, progress and viewings per episode",
  request: { params: z.object({ key: titleKeySchema }) },
  responses: { 200: { description: "State", ...json(titleStateSchema) }, ...auth },
});

const setRoute = createRoute({
  method: "patch",
  path: "/library/titles/{key}",
  tags: ["tracking"],
  summary: "Set a status (want to watch, paused, …; null clears it) or per-title options",
  request: {
    params: z.object({ key: titleKeySchema }),
    ...body(
      z.object({
        status: z.enum(ALL_STATUSES).nullable().optional(),
        includeSpecials: z.boolean().optional(),
      }),
    ),
  },
  responses: {
    200: { description: "State", ...json(titleStateSchema) },
    ...auth,
    404: problemResponse("No such title"),
    422: problemResponse("That status does not fit this title"),
  },
});

const libraryRoute = createRoute({
  method: "get",
  path: "/library/titles",
  tags: ["tracking"],
  summary: "My titles: everything I track (personal lists are small, so this is not paged)",
  request: {
    query: z.object({
      kind: z.enum(["all", "movie", "tv"]).default("all"),
      sort: z.enum(["status", "watched", "added", "az"]).default("status"),
    }),
  },
  responses: {
    200: { description: "Titles", ...json(z.object({ items: z.array(libraryItem) })) },
    ...auth,
  },
});

const upNextRoute = createRoute({
  method: "get",
  path: "/up-next",
  tags: ["tracking"],
  summary: "Up Next: continue watching, new episodes since my last visit, and series to start",
  responses: {
    200: {
      description: "Up Next",
      ...json(
        z.object({
          /** The next episode of each series I am watching. */
          items: z.array(upNextItem),
          /** Wanted series I have not started, just-premiered ones first. */
          startWatching: z.array(startWatchingItem),
          /** Episodes aired since my last visit, by series; each can be marked or dismissed. */
          newEpisodes: z.array(newEpisodesItem),
        }),
      ),
    },
    ...auth,
  },
});

const seenRoute = createRoute({
  method: "post",
  path: "/up-next/seen",
  tags: ["tracking"],
  summary: "I visited Up Next: from now on only later episodes are new",
  responses: { 200: { description: "Seen", ...json(z.object({ seenAt: z.string() })) }, ...auth },
});

const dismissRoute = createRoute({
  method: "post",
  path: "/new-episodes/{id}/dismiss",
  tags: ["tracking"],
  summary: "Dismiss a new episode from Up Next",
  request: { params: z.object({ id: z.coerce.number().int().positive() }) },
  responses: {
    200: { description: "Dismissed", ...json(z.object({ dismissed: z.array(z.number()) })) },
    ...auth,
  },
});

const undismissRoute = createRoute({
  method: "delete",
  path: "/new-episodes/{id}/dismiss",
  tags: ["tracking"],
  summary: "Undo a dismissal: the new episode is back in Up Next",
  request: { params: z.object({ id: z.coerce.number().int().positive() }) },
  responses: { 204: { description: "Back" }, ...auth },
});

const syncRoute = createRoute({
  method: "get",
  path: "/sync",
  tags: ["tracking"],
  summary: "Changes since the cursor, for offline clients",
  request: {
    query: z.object({
      cursor: z.string().max(400).optional(),
      /** Only where the server is now: no rows, just the cursor to follow from. */
      head: z.enum(["true", "false"]).optional(),
    }),
  },
  responses: {
    200: {
      description: "Changed rows; ask again with nextCursor while `more` is true",
      ...json(
        z.object({
          events: z.array(
            z.object({
              id: z.string(),
              titleKey: z.string(),
              episodeId: z.number().nullable(),
              watchedAt: z.string().nullable(),
              precision: z.string(),
              deleted: z.boolean(),
              updatedAt: z.string(),
            }),
          ),
          titles: z.array(
            z.object({
              titleKey: z.string(),
              kind: z.enum(["movie", "tv"]),
              status: z.string().nullable(),
              manualStatus: z.string().nullable(),
              includeSpecials: z.boolean(),
              watchedCount: z.number(),
              airedCount: z.number(),
              totalCount: z.number(),
              nextEpisodeId: z.number().nullable(),
              lastViewingAt: z.string().nullable(),
              deleted: z.boolean(),
              updatedAt: z.string(),
            }),
          ),
          opinions: z.array(opinionSchema),
          /** Present when the preferences changed since the cursor. */
          preferences: prefsSchema.nullable(),
          nextCursor: z.string(),
          more: z.boolean(),
        }),
      ),
    },
    ...auth,
    422: problemResponse("Bad cursor"),
  },
});

const prefsRoute = createRoute({
  method: "get",
  path: "/me/preferences",
  tags: ["tracking"],
  summary: "My preferences",
  responses: { 200: { description: "Preferences", ...json(prefsSchema) }, ...auth },
});

const setPrefsRoute = createRoute({
  method: "patch",
  path: "/me/preferences",
  tags: ["tracking"],
  summary: "Change my preferences",
  request: body(
    z.object({
      spoilerShield: z.boolean().optional(),
      country: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .nullable()
        .optional(),
      timezone: z
        .string()
        .max(64)
        .refine(isValidTimeZone, "Unknown time zone")
        .nullable()
        .optional(),
      stoppedAfterMonths: z.number().int().min(0).max(60).optional(),
      services: z.array(z.number().int().positive()).max(60).optional(),
      onboarded: z.boolean().optional(),
      findableByEmail: z.boolean().optional(),
      shareActivity: z.boolean().optional(),
      showcase: z
        .object({
          movies: z
            .array(titleKeySchema.refine((k) => k.startsWith("movie:"), "A film"))
            .max(SHOWCASE)
            .refine((a) => new Set(a).size === a.length, "Each once"),
          series: z
            .array(titleKeySchema.refine((k) => k.startsWith("tv:"), "A series"))
            .max(SHOWCASE)
            .refine((a) => new Set(a).size === a.length, "Each once"),
        })
        .optional(),
    }),
  ),
  responses: { 200: { description: "Preferences", ...json(prefsSchema) }, ...auth },
});

/** Change sequences per stream: events, titles, preferences, opinions (never clock times). */
const syncCursor = z.object({
  e: z.number().int().min(0),
  u: z.number().int().min(0),
  p: z.number().int().min(0),
  // Cursors from before opinions existed have no `o`.
  o: z.number().int().min(0).default(0),
});

const opinionDto = (op: Opinion) => ({
  ...op,
  review: op.review
    ? {
        ...op.review,
        createdAt: iso(op.review.createdAt) as string,
        updatedAt: iso(op.review.updatedAt) as string,
      }
    : null,
  updatedAt: iso(op.updatedAt) as string,
});

export function trackingRoutes(r: Router, deps: Deps) {
  const need = () => {
    if (!deps.tracking)
      throw new ApiError(503, "tracking_unavailable", "Tracking is not available");
    return deps.tracking;
  };
  const cat = () => deps.dbs.catalogDb;
  const languages = () => [...(deps.catalog?.languages() ?? []), "en-US"];

  const names = () => createNames(cat(), languages);
  const namesOf = (keys: string[]) => names().titleNames(keys);

  const stateDto = (
    userId: string,
    s: ReturnType<NonNullable<Deps["tracking"]>["titleState"]>,
  ) => ({
    ...s,
    opinions: Object.fromEntries(
      Object.entries(need().opinions.forTitle(userId, s.titleKey)).map(([k, v]) => [
        k,
        opinionDto(v),
      ]),
    ),
    lastViewingAt: iso(s.lastViewingAt),
    items: Object.fromEntries(
      Object.entries(s.items).map(([k, v]) => [
        k,
        {
          ...v,
          lastWatchedAt: iso(v.lastWatchedAt),
          viewings: v.viewings.map((x) => ({
            watchedAt: iso(x.watchedAt),
            precision: x.precision as "exact" | "day" | "unknown",
          })),
        },
      ]),
    ),
  });

  r.openapi(addRoute, async (c) => {
    const { user } = requireUser(c);
    const { events, with: friends, markOnServers } = c.req.valid("json");
    try {
      const parsed = events.map((e) => ({
        ...e,
        watchedAt: e.watchedAt === null ? null : Date.parse(e.watchedAt),
      }));
      const result = await need().addEvents(user.id, parsed);
      if (friends?.length || markOnServers) {
        // Only viewings that are now mine, new or already there, and as they are stored: a resent
        // ID comes with whatever the request says, and that is never used. A queued retry asks
        // nobody twice, and an import run again still sends what is missing.
        const byId = new Map(parsed.map((e) => [e.id, e]));
        const wanted = [...new Set([...result.created, ...result.existing])].flatMap((id) => {
          const e = byId.get(id);
          return e?.legacyId && e.legacyId !== id ? [id, e.legacyId] : [id];
        });
        const mine = need().storedEvents(user.id, wanted);
        if (friends?.length) deps.social?.afterMark(user.id, mine, friends);
        if (markOnServers) {
          deps.media?.markOnServers(
            user.id,
            mine.map((e) => ({ titleKey: e.titleKey, episodeId: e.episodeId })),
          );
        }
      }
      return c.json(result, 200);
    } catch (e) {
      if (e instanceof TmdbAuthError)
        throw new ApiError(503, "tmdb_key_unusable", "Metadata is unavailable");
      if (e instanceof TmdbError)
        throw new ApiError(502, "metadata_unavailable", "TMDB could not be reached");
      throw e;
    }
  });

  r.openapi(deleteRoute, (c) => {
    const { user } = requireUser(c);
    const { ids } = c.req.valid("json");
    const result = need().deleteEvents(user.id, ids);
    // Nobody is left with a request for a viewing that is gone.
    deps.social?.afterUnmark(user.id, ids);
    return c.json(result, 200);
  });

  r.openapi(restoreRoute, (c) => {
    const { user } = requireUser(c);
    const result = need().restoreEvents(user.id, c.req.valid("json").ids);
    deps.social?.afterRestore(user.id, need().storedEvents(user.id, result.restored));
    return c.json(result, 200);
  });

  r.openapi(stateRoute, (c) => {
    const { user } = requireUser(c);
    return c.json(stateDto(user.id, need().titleState(user.id, c.req.valid("param").key)), 200);
  });

  r.openapi(setRoute, async (c) => {
    const { user } = requireUser(c);
    try {
      const s = await need().setLibrary(user.id, c.req.valid("param").key, c.req.valid("json"));
      return c.json(stateDto(user.id, s), 200);
    } catch (e) {
      if (e instanceof TrackingError) {
        throw new ApiError(e.code === "title_not_found" ? 404 : 422, e.code, e.message);
      }
      if (e instanceof TmdbError && e.status === 404)
        throw new ApiError(404, "title_not_found", "No such title");
      throw e;
    }
  });

  const STATUS_ORDER = [
    "watching",
    "up_to_date",
    "want",
    "paused",
    "stopped",
    "completed",
    "watched",
  ];

  r.openapi(libraryRoute, (c) => {
    const { user } = requireUser(c);
    const { kind, sort } = c.req.valid("query");
    const rows = need()
      .libraryRows(user.id)
      .filter((x) => x.status !== null && (kind === "all" || x.kind === kind));
    const names = namesOf(rows.map((x) => x.titleKey));
    const items = rows.map((x) => {
      const n = names.get(x.titleKey);
      return {
        key: x.titleKey,
        kind: x.kind,
        title: n?.title ?? x.titleKey,
        year: n?.year ?? null,
        posterPath: n?.posterPath ?? null,
        status: x.status,
        watchedCount: x.watchedCount,
        airedCount: x.airedCount,
        totalCount: x.totalCount,
        lastViewingAt: iso(x.lastViewingAt),
        addedAt: iso(x.addedAt) as string,
        _last: x.lastViewingAt ?? 0,
        _added: x.addedAt,
      };
    });
    const recent = (a: (typeof items)[number], b: (typeof items)[number]) =>
      b._last - a._last || b._added - a._added;
    if (sort === "status") {
      items.sort(
        (a, b) =>
          STATUS_ORDER.indexOf(a.status ?? "") - STATUS_ORDER.indexOf(b.status ?? "") ||
          recent(a, b),
      );
    } else if (sort === "watched") items.sort(recent);
    else if (sort === "added") items.sort((a, b) => b._added - a._added);
    else items.sort((a, b) => a.title.localeCompare(b.title));
    return c.json({ items: items.map(({ _last, _added, ...rest }) => rest) }, 200);
  });

  /** The episodes of a whole answer as the screens need them: numbers, name, date, runtime, still. */
  function episodeDtos(ids: number[]) {
    const unique = [...new Set(ids)];
    const rows: (typeof episodes.$inferSelect)[] = [];
    for (let i = 0; i < unique.length; i += 400) {
      rows.push(
        ...cat()
          .select()
          .from(episodes)
          .where(inArray(episodes.id, unique.slice(i, i + 400)))
          .all(),
      );
    }
    const texts = names().episodeNames(unique);
    return new Map(
      rows.map((e) => [
        e.id,
        {
          id: e.id,
          season: e.season,
          number: e.number,
          name: texts.get(e.id) ?? `Episode ${e.number}`,
          airDate: e.airDate,
          runtime: e.runtime,
          stillPath: e.stillPath,
        },
      ]),
    );
  }

  r.openapi(upNextRoute, (c) => {
    const { user } = requireUser(c);
    const tracking = need();
    const list = tracking.upNext(user.id);
    const start = tracking.startWatching(user.id);
    const fresh = tracking.newEpisodes(user.id);
    const names = namesOf([...list, ...start, ...fresh].map((x) => x.titleKey));
    const extras = tracking.upNextExtras(user.id, list);
    const head = (key: string) => {
      const n = names.get(key);
      return {
        key,
        title: n?.title ?? key,
        posterPath: n?.posterPath ?? null,
        backdropPath: n?.backdropPath ?? null,
      };
    };
    const dtos = episodeDtos([
      ...list.flatMap((x) => (x.nextEpisodeId === null ? [] : [x.nextEpisodeId])),
      ...start.flatMap((x) => (x.nextEpisodeId === null ? [] : [x.nextEpisodeId])),
      ...fresh.flatMap((x) => x.episodes.map((e) => e.id)),
    ]);
    const items = list.flatMap((x) => {
      const next = x.nextEpisodeId === null ? null : (dtos.get(x.nextEpisodeId) ?? null);
      const extra = extras.get(x.titleKey);
      if (!next || !extra) return [];
      return [
        {
          ...head(x.titleKey),
          watchedCount: x.watchedCount,
          airedCount: x.airedCount,
          lastViewingAt: iso(x.lastViewingAt),
          state: extra.state as ShowState,
          seasonLeft: extra.seasonLeft,
          seasonComplete: extra.seasonComplete,
          next,
        },
      ];
    });
    const startWatching = start.flatMap((x) => {
      const next = x.nextEpisodeId === null ? null : (dtos.get(x.nextEpisodeId) ?? null);
      return next ? [{ ...head(x.titleKey), state: x.state, premiered: x.premiered, next }] : [];
    });
    const newEpisodes = fresh.map((x) => ({
      ...head(x.titleKey),
      state: x.state,
      episodes: x.episodes.flatMap((e) => {
        const d = dtos.get(e.id);
        return d ? [d] : [];
      }),
    }));
    return c.json({ items, startWatching, newEpisodes }, 200);
  });

  r.openapi(seenRoute, (c) => {
    const { user } = requireUser(c);
    return c.json({ seenAt: iso(need().markNewSeen(user.id)) as string }, 200);
  });

  r.openapi(dismissRoute, (c) => {
    const { user } = requireUser(c);
    const id = c.req.valid("param").id;
    return c.json({ dismissed: need().dismissNewEpisodes(user.id, [id]) }, 200);
  });

  r.openapi(undismissRoute, (c) => {
    const { user } = requireUser(c);
    need().undismissNewEpisode(user.id, c.req.valid("param").id);
    return c.body(null, 204);
  });

  const _episodeName = (id: number) => names().episodeName(id);

  const prefsDto = (p: ReturnType<NonNullable<Deps["tracking"]>["prefs"]>) => ({
    spoilerShield: p.spoilerShield,
    country: p.country,
    timezone: p.timezone,
    stoppedAfterMonths: p.stoppedAfterMonths,
    services: p.services,
    onboarded: p.onboardedAt !== null,
    findableByEmail: p.findableByEmail,
    shareActivity: p.shareActivity,
    hasSwitchPin: p.switchPinHash !== null,
    showcase: p.showcase,
  });

  r.openapi(syncRoute, (c) => {
    const { user } = requireUser(c);
    const { cursor: raw, head } = c.req.valid("query");
    if (head === "true") {
      const cursor = need().syncHead();
      return c.json(
        {
          events: [],
          titles: [],
          opinions: [],
          preferences: null,
          nextCursor: encodeCursor(cursor),
          more: false,
        },
        200,
      );
    }
    const after = raw ? decodeCursor(raw, syncCursor) : { e: 0, u: 0, p: 0, o: 0 };
    if (!after) throw new ApiError(422, "invalid_cursor", "The cursor is not valid");
    const r2 = need().changesSince(user.id, after);
    return c.json(
      {
        events: r2.events.map((e) => ({
          id: e.id,
          titleKey: e.titleKey,
          episodeId: e.episodeId,
          watchedAt: iso(e.watchedAt),
          precision: e.precision,
          deleted: e.deletedAt !== null,
          updatedAt: iso(e.updatedAt) as string,
        })),
        titles: r2.titles.map((t) => ({
          titleKey: t.titleKey,
          kind: t.kind,
          status: t.status,
          manualStatus: t.manualStatus,
          includeSpecials: t.includeSpecials,
          watchedCount: t.watchedCount,
          airedCount: t.airedCount,
          totalCount: t.totalCount,
          nextEpisodeId: t.nextEpisodeId,
          lastViewingAt: iso(t.lastViewingAt),
          deleted: t.deletedAt !== null,
          updatedAt: iso(t.updatedAt) as string,
        })),
        opinions: r2.opinions.map(opinionDto),
        preferences: r2.preferences ? prefsDto(r2.preferences) : null,
        nextCursor: encodeCursor(r2.cursor),
        more: r2.more,
      },
      200,
    );
  });

  r.openapi(characterVotesRoute, (c) => {
    const { user } = requireUser(c);
    const target = `episode:${c.req.valid("param").id}` as const;
    return c.json(need().opinions.characterVotes(user.id, target), 200);
  });

  r.openapi(setOpinionRoute, async (c) => {
    const { user } = requireUser(c);
    const { titleKey, at, sentAt, ...fields } = c.req.valid("json");
    try {
      const op = await need().opinions.set(user.id, c.req.valid("param").target, {
        titleKey,
        at: Date.parse(at),
        sentAt: sentAt === undefined ? undefined : Date.parse(sentAt),
        ...fields,
      });
      return c.json(opinionDto(op), 200);
    } catch (e) {
      if (e instanceof TrackingError) {
        throw new ApiError(e.code === "target_not_found" ? 404 : 422, e.code, e.message);
      }
      if (e instanceof TmdbError && e.status === 404)
        throw new ApiError(404, "target_not_found", "No such title");
      if (e instanceof TmdbAuthError)
        throw new ApiError(503, "tmdb_key_unusable", "Metadata is unavailable");
      if (e instanceof TmdbError)
        throw new ApiError(502, "metadata_unavailable", "TMDB could not be reached");
      throw e;
    }
  });

  r.openapi(prefsRoute, (c) => {
    const { user } = requireUser(c);
    return c.json(prefsDto(need().prefs(user.id)), 200);
  });

  r.openapi(setPrefsRoute, (c) => {
    const { user } = requireUser(c);
    return c.json(prefsDto(need().setPreferences(user.id, c.req.valid("json"))), 200);
  });
}
