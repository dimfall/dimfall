import { titleKeySchema } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { TmdbAuthError, TmdbError } from "../../catalog/tmdb.ts";
import { ListsFail } from "../../tracking/lists.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Lists: items, order, and members for shared lists. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };
const missing = { 404: problemResponse("No such list or title") };

const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(1000);
const listId = z.object({ id: z.string().max(64) });

const person = z.object({ id: z.string(), name: z.string(), username: z.string().nullable() });
const role = z.enum(["owner", "edit", "view"]);
const forbidden = { 403: problemResponse("Only the owner, or a friend who may edit, can do that") };

const summary = z.object({
  id: z.string(),
  /** Mine, or shared with me to edit or to view. */
  role,
  /** Who made it, when it is someone else's. */
  owner: person.nullable(),
  name: z.string(),
  description: z.string(),
  count: z.number(),
  posters: z.array(z.string()),
  updatedAt: z.string(),
  /** Only when the request named a title: is it on this list? */
  contains: z.boolean().optional(),
});

const detail = z.object({
  id: z.string(),
  role,
  owner: person.nullable(),
  /** The friends it is shared with; only the owner sees them. */
  members: z.array(person.extend({ role: z.enum(["view", "edit"]) })),
  name: z.string(),
  description: z.string(),
  count: z.number(),
  updatedAt: z.string(),
  items: z.array(
    z.object({
      key: z.string(),
      kind: z.enum(["movie", "tv"]),
      title: z.string(),
      year: z.number().nullable(),
      posterPath: z.string().nullable(),
      backdropPath: z.string().nullable(),
      addedAt: z.string(),
      /** For me: a film seen, or a series seen up to its last aired episode. */
      watched: z.boolean(),
      /** For me, a series: the share of aired episodes seen; null for a film. */
      progress: z.number().nullable(),
    }),
  ),
});

const listRoute = createRoute({
  method: "get",
  path: "/lists",
  tags: ["lists"],
  summary: "My lists, most recently changed first",
  request: { query: z.object({ title: titleKeySchema.optional() }) },
  responses: {
    200: { description: "Lists", ...json(z.object({ items: z.array(summary) })) },
    ...auth,
  },
});

const createListRoute = createRoute({
  method: "post",
  path: "/lists",
  tags: ["lists"],
  summary: "Make a list",
  request: {
    body: { required: true, ...json(z.object({ name, description: description.optional() })) },
  },
  responses: {
    201: { description: "The new list", ...json(detail) },
    ...auth,
    409: problemResponse("Too many lists"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/lists/{id}",
  tags: ["lists"],
  summary: "A list with its titles, in order",
  request: { params: listId },
  responses: { 200: { description: "The list", ...json(detail) }, ...auth, ...missing },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/lists/{id}",
  tags: ["lists"],
  summary: "Rename a list or change its description",
  request: {
    params: listId,
    body: {
      required: true,
      ...json(z.object({ name: name.optional(), description: description.optional() })),
    },
  },
  responses: { 200: { description: "The list", ...json(detail) }, ...auth, ...missing },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/lists/{id}",
  tags: ["lists"],
  summary: "Delete a list (the titles stay where they are)",
  request: { params: listId },
  responses: { 204: { description: "Deleted" }, ...auth, ...missing },
});

const addRoute = createRoute({
  method: "post",
  path: "/lists/{id}/items",
  tags: ["lists"],
  summary: "Put a title at the end of a list (asking twice changes nothing)",
  request: {
    params: listId,
    body: { required: true, ...json(z.object({ titleKey: titleKeySchema })) },
  },
  responses: {
    200: { description: "The list", ...json(detail) },
    ...auth,
    ...missing,
    409: problemResponse("The list is full"),
    502: problemResponse("TMDB could not be reached"),
    503: problemResponse("No usable TMDB key"),
  },
});

const removeItemRoute = createRoute({
  method: "delete",
  path: "/lists/{id}/items/{key}",
  tags: ["lists"],
  summary: "Take a title off a list",
  request: { params: z.object({ id: z.string().max(64), key: titleKeySchema }) },
  responses: { 200: { description: "The list", ...json(detail) }, ...auth, ...missing },
});

const orderRoute = createRoute({
  method: "put",
  path: "/lists/{id}/order",
  tags: ["lists"],
  summary: "Put the titles in a new order: exactly the ones on the list, each once",
  request: {
    params: listId,
    body: { required: true, ...json(z.object({ keys: z.array(titleKeySchema).max(5000) })) },
  },
  responses: {
    200: { description: "The list", ...json(detail) },
    ...auth,
    ...missing,
    422: problemResponse("That is not the titles on the list"),
  },
});

const memberParams = z.object({ id: z.string().max(64), userId: z.string().max(64) });

const shareRoute = createRoute({
  method: "put",
  path: "/lists/{id}/members/{userId}",
  tags: ["lists"],
  summary: "Share my list with a friend, to view or to edit",
  request: {
    params: memberParams,
    body: { required: true, ...json(z.object({ role: z.enum(["view", "edit"]) })) },
  },
  responses: {
    200: { description: "The list", ...json(detail) },
    ...auth,
    ...missing,
    ...forbidden,
    422: problemResponse("Lists can only be shared with friends"),
  },
});

const unshareRoute = createRoute({
  method: "delete",
  path: "/lists/{id}/members/{userId}",
  tags: ["lists"],
  summary: "Stop sharing a list with someone, or leave a list shared with me",
  request: { params: memberParams },
  responses: { 204: { description: "Done" }, ...auth, ...missing, ...forbidden },
});

const iso = (ms: number) => new Date(ms).toISOString();

export function listRoutes(r: Router, { lists }: Deps) {
  const need = () => {
    if (!lists) throw new ApiError(404, "not_found", "Not found");
    return lists;
  };
  /** A failure of the lists module as the answer it deserves. */
  const fail = (e: unknown): never => {
    if (e instanceof ListsFail) {
      if (e.code === "no_such_list" || e.code === "no_such_title")
        throw new ApiError(404, e.code, "No such list or title");
      if (e.code === "bad_order")
        throw new ApiError(422, e.code, "That is not the titles on the list");
      if (e.code === "not_allowed")
        throw new ApiError(403, e.code, "Only the owner, or a friend who may edit, can do that");
      if (e.code === "not_a_friend")
        throw new ApiError(422, e.code, "Lists can only be shared with friends");
      throw new ApiError(
        409,
        e.code,
        e.code === "too_many_lists" ? "Too many lists" : "The list is full",
      );
    }
    if (e instanceof TmdbAuthError)
      throw new ApiError(503, "tmdb_key_unusable", "Metadata is unavailable");
    if (e instanceof TmdbError)
      throw new ApiError(502, "metadata_unavailable", "TMDB could not be reached");
    throw e;
  };
  const view = (userId: string, id: string) => {
    const d = need().detail(userId, id);
    return {
      ...d,
      updatedAt: iso(d.updatedAt),
      items: d.items.map((i) => ({ ...i, addedAt: iso(i.addedAt) })),
    };
  };

  r.openapi(listRoute, (c) => {
    const { user } = requireUser(c);
    const { title } = c.req.valid("query");
    return c.json(
      {
        items: need()
          .summaries(user.id, title)
          .map((s) => ({ ...s, updatedAt: iso(s.updatedAt) })),
      },
      200,
    );
  });

  r.openapi(createListRoute, (c) => {
    const { user } = requireUser(c);
    try {
      const id = need().create(user.id, c.req.valid("json"));
      return c.json(view(user.id, id), 201);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(getRoute, (c) => {
    const { user } = requireUser(c);
    try {
      return c.json(view(user.id, c.req.valid("param").id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(patchRoute, (c) => {
    const { user } = requireUser(c);
    const { id } = c.req.valid("param");
    try {
      need().update(user.id, id, c.req.valid("json"));
      return c.json(view(user.id, id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(deleteRoute, (c) => {
    const { user } = requireUser(c);
    try {
      need().remove(user.id, c.req.valid("param").id);
      return c.body(null, 204);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(addRoute, async (c) => {
    const { user } = requireUser(c);
    const { id } = c.req.valid("param");
    try {
      await need().add(user.id, id, c.req.valid("json").titleKey);
      return c.json(view(user.id, id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(removeItemRoute, (c) => {
    const { user } = requireUser(c);
    const { id, key } = c.req.valid("param");
    try {
      need().removeItem(user.id, id, key);
      return c.json(view(user.id, id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(shareRoute, (c) => {
    const { user } = requireUser(c);
    const { id, userId } = c.req.valid("param");
    try {
      need().share(user.id, id, userId, c.req.valid("json").role);
      return c.json(view(user.id, id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(unshareRoute, (c) => {
    const { user } = requireUser(c);
    const { id, userId } = c.req.valid("param");
    try {
      need().unshare(user.id, id, userId);
      return c.body(null, 204);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(orderRoute, (c) => {
    const { user } = requireUser(c);
    const { id } = c.req.valid("param");
    try {
      need().reorder(user.id, id, c.req.valid("json").keys);
      return c.json(view(user.id, id), 200);
    } catch (e) {
      return fail(e);
    }
  });
}
