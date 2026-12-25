import { type TitleKey, titleKeySchema } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { createNames } from "../../catalog/names.ts";
import { user } from "../../db/schema/app.ts";
import { MediaFail } from "../../integrations/mediaservers.ts";
import { publicUrl } from "../../settings.ts";
import { type Deps, problemResponse, type Router, requireAdmin, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/**
 * Jellyfin, Emby and Plex: connecting servers, linking people, the unmatched queue, Now playing
 * and the webhook.
 */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const admin = {
  401: problemResponse("Not signed in"),
  403: problemResponse("Admins only"),
};
const serverId = z.object({ id: z.string().uuid() });
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

const servers = z.object({
  servers: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["jellyfin", "emby", "plex"]),
      url: z.string(),
      name: z.string(),
      version: z.string().nullable(),
      lastOkAt: z.string().nullable(),
      lastError: z.string().nullable(),
      links: z.array(
        z.object({
          userId: z.string(),
          userName: z.string(),
          remoteUserId: z.string(),
          remoteName: z.string(),
          /** When the history came in; null while it is coming in. */
          importedAt: z.string().nullable(),
          /** The last poll. */
          polledAt: z.string().nullable(),
          /** This person chose to have their marks written back to the server. */
          writeBack: z.boolean(),
          /**
           * Write back can be turned on: false for a Plex account the admin linked by its ID on the
           * server (a managed Home user), which has no Plex sign-in of its own here.
           */
          canWriteBack: z.boolean(),
        }),
      ),
      /** Viewings waiting in the unmatched queue. */
      unmatched: z.number(),
      /** The webhook is on. */
      webhook: z.boolean(),
      /** Whether people who link from now on start with write back on. */
      writeBackDefault: z.boolean(),
      /** The address people open it with, when the admin set one; never for Plex. */
      openUrl: z.string().nullable(),
      /** Titles can be opened there: the address in use is one a browser can reach. */
      opens: z.boolean(),
      /**
       * Plex: the Tautulli that watches the server, whose complete history is where people's
       * history comes from; its address and why it failed the last time (the key is never shown).
       * Null without one, and on Jellyfin and Emby.
       */
      tautulli: z.object({ url: z.string(), error: z.string().nullable() }).nullable(),
      /**
       * Jellyfin: the Jellystat that watches the server, whose sessions join the Playback
       * Reporting log; its address and why it failed the last time. Null without one, and on
       * Emby and Plex.
       */
      jellystat: z.object({ url: z.string(), error: z.string().nullable() }).nullable(),
    }),
  ),
});
const queue = z.object({
  items: z.array(
    z.object({
      serverId: z.string(),
      userId: z.string(),
      userName: z.string(),
      itemId: z.string(),
      label: z.string(),
      /** The title was not found, or the series was but not the episode. */
      reason: z.enum(["title", "episode"]),
      seenAt: z.string(),
      kind: z.enum(["movie", "tv"]),
      /** What to search for when choosing the title by hand; null when nothing can be chosen. */
      search: z.object({ title: z.string(), year: z.number().nullable() }).nullable(),
    }),
  ),
});

const hook = z.object({
  /** `/hooks/media/<id>/<secret>`; null when the webhook is off. */
  path: z.string().nullable(),
  /** The full address, once the server's public address is set. */
  url: z.string().nullable(),
});

const nowWatching = z.object({
  items: z.array(
    z.object({
      titleKey: z.string(),
      kind: z.enum(["movie", "tv"]),
      title: z.string(),
      posterPath: z.string().nullable(),
      backdropPath: z.string().nullable(),
      episodeId: z.number().nullable(),
      season: z.number().nullable(),
      number: z.number().nullable(),
      /** Where playback stands, 0 to 1; null when the server does not say. */
      progress: z.number().nullable(),
      /** Playing now, rather than stopped halfway. */
      playing: z.boolean(),
      /** The media server's own name. */
      server: z.string(),
    }),
  ),
});

const mine = z.object({
  servers: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["jellyfin", "emby", "plex"]),
      name: z.string(),
      link: z
        .object({
          remoteName: z.string(),
          importedAt: z.string().nullable(),
          /** What went wrong with my own token, such as the owner no longer sharing the server. */
          error: z.string().nullable(),
          /** What I mark in the app is also marked on this server. */
          writeBack: z.boolean(),
          /** Write back can be turned on: not for a Plex account linked without my own sign-in. */
          canWriteBack: z.boolean(),
          /** What the last "import again" did; null before one. */
          reimport: z
            .object({
              added: z.number(),
              removed: z.number(),
              unmatched: z.number(),
              /** Nothing was removed because the run could not read everything. */
              incomplete: z.boolean(),
            })
            .nullable(),
        })
        .nullable(),
    }),
  ),
});
const auth = { 401: problemResponse("Not signed in") };

const routes = {
  now: createRoute({
    method: "get",
    path: "/me/now-watching",
    tags: ["media"],
    summary: "Continue watching and Now playing from the media servers I am linked to",
    responses: { 200: { description: "Items", ...json(nowWatching) }, ...auth },
  }),
  mine: createRoute({
    method: "get",
    path: "/me/media-servers",
    tags: ["media"],
    summary: "The media servers I can link my own account to, and whether I am",
    responses: { 200: { description: "Servers", ...json(mine) }, ...auth },
  }),
  writeBack: createRoute({
    method: "put",
    path: "/me/media-servers/{id}/write-back",
    tags: ["media"],
    summary: "Mark on this server what I mark in the app, or stop",
    request: {
      params: serverId,
      body: {
        content: { "application/json": { schema: z.object({ on: z.boolean() }) } },
        required: true,
      },
    },
    responses: {
      200: { description: "Servers", ...json(mine) },
      ...auth,
      404: problemResponse("Not linked to this server"),
      422: problemResponse("Write back needs my own Plex sign-in (`own_sign_in_needed`)"),
    },
  }),
  pin: createRoute({
    method: "post",
    path: "/me/media-servers/{id}/plex-pin",
    tags: ["media"],
    summary: "Start Plex's sign-in: approve the code on app.plex.tv",
    request: { params: serverId },
    responses: {
      200: {
        description: "The PIN and where to approve it",
        ...json(z.object({ pinId: z.number(), authUrl: z.string() })),
      },
      ...auth,
      404: problemResponse("No such Plex server"),
      422: problemResponse("plex.tv could not be reached"),
    },
  }),
  pinCheck: createRoute({
    method: "post",
    path: "/me/media-servers/{id}/plex-pin/{pinId}",
    tags: ["media"],
    summary: "Whether I approved the sign-in; then my account is linked and my history comes in",
    request: { params: serverId.extend({ pinId: z.coerce.number().int().positive() }) },
    responses: {
      200: { description: "Linked or not yet", ...json(z.object({ linked: z.boolean() })) },
      ...auth,
      404: problemResponse("No such Plex server, or the account cannot open it"),
      409: problemResponse("That Plex account is linked to someone else"),
      422: problemResponse("plex.tv could not be reached"),
    },
  }),
  signIn: createRoute({
    method: "post",
    path: "/me/media-servers/{id}/sign-in",
    tags: ["media"],
    summary: "Link my own Jellyfin or Emby user by signing in there once; my history then comes in",
    description:
      "The password goes to the media server and is never kept or logged; the session the sign-in " +
      "opens there is logged out at once. Wrong passwords are limited per person and server.",
    request: {
      params: serverId,
      body: {
        required: true,
        ...json(
          z.object({
            username: z.string().trim().min(1).max(200),
            // Jellyfin and Emby allow a user without a password.
            password: z.string().max(256),
          }),
        ),
      },
    },
    responses: {
      200: { description: "Servers", ...json(mine) },
      ...auth,
      403: problemResponse("Wrong username or password"),
      404: problemResponse("No such Jellyfin or Emby server"),
      409: problemResponse("That user is linked to someone else"),
      422: problemResponse("The server could not be reached, or answered something unexpected"),
      429: problemResponse("Too many wrong passwords"),
    },
  }),
  reimportMe: createRoute({
    method: "post",
    path: "/me/media-servers/{id}/reimport",
    tags: ["media"],
    summary: "Read my history on this server again, with the current rules",
    description:
      "Runs in the background and shows as importing. My viewings from this server are made to " +
      "match what is read; ones I added myself, from other sources or servers, stay, and ones I " +
      "deleted stay deleted. Pressed while it runs, it is the same run. Viewings the server no " +
      "longer shows as watched are only removed with `removeMissing`.",
    request: {
      params: serverId,
      body: {
        required: false,
        content: {
          "application/json": {
            schema: z.object({ removeMissing: z.boolean().default(false) }),
          },
        },
      },
    },
    responses: {
      200: { description: "Servers", ...json(mine) },
      ...auth,
      404: problemResponse("Not linked to this server"),
      409: problemResponse("This server is being read right now (`busy`)"),
    },
  }),
  reimportLink: createRoute({
    method: "post",
    path: "/media-servers/{id}/links/{userId}/reimport",
    tags: ["media"],
    summary: "Admin: read a person's history on this server again, with the current rules",
    description:
      "Starts the same run as the person's own button. The response only says that it started: " +
      "the admin manages links but never sees a person's viewings.",
    request: { params: serverId.extend({ userId: z.string().min(1).max(100) }) },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such server or link"),
      409: problemResponse("This server is being read right now (`busy`)"),
    },
  }),
  unlinkMe: createRoute({
    method: "delete",
    path: "/me/media-servers/{id}/link",
    tags: ["media"],
    summary: "Unlink my own account; my viewings stay",
    request: { params: serverId },
    responses: {
      200: { description: "Servers", ...json(mine) },
      ...auth,
      404: problemResponse("No such server"),
    },
  }),
  list: createRoute({
    method: "get",
    path: "/media-servers",
    tags: ["media"],
    summary: "Admin: the media servers, who is linked, and their health",
    responses: { 200: { description: "Servers", ...json(servers) }, ...admin },
  }),
  connect: createRoute({
    method: "post",
    path: "/media-servers",
    tags: ["media"],
    summary: "Admin: connect a Jellyfin or Emby server; kept only when it answers",
    request: {
      body: {
        required: true,
        ...json(
          z.object({
            kind: z.enum(["jellyfin", "emby", "plex"]),
            url: z.string().max(500),
            apiKey: z.string().min(8).max(200),
          }),
        ),
      },
    },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      422: problemResponse("The address is not valid, or the server did not answer"),
    },
  }),
  remove: createRoute({
    method: "delete",
    path: "/media-servers/{id}",
    tags: ["media"],
    summary: "Admin: disconnect a server; viewings already recorded stay",
    request: { params: serverId },
    responses: { 200: { description: "Servers", ...json(servers) }, ...admin },
  }),
  users: createRoute({
    method: "get",
    path: "/media-servers/{id}/users",
    tags: ["media"],
    summary: "Admin: the users on a server, to link people to",
    description:
      "On Plex: the owner, then every other account on the server as `account:<id>` (Home users, " +
      "managed ones too), whose history is read from the server's own play history.",
    request: { params: serverId },
    responses: {
      200: {
        description: "Users there",
        ...json(z.object({ users: z.array(z.object({ id: z.string(), name: z.string() })) })),
      },
      ...admin,
      404: problemResponse("No such server"),
      422: problemResponse("The server did not answer"),
    },
  }),
  link: createRoute({
    method: "put",
    path: "/media-servers/{id}/links/{userId}",
    tags: ["media"],
    summary: "Admin: link a person to a user on the server; their history then comes in",
    request: {
      params: serverId.extend({ userId: z.string().min(1).max(100) }),
      body: { required: true, ...json(z.object({ remoteUserId: z.string().min(1).max(100) })) },
    },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such server or user"),
      409: problemResponse("That user is linked to someone else"),
    },
  }),
  unlink: createRoute({
    method: "delete",
    path: "/media-servers/{id}/links/{userId}",
    tags: ["media"],
    summary: "Admin: unlink a person; their viewings stay",
    request: { params: serverId.extend({ userId: z.string().min(1).max(100) }) },
    responses: { 200: { description: "Servers", ...json(servers) }, ...admin },
  }),
  unmatched: createRoute({
    method: "get",
    path: "/media-servers/unmatched",
    tags: ["media"],
    summary: "Admin: viewings that could not be matched to a title or an episode",
    responses: { 200: { description: "The queue", ...json(queue) }, ...admin },
  }),
  retry: createRoute({
    method: "post",
    path: "/media-servers/unmatched/retry",
    tags: ["media"],
    summary: "Admin: match the queue again",
    responses: { 200: { description: "What is still waiting", ...json(queue) }, ...admin },
  }),
  pick: createRoute({
    method: "post",
    path: "/media-servers/{id}/unmatched/{userId}/{itemId}/match",
    tags: ["media"],
    summary: "Admin: choose the film or series for a queued viewing, for everyone on this server",
    request: {
      params: serverId.extend({
        userId: z.string().min(1).max(100),
        itemId: z.string().min(1).max(100),
      }),
      body: {
        content: { "application/json": { schema: z.object({ titleKey: titleKeySchema }) } },
        required: true,
      },
    },
    responses: {
      200: { description: "What is still waiting", ...json(queue) },
      ...admin,
      404: problemResponse("Not in the queue, or an unknown title"),
      422: problemResponse("A film for a series or the other way round"),
    },
  }),
  webhook: createRoute({
    method: "get",
    path: "/media-servers/{id}/webhook",
    tags: ["media"],
    summary: "Admin: the server's webhook address, if it is on",
    request: { params: serverId },
    responses: { 200: { description: "The address", ...json(hook) }, ...admin },
  }),
  setWebhook: createRoute({
    method: "put",
    path: "/media-servers/{id}/webhook",
    tags: ["media"],
    summary: "Admin: turn the webhook on with a new address (the old one stops), or off",
    request: {
      params: serverId,
      body: {
        content: { "application/json": { schema: z.object({ on: z.boolean() }) } },
        required: true,
      },
    },
    responses: { 200: { description: "The address", ...json(hook) }, ...admin },
  }),
  setTautulli: createRoute({
    method: "put",
    path: "/media-servers/{id}/tautulli",
    tags: ["media"],
    summary: "Admin: set up the Tautulli that watches a Plex server; kept only when it answers",
    description:
      "Tautulli is asked for the Plex server it watches (`get_server_info`); one that watches " +
      "another server is refused. From then on a person's history import reads Tautulli.",
    request: {
      params: serverId,
      body: {
        required: true,
        ...json(z.object({ url: z.string().max(500), apiKey: z.string().min(8).max(200) })),
      },
    },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Plex server"),
      422: problemResponse("The address is not valid, or Tautulli did not answer"),
    },
  }),
  removeTautulli: createRoute({
    method: "delete",
    path: "/media-servers/{id}/tautulli",
    tags: ["media"],
    summary: "Admin: remove Tautulli from a Plex server; viewings it brought in stay",
    request: { params: serverId },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Plex server"),
    },
  }),
  testTautulli: createRoute({
    method: "post",
    path: "/media-servers/{id}/tautulli/test",
    tags: ["media"],
    summary: "Admin: whether the Tautulli that is set up still answers",
    request: { params: serverId },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Plex server, or no Tautulli set up"),
      422: problemResponse("Tautulli did not answer, or refused the key"),
    },
  }),
  reimportTautulli: createRoute({
    method: "post",
    path: "/media-servers/{id}/tautulli/import",
    tags: ["media"],
    summary: "Admin: bring everyone's history on this Plex server in again, from Tautulli",
    description:
      "For people linked before Tautulli was set up. Runs in the background; each link shows " +
      "its import until it is through. Viewings already here are not added twice, and viewings " +
      "without a date that came from Plex's play counts get Tautulli's dates.",
    request: { params: serverId },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Plex server, or no Tautulli set up"),
    },
  }),
  setJellystat: createRoute({
    method: "put",
    path: "/media-servers/{id}/jellystat",
    tags: ["media"],
    summary:
      "Admin: set up the Jellystat that watches a Jellyfin server; kept only when it answers",
    description:
      "Jellystat is asked a question with the key (`/api/CheckForUpdates`); it is kept only when " +
      "it answers. It is not checked that it watches this Jellyfin server. From then on a " +
      "person's history import reads its sessions too.",
    request: {
      params: serverId,
      body: {
        required: true,
        ...json(z.object({ url: z.string().max(500), apiKey: z.string().min(8).max(200) })),
      },
    },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Jellyfin server"),
      422: problemResponse("The address is not valid, or Jellystat did not answer"),
    },
  }),
  removeJellystat: createRoute({
    method: "delete",
    path: "/media-servers/{id}/jellystat",
    tags: ["media"],
    summary: "Admin: remove Jellystat from a Jellyfin server; viewings it brought in stay",
    request: { params: serverId },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Jellyfin server"),
    },
  }),
  testJellystat: createRoute({
    method: "post",
    path: "/media-servers/{id}/jellystat/test",
    tags: ["media"],
    summary: "Admin: whether the Jellystat that is set up still answers",
    request: { params: serverId },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Jellyfin server, or no Jellystat set up"),
      422: problemResponse("Jellystat did not answer, or refused the key"),
    },
  }),
  reimportJellystat: createRoute({
    method: "post",
    path: "/media-servers/{id}/jellystat/import",
    tags: ["media"],
    summary: "Admin: bring everyone's history on this Jellyfin server in again, from Jellystat",
    description:
      "For people linked before Jellystat was set up. Runs in the background; each link shows " +
      "its import until it is through. Viewings already here are not added twice, and viewings " +
      "without a date that came from Jellyfin's play counts or a bulk mark get Jellystat's dates. " +
      "Each person is read as Import again does: viewings the run no longer produces are removed " +
      "(none when something could not be read), ones added by hand stay.",
    request: { params: serverId },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Jellyfin server, or no Jellystat set up"),
    },
  }),
  openUrl: createRoute({
    method: "put",
    path: "/media-servers/{id}/open-url",
    tags: ["media"],
    summary: "Admin: the address people open this server with; null for the one the app uses",
    request: {
      params: serverId,
      body: {
        required: true,
        ...json(z.object({ url: z.string().trim().max(500).nullable() })),
      },
    },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such Jellyfin or Emby server"),
      422: problemResponse("Not a web address (`invalid`)"),
    },
  }),
  places: createRoute({
    method: "get",
    path: "/titles/{key}/places",
    tags: ["media"],
    summary: "Where I can open this title on my own media servers",
    request: {
      params: z.object({ key: titleKeySchema }),
      query: z.object({ episode: z.coerce.number().int().positive().optional() }),
    },
    responses: {
      200: {
        description: "One place per server I can see it on; none without a linked server",
        ...json(
          z.object({
            /** I have a linked media server that can be listed. */
            linked: z.boolean(),
            places: z.array(
              z.object({
                serverId: z.string(),
                name: z.string(),
                kind: z.enum(["jellyfin", "emby", "plex"]),
                /** Null when the server has no address a browser can use. */
                url: z.string().nullable(),
                /** With `episode`: its season is there. True without it. */
                hasSeason: z.boolean(),
              }),
            ),
          }),
        ),
      },
      ...auth,
    },
  }),
  linkDefaults: createRoute({
    method: "put",
    path: "/media-servers/{id}/link-defaults",
    tags: ["media"],
    summary: "Admin: what people who link from now on start with; existing links do not change",
    request: {
      params: serverId,
      body: {
        content: { "application/json": { schema: z.object({ writeBack: z.boolean() }) } },
        required: true,
      },
    },
    responses: {
      200: { description: "Servers", ...json(servers) },
      ...admin,
      404: problemResponse("No such server"),
    },
  }),
  ignore: createRoute({
    method: "post",
    path: "/media-servers/{id}/unmatched/{userId}/{itemId}/ignore",
    tags: ["media"],
    summary: "Admin: leave a viewing out of the queue",
    request: {
      params: serverId.extend({
        userId: z.string().min(1).max(100),
        itemId: z.string().min(1).max(100),
      }),
    },
    responses: { 200: { description: "The queue", ...json(queue) }, ...admin },
  }),
};

/**
 * Jellyfin, Emby and Plex (phase 5): connected by the admin, an edge that may know the mode
 * (integration setup); each person may also link their own account.
 */
export function mediaRoutes(r: Router, { media, dbs, catalog, config }: Deps) {
  const need = () => {
    if (!media) throw new ApiError(404, "not_found", "Not found");
    return media;
  };
  const fail = (e: unknown): never => {
    if (e instanceof MediaFail) {
      if (e.code === "not_found") throw new ApiError(404, e.code, e.message);
      if (e.code === "taken" || e.code === "busy") throw new ApiError(409, e.code, e.message);
      if (e.code === "wrong_credentials") throw new ApiError(403, e.code, e.message);
      if (e.code === "too_many_attempts") {
        throw new ApiError(429, e.code, e.message, undefined, {
          "retry-after": String(e.retryAfter ?? 60),
        });
      }
      throw new ApiError(422, e.code, e.message);
    }
    throw e;
  };
  const view = (list: ReturnType<NonNullable<Deps["media"]>["list"]>) => ({
    servers: list.map((s) => ({
      ...s,
      lastOkAt: iso(s.lastOkAt),
      links: s.links.map(({ serverId: _s, cursor, importedAt, ...l }) => ({
        ...l,
        importedAt: iso(importedAt),
        polledAt: importedAt === null ? null : iso(cursor),
      })),
    })),
  });
  const queueView = (items: ReturnType<NonNullable<Deps["media"]>["unmatched"]>) => ({
    items: items.map((i) => ({ ...i, seenAt: iso(i.seenAt) as string })),
  });
  const appUser = (id: string) =>
    dbs.appDb.select({ id: user.id }).from(user).where(eq(user.id, id)).get() !== undefined;

  const mineView = (userId: string) => ({
    servers: need()
      .mine(userId)
      .map((s) => ({
        ...s,
        link: s.link ? { ...s.link, importedAt: iso(s.link.importedAt) } : null,
      })),
  });

  r.openapi(routes.now, async (c) => {
    const { user: me } = requireUser(c);
    // Without a media server there is nothing to ask: standalone first.
    const entries = media ? await media.now(me.id) : [];
    const names = createNames(dbs.catalogDb, () => [
      ...(catalog?.languages() ?? []),
      "en-US",
    ]).titleNames([...new Set(entries.map((e) => e.titleKey))]);
    return c.json(
      {
        items: entries.flatMap((e) => {
          const n = names.get(e.titleKey);
          if (!n) return [];
          return [
            {
              ...e,
              kind: e.titleKey.startsWith("tv:") ? ("tv" as const) : ("movie" as const),
              title: n.title,
              posterPath: n.posterPath,
              backdropPath: n.backdropPath,
            },
          ];
        }),
      },
      200,
    );
  });

  r.openapi(routes.mine, (c) => {
    const { user: me } = requireUser(c);
    // No media servers (the public instance): none to link, rather than an error on every visit.
    if (!media) return c.json({ servers: [] }, 200);
    return c.json(mineView(me.id), 200);
  });

  r.openapi(routes.writeBack, (c) => {
    const { user: me } = requireUser(c);
    const { id } = c.req.valid("param");
    try {
      need().setWriteBack(id, me.id, c.req.valid("json").on);
      return c.json(mineView(me.id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.reimportMe, (c) => {
    try {
      const { user: me } = requireUser(c);
      const body = c.req.valid("json") as { removeMissing?: boolean } | undefined;
      need().reimportLink(c.req.valid("param").id, me.id, {
        removeMissing: body?.removeMissing === true,
      });
      return c.json(mineView(me.id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.pin, async (c) => {
    try {
      const { user: me } = requireUser(c);
      return c.json(await need().plexPin(c.req.valid("param").id, me.id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.pinCheck, async (c) => {
    const { user: me } = requireUser(c);
    const { id, pinId } = c.req.valid("param");
    try {
      return c.json({ linked: await need().plexPinCheck(id, me.id, pinId) }, 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.signIn, async (c) => {
    const { user: me } = requireUser(c);
    const { id } = c.req.valid("param");
    const { username, password } = c.req.valid("json");
    try {
      await need().signIn(id, me.id, username, password);
      return c.json(mineView(me.id), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.unlinkMe, (c) => {
    const { user: me } = requireUser(c);
    const id = c.req.valid("param").id;
    // A person may drop only their own link.
    if (
      !need()
        .mine(me.id)
        .some((s) => s.id === id)
    ) {
      throw new ApiError(404, "not_found", "No such server");
    }
    need().unlink(id, me.id);
    return c.json(mineView(me.id), 200);
  });

  r.openapi(routes.list, (c) => {
    requireAdmin(c);
    return c.json(view(need().list()), 200);
  });

  r.openapi(routes.connect, async (c) => {
    requireAdmin(c);
    try {
      return c.json(view(await need().connect(c.req.valid("json"))), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.remove, (c) => {
    requireAdmin(c);
    return c.json(view(need().remove(c.req.valid("param").id)), 200);
  });

  r.openapi(routes.users, async (c) => {
    requireAdmin(c);
    try {
      return c.json({ users: await need().users(c.req.valid("param").id) }, 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.openUrl, (c) => {
    requireAdmin(c);
    try {
      const { id } = c.req.valid("param");
      return c.json(view(need().setOpenUrl(id, c.req.valid("json").url || null)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.places, async (c) => {
    const { user: me } = requireUser(c);
    const linked = media?.library.status(me.id).some((s) => s.supported) ?? false;
    if (!media || !linked) return c.json({ linked: false, places: [] }, 200);
    const { episode } = c.req.valid("query");
    const places = await media.places(me.id, c.req.valid("param").key, episode ?? null);
    return c.json({ linked, places }, 200);
  });

  r.openapi(routes.linkDefaults, (c) => {
    requireAdmin(c);
    try {
      const { id } = c.req.valid("param");
      return c.json(view(need().setLinkDefaults(id, c.req.valid("json"))), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.link, async (c) => {
    requireAdmin(c);
    const { id, userId } = c.req.valid("param");
    if (!appUser(userId)) throw new ApiError(404, "not_found", "No such person");
    try {
      return c.json(view(await need().link(id, userId, c.req.valid("json").remoteUserId)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.unlink, (c) => {
    requireAdmin(c);
    const { id, userId } = c.req.valid("param");
    return c.json(view(need().unlink(id, userId)), 200);
  });

  r.openapi(routes.unmatched, (c) => {
    requireAdmin(c);
    return c.json(queueView(need().unmatched()), 200);
  });

  r.openapi(routes.retry, async (c) => {
    requireAdmin(c);
    return c.json(queueView(await need().retry()), 200);
  });

  r.openapi(routes.pick, async (c) => {
    requireAdmin(c);
    const { id, userId, itemId } = c.req.valid("param");
    const { titleKey } = c.req.valid("json");
    try {
      return c.json(queueView(await need().pick(id, userId, itemId, titleKey as TitleKey)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  /** The webhook's address: the path always, the full URL once the public address is known. */
  const hookView = (id: string, secret: string | null) => {
    if (secret === null) return { path: null, url: null };
    const path = `/hooks/media/${id}/${secret}`;
    const base = publicUrl(dbs.appDb, config).value;
    return { path, url: base ? new URL(path, base).toString() : null };
  };

  r.openapi(routes.webhook, (c) => {
    requireAdmin(c);
    const { id } = c.req.valid("param");
    try {
      return c.json(hookView(id, need().webhook(id)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.setWebhook, (c) => {
    requireAdmin(c);
    const { id } = c.req.valid("param");
    try {
      return c.json(hookView(id, need().setWebhook(id, c.req.valid("json").on)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.setTautulli, async (c) => {
    requireAdmin(c);
    try {
      const { id } = c.req.valid("param");
      return c.json(view(await need().setTautulli(id, c.req.valid("json"))), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.removeTautulli, async (c) => {
    requireAdmin(c);
    try {
      return c.json(view(await need().setTautulli(c.req.valid("param").id, null)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.testTautulli, async (c) => {
    requireAdmin(c);
    try {
      return c.json(view(await need().testTautulli(c.req.valid("param").id)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.reimportTautulli, (c) => {
    requireAdmin(c);
    try {
      // The imports go on in the background; the links show them running.
      return c.json(view(need().reimportTautulli(c.req.valid("param").id).servers), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.setJellystat, async (c) => {
    requireAdmin(c);
    try {
      const { id } = c.req.valid("param");
      return c.json(view(await need().setJellystat(id, c.req.valid("json"))), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.removeJellystat, async (c) => {
    requireAdmin(c);
    try {
      return c.json(view(await need().setJellystat(c.req.valid("param").id, null)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.testJellystat, async (c) => {
    requireAdmin(c);
    try {
      return c.json(view(await need().testJellystat(c.req.valid("param").id)), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.reimportJellystat, (c) => {
    requireAdmin(c);
    try {
      // The imports go on in the background; the links show them running.
      return c.json(view(need().reimportJellystat(c.req.valid("param").id).servers), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.reimportLink, (c) => {
    requireAdmin(c);
    try {
      const { id, userId } = c.req.valid("param");
      return c.json(view(need().reimportLink(id, userId).servers), 200);
    } catch (e) {
      return fail(e);
    }
  });

  r.openapi(routes.ignore, (c) => {
    requireAdmin(c);
    const { id, userId, itemId } = c.req.valid("param");
    return c.json(queueView(need().ignore(id, userId, itemId)), 200);
  });
}
