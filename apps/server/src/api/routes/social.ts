import { createRoute, z } from "@hono/zod-openapi";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { SocialFail } from "../../social/social.ts";
import { type Deps, problemResponse, type Router, requireAdmin, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/** Friends: requests, the friends feed, watched together with approval, and friend search. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const auth = { 401: problemResponse("Not signed in") };
const body = <T extends z.ZodType>(schema: T) => ({
  body: { required: true, ...json(schema) },
});

const person = z.object({
  id: z.string(),
  name: z.string(),
  username: z.string().nullable(),
  image: z.string().nullable(),
});
const userParam = z.object({ userId: z.string().max(64) });
const tokenParam = z.object({ token: z.string().min(20).max(100) });

const overview = z.object({
  friends: z.array(person),
  /** Requests waiting for my answer, and mine waiting for theirs. */
  incoming: z.array(person),
  outgoing: z.array(person),
  /** Self-hosted: everyone on the instance is connected, without requests. */
  everyoneConnected: z.boolean(),
  /** How people are found here (friend discovery differs by mode). */
  canAddByEmail: z.boolean(),
  canInvite: z.boolean(),
  canSearch: z.boolean(),
  findableByEmail: z.boolean(),
});

const friendReview = z.object({
  person,
  /** The title, a season (`season:<tv id>:<n>`) or an episode (`episode:<id>`). */
  target: z.string(),
  titleKey: z.string(),
  season: z.number().nullable(),
  episodeNumber: z.number().nullable(),
  rating: z.number().nullable(),
  reaction: z.string().nullable(),
  review: z.object({ text: z.string(), containsSpoilers: z.boolean() }),
  updatedAt: z.string(),
});

const routes = {
  titleReviews: createRoute({
    method: "get",
    path: "/titles/{key}/friends",
    tags: ["friends"],
    summary: "What my friends wrote about a title, where they let friends read it",
    request: { params: z.object({ key: z.string().max(40) }) },
    responses: {
      200: { description: "Reviews", ...json(z.object({ items: z.array(friendReview) })) },
      ...auth,
    },
  }),
  feed: createRoute({
    method: "get",
    path: "/friends/feed",
    tags: ["friends"],
    summary: "What friends who share it watched lately, the latest first",
    responses: {
      200: {
        description: "Feed",
        ...json(
          z.object({
            items: z.array(
              z.object({
                person,
                titleKey: z.string(),
                title: z.string(),
                posterPath: z.string().nullable(),
                count: z.number(),
                at: z.string(),
              }),
            ),
          }),
        ),
      },
      ...auth,
    },
  }),
  titleTogether: createRoute({
    method: "get",
    path: "/titles/{key}/together",
    tags: ["friends"],
    summary: "The friends I watched a title with, the most recent first",
    request: { params: z.object({ key: z.string().max(40) }) },
    responses: {
      200: {
        description: "Friends",
        ...json(
          z.object({
            items: z.array(z.object({ person, count: z.number(), lastAt: z.string() })),
          }),
        ),
      },
      ...auth,
    },
  }),
  profile: createRoute({
    method: "get",
    path: "/friends/{userId}",
    tags: ["friends"],
    summary: "A friend's page: their reviews for friends, lists shared with me, watched together",
    request: { params: userParam },
    responses: {
      200: {
        description: "The friend",
        ...json(
          z.object({
            person,
            watchedTogether: z.number(),
            /** The titles we watched together, the latest first (at most 12). */
            together: z.array(
              z.object({
                titleKey: z.string(),
                title: z.string(),
                posterPath: z.string().nullable(),
                lastAt: z.string(),
              }),
            ),
            lists: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                role: z.enum(["view", "edit"]),
                count: z.number(),
              }),
            ),
            reviews: z.array(
              friendReview.extend({ title: z.string(), posterPath: z.string().nullable() }),
            ),
          }),
        ),
      },
      ...auth,
      404: problemResponse("Not a friend"),
    },
  }),
  overview: createRoute({
    method: "get",
    path: "/friends",
    tags: ["friends"],
    summary: "My friends, open requests, and how friends are found here",
    responses: { 200: { description: "Friends", ...json(overview) }, ...auth },
  }),
  request: createRoute({
    method: "post",
    path: "/friends/requests",
    tags: ["friends"],
    summary:
      "Send a friend request by exact username, or on a public instance by exact e-mail (the answer never says whether an address exists)",
    request: body(
      z
        .object({
          username: z.string().trim().min(1).max(64).optional(),
          email: z.email().max(254).optional(),
        })
        .refine((x) => (x.username === undefined) !== (x.email === undefined), {
          message: "Give a username or an e-mail address",
        }),
    ),
    responses: {
      202: {
        description: "Sent, if that person can be found",
        ...json(z.object({ sent: z.literal(true) })),
      },
      ...auth,
      404: problemResponse("No one with that username"),
      409: problemResponse("Already friends, or everyone here is connected"),
      422: problemResponse("That is you"),
      429: problemResponse("Too many open requests"),
    },
  }),
  accept: createRoute({
    method: "post",
    path: "/friends/{userId}/accept",
    tags: ["friends"],
    summary: "Accept a friend request",
    request: { params: userParam },
    responses: {
      200: { description: "Friends", ...json(overview) },
      ...auth,
      404: problemResponse("No such request"),
    },
  }),
  remove: createRoute({
    method: "delete",
    path: "/friends/{userId}",
    tags: ["friends"],
    summary: "Decline a request, take back mine, or end a friendship",
    request: { params: userParam },
    responses: { 200: { description: "Friends", ...json(overview) }, ...auth },
  }),
  search: createRoute({
    method: "get",
    path: "/friends/search",
    tags: ["friends"],
    summary: "Self-hosted with everyone-connected off: people on this instance by name",
    request: { query: z.object({ q: z.string().max(64) }) },
    responses: {
      200: { description: "People", ...json(z.object({ items: z.array(person) })) },
      ...auth,
      404: problemResponse("Not available here"),
    },
  }),
  createInvite: createRoute({
    method: "post",
    path: "/friends/invites",
    tags: ["friends"],
    summary: "A friend invite link (public instance): single use, for a week",
    responses: {
      201: {
        description: "The link's token",
        ...json(z.object({ token: z.string(), expiresAt: z.string() })),
      },
      ...auth,
      404: problemResponse("Not available here"),
      429: problemResponse("Too many open invite links"),
    },
  }),
  invite: createRoute({
    method: "get",
    path: "/friends/invites/{token}",
    tags: ["friends"],
    summary: "Who a friend invite link is from",
    request: { params: tokenParam },
    responses: {
      200: { description: "The invite", ...json(z.object({ from: person })) },
      ...auth,
      404: problemResponse("The link is used, expired or not valid"),
    },
  }),
  acceptInvite: createRoute({
    method: "post",
    path: "/friends/invites/{token}/accept",
    tags: ["friends"],
    summary: "Become friends through an invite link",
    request: { params: tokenParam },
    responses: {
      200: { description: "Friends now", ...json(z.object({ friend: person })) },
      ...auth,
      404: problemResponse("The link is used, expired or not valid"),
      422: problemResponse("That is your own link"),
    },
  }),
  settings: createRoute({
    method: "get",
    path: "/friends/settings",
    tags: ["friends"],
    summary: "Admin: whether everyone on this instance is connected",
    responses: {
      200: {
        description: "Settings",
        ...json(z.object({ everyoneConnected: z.boolean(), available: z.boolean() })),
      },
      ...auth,
      403: problemResponse("Admins only"),
    },
  }),
  setSettings: createRoute({
    method: "patch",
    path: "/friends/settings",
    tags: ["friends"],
    summary: "Admin (self-hosted): connect everyone on this instance, or let people send requests",
    request: body(z.object({ everyoneConnected: z.boolean() })),
    responses: {
      200: {
        description: "Settings",
        ...json(z.object({ everyoneConnected: z.boolean(), available: z.boolean() })),
      },
      ...auth,
      403: problemResponse("Admins only"),
      404: problemResponse("Not available here"),
    },
  }),
  answer: createRoute({
    method: "post",
    path: "/together/answer",
    tags: ["friends"],
    summary:
      "Approve or decline 'watched together' requests; approving adds the viewings to my history",
    request: body(
      z.object({ ids: z.array(z.string().max(64)).min(1).max(1000), approve: z.boolean() }),
    ),
    responses: {
      200: { description: "Answered", ...json(z.object({ answered: z.number() })) },
      ...auth,
      404: problemResponse("No such request"),
    },
  }),
};

const MESSAGES: Record<string, [ContentfulStatusCode, string]> = {
  no_such_user: [404, "No one with that username"],
  self: [422, "That is you"],
  already_friends: [409, "You are friends already"],
  already_connected: [409, "Everyone here is connected already"],
  too_many_requests: [429, "Too many open requests"],
  too_many_invites: [429, "Too many open invite links"],
  no_such_request: [404, "No such request"],
  bad_invite: [404, "The link is used, expired or not valid"],
  not_available: [404, "Not available here"],
};

export function socialRoutes(r: Router, { social, config }: Deps) {
  const need = () => {
    if (!social) throw new ApiError(404, "not_found", "Not found");
    return social;
  };
  const fail = (e: unknown): never => {
    if (e instanceof SocialFail) {
      const [status, message] = MESSAGES[e.code] ?? [400, e.code];
      throw new ApiError(status, e.code, message);
    }
    throw e;
  };
  const settings = () => ({
    everyoneConnected: need().everyoneConnected(),
    // Friend discovery is a mode edge: the public instance always uses requests.
    available: config.MODE === "selfhosted",
  });

  r.openapi(routes.overview, (c) => {
    const { user } = requireUser(c);
    return c.json(need().overview(user.id), 200);
  });

  r.openapi(routes.request, (c) => {
    const { user } = requireUser(c);
    try {
      return c.json(need().request(user.id, c.req.valid("json")), 202);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.accept, (c) => {
    const { user } = requireUser(c);
    try {
      need().accept(user.id, c.req.valid("param").userId);
      return c.json(need().overview(user.id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.remove, (c) => {
    const { user } = requireUser(c);
    need().remove(user.id, c.req.valid("param").userId);
    return c.json(need().overview(user.id), 200);
  });

  r.openapi(routes.search, (c) => {
    const { user } = requireUser(c);
    try {
      return c.json({ items: need().search(user.id, c.req.valid("query").q) }, 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.createInvite, (c) => {
    const { user } = requireUser(c);
    try {
      const inv = need().createInvite(user.id);
      return c.json({ token: inv.token, expiresAt: new Date(inv.expiresAt).toISOString() }, 201);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.invite, (c) => {
    requireUser(c);
    try {
      return c.json(need().invite(c.req.valid("param").token), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.acceptInvite, (c) => {
    const { user } = requireUser(c);
    try {
      return c.json(need().acceptInvite(user.id, c.req.valid("param").token), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.settings, (c) => {
    requireAdmin(c);
    return c.json(settings(), 200);
  });

  r.openapi(routes.setSettings, (c) => {
    requireAdmin(c);
    try {
      need().setEveryoneConnected(c.req.valid("json").everyoneConnected);
      return c.json(settings(), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.feed, (c) => {
    const { user } = requireUser(c);
    return c.json(
      {
        items: need()
          .feed(user.id)
          .map((i) => ({ ...i, at: new Date(i.at).toISOString() })),
      },
      200,
    );
  });

  r.openapi(routes.titleTogether, (c) => {
    const { user } = requireUser(c);
    const items = need().titleTogether(user.id, c.req.valid("param").key);
    return c.json(
      { items: items.map((i) => ({ ...i, lastAt: new Date(i.lastAt).toISOString() })) },
      200,
    );
  });

  r.openapi(routes.titleReviews, (c) => {
    const { user } = requireUser(c);
    const items = need().titleReviews(user.id, c.req.valid("param").key);
    return c.json(
      { items: items.map((i) => ({ ...i, updatedAt: new Date(i.updatedAt).toISOString() })) },
      200,
    );
  });

  // After the fixed paths under /friends (search, settings, invites), so they are matched first.
  r.openapi(routes.profile, (c) => {
    const { user } = requireUser(c);
    try {
      const p = need().profile(user.id, c.req.valid("param").userId);
      return c.json(
        {
          ...p,
          reviews: p.reviews.map((r) => ({ ...r, updatedAt: new Date(r.updatedAt).toISOString() })),
        },
        200,
      );
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.answer, async (c) => {
    const { user } = requireUser(c);
    const { ids, approve } = c.req.valid("json");
    try {
      return c.json(await need().answer(user.id, ids, approve), 200);
    } catch (e) {
      return fail(e);
    }
  });
}
