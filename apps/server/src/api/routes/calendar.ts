import { createRoute, z } from "@hono/zod-openapi";
import type { CalendarItem } from "../../tracking/calendar.ts";
import { TrackingError } from "../../tracking/errors.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** The calendar of upcoming episodes and releases, and the private iCal feed. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

const entrySchema = z.object({
  kind: z.enum(["episode", "film"]),
  titleKey: z.string(),
  title: z.string(),
  posterPath: z.string().nullable(),
  episodeId: z.number().nullable(),
  season: z.number().optional(),
  number: z.number().optional(),
  episodeName: z.string().optional(),
  /** Exact UTC air time (TVmaze); null when only the date is known. */
  airstamp: z.string().nullable(),
  airDate: z.string(),
  runtime: z.number().nullable(),
  premiere: z.enum(["series", "season"]).nullable(),
  finale: z.boolean(),
  watched: z.boolean(),
});

const agendaRoute = createRoute({
  method: "get",
  path: "/calendar",
  tags: ["calendar"],
  summary: "Episodes and films coming up (or aired) in a range of days, in my time zone",
  request: {
    query: z.object({
      from: z.string().max(10),
      to: z.string().max(10),
      filter: z.enum(["all", "watching", "watchlist"]).default("all"),
    }),
  },
  responses: {
    200: { description: "Entries by day", ...json(z.object({ entries: z.array(entrySchema) })) },
    ...auth,
    422: problemResponse("The range is not valid"),
  },
});

const feedStatusRoute = createRoute({
  method: "get",
  path: "/calendar/feed",
  tags: ["calendar"],
  summary: "Whether my private calendar link is on",
  responses: {
    200: {
      description: "Feed status",
      ...json(z.object({ enabled: z.boolean(), createdAt: z.string().nullable() })),
    },
    ...auth,
  },
});

const feedCreateRoute = createRoute({
  method: "post",
  path: "/calendar/feed",
  tags: ["calendar"],
  summary: "Turn the calendar link on, or replace it; the token is shown once",
  responses: {
    200: {
      description: "The token for `/ical/<token>.ics`",
      ...json(z.object({ token: z.string(), createdAt: z.string() })),
    },
    ...auth,
  },
});

const feedDeleteRoute = createRoute({
  method: "delete",
  path: "/calendar/feed",
  tags: ["calendar"],
  summary: "Turn the calendar link off",
  responses: {
    200: { description: "Off", ...json(z.object({ enabled: z.literal(false) })) },
    ...auth,
  },
});

const dto = (e: CalendarItem) => ({ ...e, airstamp: iso(e.airstamp) });

export function calendarRoutes(r: Router, deps: Deps) {
  const need = () => {
    if (!deps.calendar)
      throw new ApiError(503, "calendar_unavailable", "The calendar is not available");
    return deps.calendar;
  };

  r.openapi(agendaRoute, (c) => {
    const { user } = requireUser(c);
    const q = c.req.valid("query");
    try {
      return c.json({ entries: need().entries(user.id, q).map(dto) }, 200);
    } catch (e) {
      if (e instanceof TrackingError) throw new ApiError(422, e.code, e.message);
      throw e;
    }
  });

  r.openapi(feedStatusRoute, (c) => {
    const { user } = requireUser(c);
    const s = need().feedStatus(user.id);
    return c.json({ enabled: s.enabled, createdAt: iso(s.createdAt) }, 200);
  });

  r.openapi(feedCreateRoute, (c) => {
    const { user } = requireUser(c);
    const f = need().createFeed(user.id);
    return c.json({ token: f.token, createdAt: iso(f.createdAt) as string }, 200);
  });

  r.openapi(feedDeleteRoute, (c) => {
    const { user } = requireUser(c);
    need().deleteFeed(user.id);
    return c.json({ enabled: false as const }, 200);
  });
}
