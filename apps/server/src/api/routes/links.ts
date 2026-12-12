import { createRoute, z } from "@hono/zod-openapi";
import { LinksFail } from "../../social/links.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Public links (lists, reviews, profiles and recaps) and the public page they lead to. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };
const kind = z.enum(["list", "review", "profile", "recap"]);
const linkId = z.object({ id: z.string().min(16).max(40) });

const link = z.object({ id: z.string(), kind, target: z.string(), createdAt: z.string() });

const publicReview = z.object({
  titleKey: z.string(),
  title: z.string(),
  year: z.number().nullable(),
  posterPath: z.string().nullable(),
  backdropPath: z.string().nullable(),
  target: z.string(),
  season: z.number().nullable(),
  episodeNumber: z.number().nullable(),
  rating: z.number().nullable(),
  reaction: z.string().nullable(),
  text: z.string(),
  containsSpoilers: z.boolean(),
  updatedAt: z.string(),
});
const publicTitle = z.object({
  key: z.string(),
  kind: z.enum(["movie", "tv"]),
  title: z.string(),
  posterPath: z.string().nullable(),
});

const publicView = z.object({
  kind,
  by: z.object({ name: z.string() }),
  list: z
    .object({
      name: z.string(),
      description: z.string(),
      items: z.array(publicTitle.extend({ year: z.number().nullable() })),
    })
    .optional(),
  review: publicReview.optional(),
  profile: z
    .object({
      year: z.number(),
      memberSince: z.number(),
      totals: z.object({
        minutes: z.number(),
        episodes: z.number(),
        films: z.number(),
        titles: z.number(),
      }),
      /** Four favourite films, then four favourite series. */
      showcase: z.array(publicTitle),
      topTitles: z.array(publicTitle),
      reviews: z.array(publicReview),
      lists: z.array(z.object({ link: z.string(), name: z.string() })),
    })
    .optional(),
  /** A year in review or a month recap: what its story cards show. */
  recap: z
    .object({
      period: z.string(),
      totals: z.object({
        minutes: z.number(),
        filmMinutes: z.number(),
        episodes: z.number(),
        films: z.number(),
        titles: z.number(),
        activeDays: z.number(),
      }),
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
        z.object({ genreId: z.number(), name: z.string(), minutes: z.number(), share: z.number() }),
      ),
      streaks: z.object({ longest: z.number(), current: z.number() }),
      busiestDay: z.object({ day: z.string(), count: z.number() }).nullable(),
      topPeople: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          profilePath: z.string().nullable(),
          titles: z.number(),
          minutes: z.number(),
        }),
      ),
      ratings: z.object({
        count: z.number(),
        average: z.number().nullable(),
        distribution: z.array(z.number()),
      }),
      first: z
        .object({
          titleKey: z.string(),
          day: z.string(),
          title: z.string(),
          posterPath: z.string().nullable(),
        })
        .nullable(),
    })
    .optional(),
});

const routes = {
  view: createRoute({
    method: "get",
    path: "/public/{id}",
    tags: ["links"],
    summary: "What a public link shows; no account needed",
    request: { params: linkId },
    responses: {
      200: { description: "The shared list, review or profile", ...json(publicView) },
      404: problemResponse("No such link, or it was taken back"),
    },
  }),
  mine: createRoute({
    method: "get",
    path: "/links",
    tags: ["links"],
    summary: "My public links, optionally for one thing",
    request: {
      query: z.object({ kind: kind.optional(), target: z.string().max(80).optional() }),
    },
    responses: {
      200: { description: "Links", ...json(z.object({ items: z.array(link) })) },
      ...auth,
    },
  }),
  create: createRoute({
    method: "post",
    path: "/links",
    tags: ["links"],
    summary: "Make a public link to my list, review or profile (or get the one there is)",
    request: {
      body: {
        required: true,
        ...json(z.object({ kind, target: z.string().max(80).optional() })),
      },
    },
    responses: {
      201: { description: "The link", ...json(link) },
      ...auth,
      404: problemResponse("No such list"),
      422: problemResponse("There is no review to share, or the period is not a year or a month"),
    },
  }),
  revoke: createRoute({
    method: "delete",
    path: "/links/{id}",
    tags: ["links"],
    summary: "Take a public link back; it stops working at once",
    request: { params: linkId },
    responses: {
      204: { description: "Taken back" },
      ...auth,
      404: problemResponse("No such link"),
    },
  }),
};

const iso = (ms: number) => new Date(ms).toISOString();
const isoReview = <T extends { updatedAt: number }>(
  r: T,
): Omit<T, "updatedAt"> & { updatedAt: string } => ({ ...r, updatedAt: iso(r.updatedAt) });

export function linkRoutes(r: Router, { links, browse }: Deps) {
  /** Genre names for a public recap: the page has no session to ask for them itself. */
  const genreNames = async (): Promise<Map<number, string>> => {
    try {
      const [a, b] = await Promise.all([browse?.genres("movie"), browse?.genres("tv")]);
      return new Map([...(a ?? []), ...(b ?? [])].map((g) => [g.id, g.name]));
    } catch {
      return new Map();
    }
  };
  const need = () => {
    if (!links) throw new ApiError(404, "not_found", "Not found");
    return links;
  };
  const fail = (e: unknown): never => {
    if (e instanceof LinksFail) {
      if (e.code === "no_review") throw new ApiError(422, e.code, "There is no review to share");
      if (e.code === "bad_period")
        throw new ApiError(422, e.code, "A year or a month, like 2026-10");
      throw new ApiError(404, e.code, "Not found");
    }
    throw e;
  };

  r.openapi(routes.view, async (c) => {
    const v = need().view(c.req.valid("param").id);
    if (!v) throw new ApiError(404, "not_found", "This link does not work (any more)");
    // Shared pages are not for search engines, and they change when the owner changes them.
    c.header("x-robots-tag", "noindex, nofollow");
    c.header("cache-control", "private, max-age=60");
    return c.json(
      {
        kind: v.kind,
        by: v.by,
        ...(v.kind === "list" ? { list: v.list } : {}),
        ...(v.kind === "review" ? { review: isoReview(v.review) } : {}),
        ...(v.kind === "profile"
          ? { profile: { ...v.profile, reviews: v.profile.reviews.map(isoReview) } }
          : {}),
        ...(v.kind === "recap"
          ? await (async () => {
              const names = await genreNames();
              return {
                recap: {
                  ...v.recap,
                  topGenres: v.recap.topGenres
                    .map((g) => ({ ...g, name: names.get(g.genreId) ?? "" }))
                    .filter((g) => g.name),
                },
              };
            })()
          : {}),
      },
      200,
    );
  });

  r.openapi(routes.mine, (c) => {
    const { user } = requireUser(c);
    const q = c.req.valid("query");
    return c.json(
      {
        items: need()
          .list(user.id, q.kind, q.target)
          .map((l) => ({ ...l, createdAt: iso(l.createdAt) })),
      },
      200,
    );
  });

  r.openapi(routes.create, (c) => {
    const { user } = requireUser(c);
    const b = c.req.valid("json");
    try {
      const l = need().create(user.id, b.kind, b.target ?? "");
      return c.json({ id: l.id, kind: l.kind, target: l.target, createdAt: iso(l.createdAt) }, 201);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.revoke, (c) => {
    const { user } = requireUser(c);
    try {
      need().revoke(user.id, c.req.valid("param").id);
      return c.body(null, 204);
    } catch (e) {
      return fail(e);
    }
  });
}
