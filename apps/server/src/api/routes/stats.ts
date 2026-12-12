import { createRoute, z } from "@hono/zod-openapi";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Statistics for the signed-in person, optionally for a period. */

const day = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const list = z
  .string()
  .max(1000)
  .transform((v) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50),
  );

const named = { title: z.string(), posterPath: z.string().nullable() };
const vsItem = z.object({
  titleKey: z.string(),
  stars: z.number(),
  tmdb: z.number(),
  diff: z.number(),
  ...named,
});
const totals = z.object({
  minutes: z.number(),
  filmMinutes: z.number(),
  episodes: z.number(),
  films: z.number(),
  titles: z.number(),
  activeDays: z.number(),
});
const perMonth = z.array(
  z.object({
    month: z.string(),
    minutes: z.number(),
    episodes: z.number(),
    films: z.number(),
  }),
);

const dayCounts = z
  .array(z.object({ day: z.string(), minutes: z.number(), plays: z.number() }))
  .nullable();

const advancedSchema = z.object({
  /** The comparison period's totals and months; null without one. */
  compare: z
    .object({
      period: z.object({ from: z.string().nullable(), to: z.string().nullable() }),
      totals,
      perMonth,
      /** Per day of the comparison period; null when it is longer than 62 days. */
      perDay: dayCounts,
    })
    .nullable(),
  /** Per day of the period when it is 62 days or shorter; null otherwise. */
  perDay: dayCounts,
  /** Titles with the most viewings beyond the first (rewatches the filter keeps), top five. */
  rewatched: z.array(
    z.object({
      titleKey: z.string(),
      kind: z.enum(["movie", "tv"]),
      count: z.number(),
      minutes: z.number(),
      ...named,
    }),
  ),
  /** Viewings started: weekday (0 Sunday) by hour, and how many had no exact time. */
  heat: z.object({
    cells: z.array(z.array(z.number())),
    noTime: z.number(),
    total: z.number(),
  }),
  /** Viewings per month per source; `counts` follows `sources`, the sixth and later are `other`. */
  bySource: z.object({
    sources: z.array(z.string()),
    perMonth: z.array(z.object({ month: z.string(), counts: z.array(z.number()) })),
  }),
  sessions: z.array(
    z.object({
      titleKey: z.string(),
      day: z.string(),
      startAt: z.number(),
      count: z.number(),
      minutes: z.number(),
      ...named,
    }),
  ),
  seriesOutcome: z.object({
    started: z.number(),
    finished: z.number(),
    watching: z.number(),
    stopped: z.number(),
    seasonsFinished: z.number(),
    medianDaysToFinishSeason: z.number().nullable(),
  }),
  /** Ratings against TMDB's vote average, both on 0 to 5. */
  vsTmdb: z.object({
    count: z.number(),
    average: z.number().nullable(),
    above: z.array(vsItem),
    below: z.array(vsItem),
  }),
  /** Directors (film directors and series creators) and actors by minutes. No composers: the catalog has none. */
  crew: z.object({
    directors: z.array(z.object({ name: z.string(), titles: z.number(), minutes: z.number() })),
    actors: z.array(
      z.object({
        id: z.number(),
        name: z.string(),
        profilePath: z.string().nullable(),
        titles: z.number(),
        minutes: z.number(),
      }),
    ),
  }),
  /** What the filters can offer, from all history. */
  facets: z.object({
    sources: z.array(z.string()),
    genres: z.array(z.number()),
    networks: z.array(z.string()),
    languages: z.array(z.string()),
    friends: z.array(z.object({ id: z.string(), name: z.string() })),
  }),
});

const statsRoute = createRoute({
  method: "get",
  path: "/stats",
  tags: ["tracking"],
  summary: "What I watched, in numbers: a year, a month, or all time",
  request: {
    query: z.object({
      /** A year, or `all`. */
      year: z.union([z.literal("all"), z.coerce.number().int().min(1900).max(2200)]).default("all"),
      /** A month (`2026-10`): only that month; it decides the year. */
      month: z
        .string()
        .regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/)
        .optional(),
      /** A custom range of days (inclusive); replaces `year` and `month`. */
      from: day.optional(),
      to: day.optional(),
      /** The comparison period (Advanced); both or neither. */
      compareFrom: day.optional(),
      compareTo: day.optional(),
      /** Adds the comparison and the extra insights. */
      advanced: flag.optional(),
      type: z.enum(["all", "movie", "tv"]).default("all"),
      /** Comma-separated source names (`manual`, `jellyfin`, ...). */
      sources: list.optional(),
      /** Comma-separated TMDB genre IDs. */
      genres: list.optional(),
      /** Comma-separated network names. */
      networks: list.optional(),
      language: z.string().min(2).max(8).optional(),
      /** A friend's user ID: only viewings watched together with them. */
      with: z.string().min(1).max(100).optional(),
      /** False leaves rewatches out. */
      rewatches: flag.optional(),
    }),
  },
  responses: {
    200: {
      description: "Statistics",
      content: {
        "application/json": {
          schema: z.object({
            years: z.array(z.number()),
            totals,
            perMonth,
            perDay: z.record(z.string(), z.number()),
            byWeekday: z.array(z.number()),
            byHour: z.array(z.number()),
            busiestDay: z.object({ day: z.string(), count: z.number() }).nullable(),
            streaks: z.object({ longest: z.number(), current: z.number() }),
            topTitles: z.array(
              z.object({
                titleKey: z.string(),
                title: z.string(),
                posterPath: z.string().nullable(),
                kind: z.enum(["movie", "tv"]),
                minutes: z.number(),
                count: z.number(),
              }),
            ),
            topGenres: z.array(
              z.object({ genreId: z.number(), minutes: z.number(), share: z.number() }),
            ),
            topPeople: z.array(
              z.object({
                id: z.number(),
                name: z.string(),
                profilePath: z.string().nullable(),
                titles: z.number(),
                minutes: z.number(),
              }),
            ),
            topNetworks: z.array(
              z.object({ name: z.string(), titles: z.number(), minutes: z.number() }),
            ),
            /** The first viewing of the period. */
            first: z
              .object({
                titleKey: z.string(),
                day: z.string(),
                title: z.string(),
                posterPath: z.string().nullable(),
              })
              .nullable(),
            ratings: z.object({
              count: z.number(),
              average: z.number().nullable(),
              /** Index 0 is half a star, 9 is five stars. */
              distribution: z.array(z.number()),
            }),
            /** Viewings without a date, counted in none of the numbers above. */
            undated: z.number(),
            /** Only with `advanced=true`. */
            advanced: advancedSchema.optional(),
          }),
        },
      },
    },
    401: problemResponse("Not signed in"),
  },
});

export function statsRoutes(r: Router, { stats, now }: Deps) {
  r.openapi(statsRoute, (c) => {
    const { user } = requireUser(c);
    if (!stats) throw new ApiError(404, "not_found", "Not found");
    const p = c.req.valid("query");
    const { year, month } = p;
    if (!!p.compareFrom !== !!p.compareTo) {
      throw new ApiError(422, "invalid_period", "compareFrom and compareTo come together");
    }
    if (
      (p.from && p.to && p.from > p.to) ||
      (p.compareFrom && p.compareTo && p.compareFrom > p.compareTo)
    ) {
      throw new ApiError(422, "invalid_period", "A period ends after it starts");
    }
    const ranged = !!(p.from || p.to);
    const y = ranged ? null : month ? Number(month.slice(0, 4)) : year === "all" ? null : year;
    return c.json(
      stats.forUser(user.id, y, now(), ranged ? null : (month ?? null), {
        from: p.from,
        to: p.to,
        advanced: p.advanced,
        compare:
          p.compareFrom && p.compareTo ? { from: p.compareFrom, to: p.compareTo } : undefined,
        filter: {
          kind: p.type === "all" ? undefined : p.type,
          sources: p.sources,
          genres: p.genres?.map(Number).filter(Number.isInteger),
          networks: p.networks,
          language: p.language,
          withId: p.with,
          rewatches: p.rewatches,
        },
      }),
      200,
    );
  });
}
