import { MOODS } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";

/** "On my server": choosing from what is on a person's own media server. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };

const mood = z.enum(MOODS).openapi("MyServerMood");

const filters = z.object({
  type: z.enum(["all", "movie", "tv"]).default("all"),
  mood: mood.optional(),
  /** A film's length or one episode's. Titles of unknown length are left out while set. */
  maxMinutes: z.coerce.number().int().min(1).max(1000).optional(),
});

const listQuery = filters.extend({
  sort: z.enum(["top", "new", "shortest", "name"]).default("top"),
  /** `nextCursor` of the page before. */
  cursor: z
    .string()
    .regex(/^\d{1,6}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(60),
});

const item = z
  .object({
    key: z.string(),
    kind: z.enum(["movie", "tv"]),
    title: z.string(),
    year: z.number().nullable(),
    posterPath: z.string().nullable(),
    /** TMDB's score out of 10; null without votes. Ordering by score also counts the votes. */
    score: z.number().nullable(),
    /** A film's length, or one episode's; null when unknown. */
    minutes: z.number().nullable(),
    addedAt: z.string().nullable(),
    /** A series I started: the share of aired episodes seen. */
    progress: z.number().nullable(),
    /** A series I started: the episode to watch next; `onServer` when its season is there. */
    next: z
      .object({
        episodeId: z.number(),
        season: z.number(),
        number: z.number(),
        onServer: z.boolean(),
      })
      .nullable(),
    onWatchlist: z.boolean(),
  })
  .openapi("MyServerItem");

const because = z
  .object({ key: z.string(), title: z.string(), stars: z.number() })
  .openapi("MyServerBecause");

const reason = z
  .object({
    code: z.enum(["watchlist", "liked", "started", "top", "short", "new"]),
    /** For `liked`: the title I rated, and how many stars. */
    because: because.nullable(),
    /** For `watchlist`: on it since. */
    since: z.string().nullable(),
  })
  .openapi("MyServerReason");

const head = {
  /**
   * `none`: no linked account. `building`: the first look is not done. `down`: the server does not
   * answer; what is listed is the last known.
   */
  state: z.enum(["none", "building", "ready", "down"]).openapi("MyServerState"),
  /** When the server was last read completely. */
  asOf: z.string().nullable(),
  /** The names of my linked servers; worth showing only when there is more than one. */
  servers: z.array(z.string()),
  /** How many titles fit the filters. */
  count: z.number(),
};

const list = z
  .object({ ...head, items: z.array(item), nextCursor: z.string().nullable() })
  .openapi("MyServerList");

const home = z
  .object({
    ...head,
    /** At most twelve, in the same order all day. */
    suggestions: z.array(
      z.object({ item, reason, backdropPath: z.string().nullable() }).openapi("MyServerSuggestion"),
    ),
    rails: z.object({
      top: z.array(item),
      watchlist: z.array(item),
      started: z.array(item),
      new: z.array(item),
      because: z.array(z.object({ because, items: z.array(item) })),
    }),
    /** The moods that have something in them. */
    moods: z.array(mood),
  })
  .openapi("MyServerHome");

const routes = {
  state: createRoute({
    method: "get",
    path: "/my-server/state",
    tags: ["my-server"],
    summary: "Whether there is something to choose from on my media server",
    responses: {
      200: { description: "The state", ...json(z.object({ state: head.state })) },
      ...auth,
    },
  }),
  list: createRoute({
    method: "get",
    path: "/my-server",
    tags: ["my-server"],
    summary: "What is on my media server and left to watch",
    request: { query: listQuery },
    responses: { 200: { description: "A page of titles", ...json(list) }, ...auth },
  }),
  home: createRoute({
    method: "get",
    path: "/my-server/home",
    tags: ["my-server"],
    summary: "Suggestions and rails from what is on my media server",
    request: { query: filters },
    responses: { 200: { description: "Suggestions and rails", ...json(home) }, ...auth },
  }),
};

const NOTHING = { state: "none" as const, asOf: null, servers: [], count: 0 };

export function myServerRoutes(r: Router, deps: Deps) {
  r.openapi(routes.state, (c) => {
    const { user } = requireUser(c);
    return c.json({ state: deps.myServer?.state(user.id).state ?? NOTHING.state }, 200);
  });

  r.openapi(routes.list, (c) => {
    const { user } = requireUser(c);
    const { cursor, ...q } = c.req.valid("query");
    const found = deps.myServer?.list(user.id, { ...q, offset: Number(cursor ?? 0) });
    return c.json(found ?? { ...NOTHING, items: [], nextCursor: null }, 200);
  });

  r.openapi(routes.home, (c) => {
    const { user } = requireUser(c);
    const found = deps.myServer?.home(user.id, c.req.valid("query"));
    return c.json(
      found ?? {
        ...NOTHING,
        suggestions: [],
        rails: { top: [], watchlist: [], started: [], new: [], because: [] },
        moods: [],
      },
      200,
    );
  });
}
