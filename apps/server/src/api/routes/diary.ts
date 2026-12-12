import { decodeCursor, encodeCursor } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { TrackingError } from "../../tracking/errors.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** The Watched diary and the list of watch events. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

const rowSchema = z.object({
  id: z.string(),
  /** Every event folded into this viewing: what a date change or a removal acts on. */
  eventIds: z.array(z.string()),
  titleKey: z.string(),
  kind: z.enum(["movie", "tv"]),
  title: z.string(),
  posterPath: z.string().nullable(),
  episodeId: z.number().nullable(),
  season: z.number().nullable(),
  number: z.number().nullable(),
  episodeName: z.string().nullable(),
  watchedAt: z.string().nullable(),
  precision: z.enum(["exact", "day", "unknown"]),
  source: z.string(),
  rewatchNo: z.number(),
  rating: z.number().nullable(),
  reaction: z.string().nullable(),
  /** Friends this was watched with, and where each request stands. */
  with: z.array(
    z.object({ name: z.string(), status: z.enum(["pending", "approved", "declined"]) }),
  ),
});

const counts = z.object({ episodes: z.number(), films: z.number() });

const diaryRoute = createRoute({
  method: "get",
  path: "/diary",
  tags: ["tracking"],
  summary: "Everything I watched, newest first, with a summary per month",
  request: {
    query: z.object({
      kind: z.enum(["all", "movie", "tv"]).default("all"),
      source: z.string().max(40).default("all"),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      cursor: z.string().max(200).optional(),
    }),
  },
  responses: {
    200: {
      description: "A page of viewings",
      ...json(
        z.object({
          items: z.array(rowSchema),
          /** Per month (my time zone), for the whole filter, not just this page. */
          months: z.array(counts.extend({ month: z.string() })),
          /** Viewings without a date: counted in totals, not in any month. */
          unknownDate: counts,
          /** Where my viewings came from, for the source filter. */
          sources: z.array(z.string()),
          nextCursor: z.string().nullable(),
        }),
      ),
    },
    ...auth,
    422: problemResponse("Bad cursor"),
  },
});

const updateRoute = createRoute({
  method: "patch",
  path: "/events",
  tags: ["tracking"],
  summary: "Change the date of viewings (bulk edit in the diary)",
  request: {
    body: {
      required: true,
      ...json(
        z.object({
          ids: z.array(z.string().max(64)).min(1).max(1000),
          watchedAt: z.iso.datetime({ offset: true }).nullable(),
          precision: z.enum(["exact", "day", "unknown"]),
        }),
      ),
    },
  },
  responses: {
    200: { description: "Changed", ...json(z.object({ updated: z.array(z.string()) })) },
    ...auth,
    422: problemResponse("The date does not fit"),
  },
});

const cursor = z.object({ o: z.number().int().min(0) });

export function diaryRoutes(r: Router, deps: Deps) {
  const need = () => {
    if (!deps.diary || !deps.tracking)
      throw new ApiError(503, "tracking_unavailable", "Tracking is not available");
    return { diary: deps.diary, tracking: deps.tracking };
  };

  r.openapi(diaryRoute, (c) => {
    const { user } = requireUser(c);
    const q = c.req.valid("query");
    const offset = q.cursor ? decodeCursor(q.cursor, cursor)?.o : 0;
    if (offset === undefined) throw new ApiError(422, "invalid_cursor", "The cursor is not valid");
    const r2 = need().diary.list(user.id, {
      kind: q.kind,
      source: q.source,
      limit: q.limit,
      offset,
    });
    return c.json(
      {
        items: r2.items.map((x) => ({ ...x, watchedAt: iso(x.watchedAt) })),
        months: r2.months,
        unknownDate: r2.unknownDate,
        sources: r2.sources,
        nextCursor: r2.next === null ? null : encodeCursor({ o: r2.next }),
      },
      200,
    );
  });

  r.openapi(updateRoute, (c) => {
    const { user } = requireUser(c);
    const b = c.req.valid("json");
    try {
      return c.json(
        need().tracking.updateEvents(user.id, b.ids, {
          watchedAt: b.watchedAt === null ? null : Date.parse(b.watchedAt),
          precision: b.precision,
        }),
        200,
      );
    } catch (e) {
      if (e instanceof TrackingError) throw new ApiError(422, e.code, e.message);
      throw e;
    }
  });
}
