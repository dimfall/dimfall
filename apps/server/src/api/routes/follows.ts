import { createRoute, z } from "@hono/zod-openapi";
import { TmdbError } from "../../catalog/tmdb.ts";
import { FollowError } from "../../tracking/follows.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Following and unfollowing people. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };
const idParam = z.object({ id: z.coerce.number().int().positive() });

const followed = z.object({
  people: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      profilePath: z.string().nullable(),
      followedAt: z.string(),
    }),
  ),
});

const routes = {
  list: createRoute({
    method: "get",
    path: "/me/following",
    tags: ["people"],
    summary: "The people I follow",
    responses: { 200: { description: "People", ...json(followed) }, ...auth },
  }),
  state: createRoute({
    method: "get",
    path: "/people/{id}/follow",
    tags: ["people"],
    summary: "Whether I follow this person",
    request: { params: idParam },
    responses: {
      200: { description: "Following", ...json(z.object({ following: z.boolean() })) },
      ...auth,
    },
  }),
  follow: createRoute({
    method: "put",
    path: "/people/{id}/follow",
    tags: ["people"],
    summary: "Follow a person: their new films and series are announced",
    request: { params: idParam },
    responses: {
      200: { description: "People", ...json(followed) },
      ...auth,
      404: problemResponse("No such person"),
      409: problemResponse("Following the most people allowed"),
      503: problemResponse("TMDB could not be reached"),
    },
  }),
  unfollow: createRoute({
    method: "delete",
    path: "/people/{id}/follow",
    tags: ["people"],
    summary: "Stop following a person",
    request: { params: idParam },
    responses: { 200: { description: "People", ...json(followed) }, ...auth },
  }),
};

export function followRoutes(r: Router, { follows }: Deps) {
  const need = () => {
    if (!follows) throw new ApiError(404, "not_found", "Not found");
    return follows;
  };
  const view = (list: ReturnType<NonNullable<Deps["follows"]>["list"]>) => ({
    people: list.map((p) => ({ ...p, followedAt: new Date(p.followedAt).toISOString() })),
  });

  r.openapi(routes.list, (c) => {
    const { user } = requireUser(c);
    return c.json(view(need().list(user.id)), 200);
  });

  r.openapi(routes.state, (c) => {
    const { user } = requireUser(c);
    return c.json({ following: need().isFollowing(user.id, c.req.valid("param").id) }, 200);
  });

  r.openapi(routes.follow, async (c) => {
    const { user } = requireUser(c);
    try {
      return c.json(view(await need().follow(user.id, c.req.valid("param").id)), 200);
    } catch (e) {
      if (e instanceof FollowError) throw new ApiError(409, e.code, e.message);
      if (e instanceof TmdbError && e.status === 404) {
        throw new ApiError(404, "person_not_found", "No such person");
      }
      if (e instanceof TmdbError || (e instanceof Error && e.name === "TimeoutError")) {
        throw new ApiError(503, "tmdb_unreachable", "TMDB could not be reached");
      }
      throw e;
    }
  });

  r.openapi(routes.unfollow, (c) => {
    const { user } = requireUser(c);
    return c.json(view(need().unfollow(user.id, c.req.valid("param").id)), 200);
  });
}
