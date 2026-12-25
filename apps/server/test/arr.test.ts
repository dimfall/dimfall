import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type Call = {
  url: string;
  method: string;
  key: string | undefined;
  user: string | undefined;
  body: unknown;
};

const mine = (id: number, status: number, kind: "movie" | "tv", media: number, at: string) => ({
  id,
  status,
  type: kind,
  createdAt: at,
  media: { tmdbId: kind === "tv" ? 9001 : 7001, mediaType: kind, status: media },
  seasons: [] as { seasonNumber: number }[],
  requestedBy: { id: 7, displayName: "Rowan" },
});

/**
 * A Seerr and a Radarr that answer like the real ones (Seerr: seerr-api.yml and the route handlers
 * in the seerr repository). `film` is Seerr's media status for movie:7001; `down` fails every call.
 */
function fakeServers(
  calls: Call[],
  library: {
    seerr7001: number;
    film?: number;
    down?: boolean;
    /** The ID Seerr gives a new request (POST /api/v1/request). */
    nextId?: number;
    /** GET /api/v1/request/{id}: a request's state and its media's, by request ID. */
    byId?: Record<number, { status: number; media: number }>;
  } = { seerr7001: 3 },
) {
  return async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string },
  ) => {
    const method = init.method ?? "POST";
    calls.push({
      url,
      method,
      key: init.headers?.["x-api-key"],
      user: init.headers?.["x-api-user"],
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    const u = new URL(url);
    const path = u.pathname + u.search;
    const ok = (v: unknown, status = 200) => ({ status, text: JSON.stringify(v) });
    if (library.down) return { status: 503, text: "" };
    if (init.headers?.["x-api-key"] !== "good-key-123") return { status: 401, text: "" };
    if (path === "/api/v1/status" || path === "/api/v3/system/status") return ok({ version: "1" });
    if (path.startsWith("/api/v1/user")) {
      return ok({
        results: [
          { id: 7, email: "rowan@example.test", displayName: "Rowan" },
          { id: 8, email: "x@y.test", displayName: "Sam Seerr" },
          // Imported from Jellyfin: the e-mail field holds the Jellyfin user name.
          {
            id: 9,
            email: "rowan",
            displayName: "rowan",
            jellyfinUsername: "rowan",
            jellyfinUserId: "5f3c0b5e8a1d4c2b9e7f6a4d3c2b1a09",
          },
          // Imported from Plex: plexId is the plex.tv account ID.
          { id: 10, email: "", displayName: "rowanplex", plexId: 4242, plexUsername: "rowanplex" },
        ],
      });
    }
    if (path === "/api/v1/movie/7001") {
      return ok({ mediaInfo: { id: 50, status: library.film ?? 3, requests: [{}] } });
    }
    if (path === "/api/v1/tv/9001") {
      // TvDetails: TMDB's seasons, and Seerr's own record of them (mediaInfo).
      return ok({
        seasons: [
          { seasonNumber: 0, episodeCount: 2, name: "Specials" },
          { seasonNumber: 1, episodeCount: 8, name: "Season 1" },
          { seasonNumber: 2, episodeCount: 8, name: "Season 2" },
          { seasonNumber: 3, episodeCount: 10, name: "Season 3" },
          { seasonNumber: 4, episodeCount: 0, name: "Season 4" },
        ],
        mediaInfo: {
          id: 51,
          status: 4,
          seasons: [{ seasonNumber: 1, status: 5 }],
          requests: [
            { status: 1, is4k: false, seasons: [{ seasonNumber: 2, status: 1 }] },
            { status: 3, is4k: false, seasons: [{ seasonNumber: 3, status: 3 }] },
          ],
        },
      });
    }
    if (path === "/api/v1/request" && method === "POST")
      return ok({ id: library.nextId ?? 1, status: 1 }, 201);
    const one = /^\/api\/v1\/request\/(\d+)$/.exec(u.pathname);
    if (one && method === "GET") {
      const r = library.byId?.[Number(one[1])];
      if (!r) return { status: 404, text: JSON.stringify({ message: "Request not found." }) };
      return ok(mine(Number(one[1]), r.status, "movie", r.media, "2026-11-05T10:00:00.000Z"));
    }
    if (u.pathname === "/api/v1/request" && method === "GET") {
      const by = u.searchParams.get("requestedBy");
      const filter = u.searchParams.get("filter");
      if ((by === "9" || by === "10") && filter === "all") {
        return ok({
          pageInfo: { pages: 1, results: 1 },
          results: [mine(Number(by) * 10, 2, "movie", 3, "2026-11-04T10:00:00.000Z")],
        });
      }
      if (by === "7" && filter === "all") {
        return ok({
          pageInfo: { pages: 1, results: 4 },
          results: [
            mine(11, 1, "movie", 2, "2026-11-02T10:00:00.000Z"),
            {
              ...mine(12, 2, "tv", 5, "2026-11-01T10:00:00.000Z"),
              seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }],
            },
            mine(13, 3, "movie", 1, "2026-10-01T10:00:00.000Z"),
            { ...mine(14, 2, "tv", 3, "2026-09-01T10:00:00.000Z"), seasons: [{ seasonNumber: 3 }] },
          ],
        });
      }
      if (filter === "pending" && !by) {
        return ok({
          pageInfo: { pages: 1, results: 1 },
          results: [
            {
              ...mine(21, 1, "tv", 2, "2026-11-03T10:00:00.000Z"),
              seasons: [{ seasonNumber: 3 }],
              requestedBy: { id: 8, displayName: "Sam Seerr" },
            },
          ],
        });
      }
      return ok({ pageInfo: { pages: 0, results: 0 }, results: [] });
    }
    const decide = /^\/api\/v1\/request\/(\d+)\/(approve|decline)$/.exec(u.pathname);
    if (decide && method === "POST") {
      // Only pending requests can be approved or declined (409 otherwise).
      if (decide[1] !== "21")
        return { status: 409, text: JSON.stringify({ message: "Only pending" }) };
      return ok({ id: 21, status: decide[2] === "approve" ? 2 : 3 });
    }
    if (path === "/api/v1/issue" && method === "POST") return ok({ id: 5, issueType: 1 }, 201);
    if (path.startsWith("/api/v1/media?")) {
      // Two pages, as Seerr pages its list.
      const skip = Number(new URL(url).searchParams.get("skip"));
      const page =
        skip === 0
          ? [
              { tmdbId: 7001, mediaType: "movie", status: library.seerr7001 },
              { tmdbId: 1399, mediaType: "tv", status: 4 },
            ]
          : [{ tmdbId: 500, mediaType: "movie", status: 2 }];
      return ok({ pageInfo: { pages: 2 }, results: page });
    }
    if (path === "/api/v3/movie") {
      return ok([
        { tmdbId: 7001, hasFile: false, monitored: true },
        { tmdbId: 600, hasFile: true, monitored: true },
        { tmdbId: 601, hasFile: false, monitored: false },
      ]);
    }
    if (path === "/api/v3/movie?tmdbId=7001") return ok([{ id: 42, hasFile: false }]);
    if (path === "/api/v3/queue/details?movieId=42") return ok([{ id: 1 }]);
    return { status: 404, text: "" };
  };
}

const verify = (t: Awaited<ReturnType<typeof boot>>, verified = true) =>
  t.core.dbs.app
    .prepare(
      `UPDATE user SET email = 'rowan@example.test', email_verified = ${verified ? 1 : 0} WHERE username = 'rowan'`,
    )
    .run();
const seerr = { url: "https://seerr.lan", apiKey: "good-key-123" };
/** Links rowan to a user on a media server of this kind, as linking in Settings stores it. */
const linkMe = (t: Awaited<ReturnType<typeof boot>>, kind: string, remoteUserId: string) => {
  t.core.dbs.app
    .prepare(
      `INSERT INTO media_servers (id, kind, url, sealed, name, created_at)
       VALUES ('s1', ?, 'http://media.lan', 'x', 'Home', 0)`,
    )
    .run(kind);
  t.core.dbs.app
    .prepare(
      `INSERT INTO media_links (server_id, user_id, remote_user_id, remote_name, created_at)
       SELECT 's1', id, ?, 'rowan', 0 FROM user WHERE username = 'rowan'`,
    )
    .run(remoteUserId);
};

describe("Seerr, Sonarr and Radarr", () => {
  test("only an admin connects them, and only a server that answers is kept; keys are never shown", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    const sam = await t.addFriend("sam");
    expect(
      (await sam.put("/integrations/seerr", { url: "https://seerr.lan", apiKey: "good-key-123" }))
        .status,
    ).toBe(403);
    expect(
      (await t.me.put("/integrations/seerr", { url: "https://seerr.lan", apiKey: "bad-key-000" }))
        .status,
    ).toBe(502);
    expect((await t.me.get("/integrations")).body.seerr.connected).toBe(false);
    const ok = await t.me.put("/integrations/seerr", {
      url: "https://seerr.lan/",
      apiKey: "good-key-123",
    });
    expect(ok.body.seerr).toEqual({ connected: true, url: "https://seerr.lan", shared: false });
    expect(JSON.stringify(ok.body)).not.toContain("good-key-123");
    await t.core.stop();
  });

  test("a film's status from Seerr and Radarr, and a request as my own Seerr account", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    await t.me.patch("/me/preferences", { spoilerShield: true });
    t.core.dbs.app
      .prepare(
        "UPDATE user SET email = 'rowan@example.test', email_verified = 1 WHERE username = 'rowan'",
      )
      .run();
    await t.me.put("/integrations/seerr", { url: "https://seerr.lan", apiKey: "good-key-123" });
    await t.me.put("/integrations/radarr", {
      url: "http://192.168.1.5:7878",
      apiKey: "good-key-123",
    });

    const s = (await t.me.get("/titles/movie:7001/server")).body;
    expect(s).toEqual({
      canRequest: true,
      seerr: { status: "processing", requested: true, seasons: null },
      library: { kind: "radarr", inLibrary: true, complete: false, downloading: true },
    });
    const r = await t.me.post("/titles/movie:7001/request", {});
    expect(r.body.asOwnAccount).toBe(true);
    expect(calls.find((c) => c.url.endsWith("/api/v1/request"))?.body).toEqual({
      mediaType: "movie",
      mediaId: 7001,
      userId: 7,
    });
    await t.core.stop();
  });

  test("without a Seerr account of my own a request is refused, unless the admin allows it", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    // An address nobody confirmed does not count, even when it matches.
    t.core.dbs.app
      .prepare(
        "UPDATE user SET email = 'rowan@example.test', email_verified = 0 WHERE username = 'rowan'",
      )
      .run();
    await t.me.put("/integrations/seerr", { url: "https://seerr.lan", apiKey: "good-key-123" });
    const refused = await t.me.post("/titles/movie:7001/request", {});
    expect(refused.body.code).toBe("no_account");
    expect(calls.some((c) => c.url.endsWith("/api/v1/request"))).toBe(false);
    await t.me.put("/integrations/seerr", {
      url: "https://seerr.lan",
      apiKey: "good-key-123",
      shared: true,
    });
    const r = await t.me.post("/titles/movie:7001/request", {});
    expect(r.body.asOwnAccount).toBe(false);
    await t.core.stop();
  });

  test("a series status lists its seasons, and a request asks for the chosen ones", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    verify(t);
    await t.me.put("/integrations/seerr", seerr);
    const s = (await t.me.get("/titles/tv:9001/server")).body;
    expect(s.seerr).toEqual({
      status: "partial",
      requested: true,
      // Specials and seasons without episodes are left out, as Seerr does for "all"; a declined
      // request does not count.
      seasons: [
        { number: 1, name: "Season 1", episodeCount: 8, state: "available" },
        { number: 2, name: "Season 2", episodeCount: 8, state: "requested" },
        { number: 3, name: "Season 3", episodeCount: 10, state: "none" },
      ],
    });
    expect((await t.me.get("/titles/movie:7001/server")).body.seerr.seasons).toBeNull();

    const sent = () => calls.filter((c) => c.url.endsWith("/api/v1/request")).at(-1)?.body;
    expect((await t.me.post("/titles/tv:9001/request", { seasons: [3] })).status).toBe(200);
    expect(sent()).toEqual({ mediaType: "tv", mediaId: 9001, seasons: [3], userId: 7 });
    // Without a choice, every season.
    await t.me.post("/titles/tv:9001/request", {});
    expect(sent()).toEqual({ mediaType: "tv", mediaId: 9001, seasons: "all", userId: 7 });
    expect((await t.me.post("/titles/tv:9001/request", { seasons: [] })).status).toBe(422);
    await t.core.stop();
  });

  test("my requests come from my own Seerr account, with their state", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    verify(t);
    await t.me.put("/integrations/seerr", seerr);
    const r = (await t.me.get("/server/requests")).body;
    expect(r.connected).toBe(true);
    expect(r.source).toBe("seerr");
    expect(
      r.items.map((i: { id: number; titleKey: string; status: string; seasons: unknown }) => [
        i.id,
        i.titleKey,
        i.status,
        i.seasons,
      ]),
    ).toEqual([
      [11, "movie:7001", "pending", null],
      [12, "tv:9001", "available", [1, 2]],
      [13, "movie:7001", "declined", null],
      [14, "tv:9001", "approved", [3]],
    ]);
    expect(r.items[0]).toMatchObject({
      title: expect.any(String),
      requestedAt: "2026-11-02T10:00:00.000Z",
      requestedBy: null,
    });
    const asked = calls.find((c) => new URL(c.url).pathname === "/api/v1/request");
    expect(new URL(asked?.url ?? "").searchParams.get("requestedBy")).toBe("7");

    // Someone without a Seerr account of their own never sees mine.
    const sam = await t.addFriend("sam");
    expect((await sam.get("/server/requests")).body).toEqual({
      connected: true,
      source: "local",
      seerrDown: false,
      items: [],
    });
    await t.core.stop();
  });

  test("without an account of my own, my requests are the ones made here; Seerr down changes nothing", async () => {
    const calls: Call[] = [];
    const library = { seerr7001: 3, down: false };
    const t = await boot(undefined, { channelSend: fakeServers(calls, library) });
    verify(t, false);
    await t.me.put("/integrations/seerr", { ...seerr, shared: true });
    expect((await t.me.get("/server/requests")).body).toEqual({
      connected: true,
      source: "local",
      seerrDown: false,
      items: [],
    });
    await t.me.post("/titles/movie:7001/request", {});
    const r = (await t.me.get("/server/requests")).body;
    expect(r.source).toBe("local");
    expect(r.items).toEqual([
      {
        id: null,
        titleKey: "movie:7001",
        title: expect.any(String),
        year: expect.anything(),
        posterPath: expect.anything(),
        seasons: null,
        status: "requested",
        requestedAt: expect.any(String),
        requestedBy: null,
      },
    ]);

    library.down = true;
    const down = await t.me.get("/server/requests");
    expect(down.status).toBe(200);
    expect(down.body.items.map((i: { titleKey: string }) => i.titleKey)).toEqual(["movie:7001"]);
    expect((await t.me.get("/titles/tv:9001/server")).body.seerr).toBeNull();
    expect((await t.me.get("/server/requests/pending")).status).toBe(502);
    await t.core.stop();
  });

  test("answers over 64 KB are read whole: a long list of requests, and a title with a large cast", async () => {
    const small = fakeServers([]);
    const padding = "x".repeat(200 * 1024);
    // Cuts an answer off at the cap it was asked with, as the real request does.
    const send = async (
      url: string,
      init: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        maxBytes?: number;
      },
    ) => {
      const r = await small(url, init);
      if (r.status !== 200) return r;
      const text = JSON.stringify({ padding, ...JSON.parse(r.text) });
      const cap = init.maxBytes ?? 64 * 1024;
      return { status: 200, text: text.slice(0, cap), truncated: text.length > cap };
    };
    const t = await boot(undefined, { channelSend: send });
    verify(t);
    await t.me.put("/integrations/seerr", seerr);
    const r = (await t.me.get("/server/requests")).body;
    expect(r).toMatchObject({ source: "seerr", seerrDown: false });
    expect(r.items).toHaveLength(4);
    expect((await t.me.get("/server/requests/pending")).status).toBe(200);
    expect((await t.me.get("/titles/tv:9001/server")).body.seerr).not.toBeNull();
    await t.core.stop();
  });

  test("when Seerr does not answer, my requests say so", async () => {
    const calls: Call[] = [];
    const library = { seerr7001: 3, down: false };
    const t = await boot(undefined, { channelSend: fakeServers(calls, library) });
    verify(t);
    await t.me.put("/integrations/seerr", seerr);
    expect((await t.me.get("/server/requests")).body.seerrDown).toBe(false);
    library.down = true;
    expect((await t.me.get("/server/requests")).body).toEqual({
      connected: true,
      source: "local",
      seerrDown: true,
      items: [],
    });
    await t.core.stop();
  });

  test("a Seerr account imported from Jellyfin, without an e-mail address, is found through my link", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    verify(t, false);
    await t.me.put("/integrations/seerr", seerr);
    linkMe(t, "jellyfin", "5F3C0B5E-8A1D-4C2B-9E7F-6A4D3C2B1A09");
    // Jellyfin's ID above has dashes and capitals; Seerr keeps it without (normalizeJellyfinGuid).
    const r = (await t.me.get("/server/requests")).body;
    expect(r.source).toBe("seerr");
    expect(r.items.map((i: { id: number; status: string }) => [i.id, i.status])).toEqual([
      [90, "approved"],
    ]);
    const made = await t.me.post("/titles/movie:7001/request", {});
    expect(made.body.asOwnAccount).toBe(true);
    expect(calls.filter((c) => c.url.endsWith("/api/v1/request")).at(-1)?.body).toEqual({
      mediaType: "movie",
      mediaId: 7001,
      userId: 9,
    });
    await t.core.stop();
  });

  test("a Seerr account imported from Plex is found through my Plex link", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    verify(t, false);
    await t.me.put("/integrations/seerr", seerr);
    linkMe(t, "plex", "account:4242");
    const r = (await t.me.get("/server/requests")).body;
    expect(r.source).toBe("seerr");
    expect(r.items.map((i: { id: number }) => i.id)).toEqual([100]);
    await t.core.stop();
  });

  test("without an account of my own, a request made here shows its state on Seerr", async () => {
    const calls: Call[] = [];
    const library = {
      seerr7001: 3,
      nextId: 31,
      byId: { 31: { status: 2, media: 3 } } as Record<number, { status: number; media: number }>,
    };
    const t = await boot(undefined, { channelSend: fakeServers(calls, library) });
    verify(t, false);
    await t.me.put("/integrations/seerr", { ...seerr, shared: true });
    await t.me.post("/titles/movie:7001/request", {});
    const r = (await t.me.get("/server/requests")).body;
    expect(r.source).toBe("local");
    expect(r.items.map((i: { id: number; status: string }) => [i.id, i.status])).toEqual([
      [31, "approved"],
    ]);
    expect(calls.some((c) => new URL(c.url).pathname === "/api/v1/request/31")).toBe(true);

    library.byId[31] = { status: 5, media: 5 };
    const done = (await t.me.get("/server/requests")).body;
    expect(done.items.map((i: { status: string }) => i.status)).toEqual(["available"]);

    // Seerr no longer knowing the request leaves what is known here.
    delete library.byId[31];
    const gone = (await t.me.get("/server/requests")).body;
    expect(gone.items.map((i: { id: number | null; status: string }) => [i.id, i.status])).toEqual([
      [null, "requested"],
    ]);
    await t.core.stop();
  });

  test("without Seerr there are no requests to list or problems to report", async () => {
    const t = await boot();
    expect((await t.me.get("/server/requests")).body).toEqual({
      connected: false,
      source: null,
      seerrDown: false,
      items: [],
    });
    expect((await t.me.get("/server/requests/pending")).status).toBe(404);
    expect(
      (await t.me.post("/titles/movie:7001/issue", { type: "video", message: "Blocky" })).status,
    ).toBe(404);
    await t.core.stop();
  });

  test("only the admin sees pending requests and approves or declines them", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    await t.me.put("/integrations/seerr", seerr);
    const sam = await t.addFriend("sam");
    expect((await sam.get("/server/requests/pending")).status).toBe(403);
    expect((await sam.post("/server/requests/21/approve", {})).status).toBe(403);
    expect(calls.some((c) => /\/request\/\d+\//.test(c.url))).toBe(false);

    const pending = (await t.me.get("/server/requests/pending")).body;
    expect(pending.items).toEqual([
      {
        id: 21,
        titleKey: "tv:9001",
        title: expect.any(String),
        year: expect.anything(),
        posterPath: expect.anything(),
        seasons: [3],
        status: "pending",
        requestedAt: "2026-11-03T10:00:00.000Z",
        requestedBy: "Sam Seerr",
      },
    ]);
    const approved = await t.me.post("/server/requests/21/approve", {});
    expect(approved.status).toBe(200);
    expect(approved.body).toEqual({ status: "approved" });
    expect(calls.at(-1)).toMatchObject({
      method: "POST",
      url: "https://seerr.lan/api/v1/request/21/approve",
    });
    expect((await t.me.post("/server/requests/21/decline", {})).body).toEqual({
      status: "declined",
    });
    // A request someone already handled in Seerr.
    const gone = await t.me.post("/server/requests/30/approve", {});
    expect(gone.status).toBe(409);
    expect(gone.body.code).toBe("conflict");
    expect((await t.me.post("/server/requests/21/delete", {})).status).toBe(422);
    await t.core.stop();
  });

  test("a problem is reported to Seerr as my own account", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, {
      channelSend: fakeServers(calls, { seerr7001: 5, film: 5 }),
    });
    verify(t);
    await t.me.put("/integrations/seerr", seerr);
    const r = await t.me.post("/titles/movie:7001/issue", {
      type: "audio",
      message: "The sound is out of sync",
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ asOwnAccount: true });
    // Seerr's API key acts as one of its users with X-API-User (server/middleware/auth.ts).
    expect(calls.find((c) => c.url.endsWith("/api/v1/issue"))).toMatchObject({
      method: "POST",
      user: "7",
      body: { issueType: 2, message: "The sound is out of sync", mediaId: 50 },
    });

    await t.me.post("/titles/tv:9001/issue", {
      type: "subtitles",
      message: "Subtitles missing",
      season: 1,
      episode: 3,
    });
    expect(calls.filter((c) => c.url.endsWith("/api/v1/issue")).at(-1)?.body).toEqual({
      issueType: 3,
      message: "Subtitles missing",
      mediaId: 51,
      problemSeason: 1,
      problemEpisode: 3,
    });
    expect(
      (await t.me.post("/titles/movie:7001/issue", { type: "noise", message: "x" })).status,
    ).toBe(422);
    await t.core.stop();
  });

  test("a problem needs the title on the server, and my own account unless the admin allows it", async () => {
    const calls: Call[] = [];
    const library = { seerr7001: 5, film: 5 };
    const t = await boot(undefined, { channelSend: fakeServers(calls, library) });
    verify(t, false);
    await t.me.put("/integrations/seerr", seerr);
    const refused = await t.me.post("/titles/movie:7001/issue", {
      type: "video",
      message: "Blocky",
    });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("no_account");
    await t.me.put("/integrations/seerr", { ...seerr, shared: true });
    const shared = await t.me.post("/titles/movie:7001/issue", {
      type: "other",
      message: "Wrong film",
    });
    expect(shared.body).toEqual({ asOwnAccount: false });
    expect(calls.filter((c) => c.url.endsWith("/api/v1/issue")).at(-1)?.user).toBeUndefined();

    library.film = 3;
    const missing = await t.me.post("/titles/movie:7001/issue", { type: "video", message: "x" });
    expect(missing.status).toBe(409);
    expect(missing.body.code).toBe("not_on_server");
    await t.core.stop();
  });

  test("without Seerr nothing can be requested", async () => {
    const t = await boot();
    expect((await t.me.get("/titles/movie:7001/server")).body).toEqual({
      canRequest: false,
      seerr: null,
      library: null,
    });
    expect((await t.me.post("/titles/movie:7001/request", {})).status).toBe(404);
    await t.core.stop();
  });

  test("posters get labels from the whole lists; the strongest one wins", async () => {
    const calls: Call[] = [];
    const t = await boot(undefined, { channelSend: fakeServers(calls) });
    const keys = "movie:7001,tv:1399,movie:500,movie:600,movie:601,movie:9";
    expect((await t.me.get(`/server/labels?keys=${keys}`)).body).toEqual({
      connected: false,
      labels: {},
    });
    await t.me.put("/integrations/seerr", { url: "https://seerr.lan", apiKey: "good-key-123" });
    await t.me.put("/integrations/radarr", { url: "https://radarr.lan", apiKey: "good-key-123" });
    const r = await t.me.get(`/server/labels?keys=${keys},nonsense`);
    expect(r.body).toEqual({
      connected: true,
      labels: {
        "movie:7001": "requested",
        "tv:1399": "partial",
        "movie:500": "requested",
        "movie:600": "available",
      },
    });
    // The lists are read once and then kept a while.
    const lists = calls.filter((c) => c.url.includes("/api/v1/media?")).length;
    await t.me.get(`/server/labels?keys=${keys}`);
    expect(calls.filter((c) => c.url.includes("/api/v1/media?")).length).toBe(lists);
    await t.core.stop();
  });

  test("a request that reaches the server is announced once to whoever asked", async () => {
    const calls: Call[] = [];
    const library = { seerr7001: 2 };
    const t = await boot(undefined, { channelSend: fakeServers(calls, library) });
    t.core.dbs.app
      .prepare(
        "UPDATE user SET email = 'rowan@example.test', email_verified = 1 WHERE username = 'rowan'",
      )
      .run();
    await t.me.put("/integrations/seerr", { url: "https://seerr.lan", apiKey: "good-key-123" });
    await t.me.post("/titles/movie:7001/request", {});
    expect(await t.core.arr.newlyAvailable()).toEqual([]);

    library.seerr7001 = 5;
    const ready = await t.core.arr.newlyAvailable();
    expect(ready).toEqual([
      { userId: expect.any(String), titleKey: "movie:7001", requestedAt: expect.any(Number) },
    ]);
    for (const r of ready) await t.core.notifications.announceOnServer(r.userId, r.titleKey);
    expect(await t.core.arr.newlyAvailable()).toEqual([]);

    const list = (await t.me.get("/notifications")).body;
    expect(list.items.map((i: { kind: string; titleKey: string }) => [i.kind, i.titleKey])).toEqual(
      [["on_server", "movie:7001"]],
    );
    // Asking again does not announce it twice.
    await t.core.notifications.announceOnServer(ready[0]?.userId ?? "", "movie:7001");
    expect((await t.me.get("/notifications")).body.items).toHaveLength(1);
    await t.core.stop();
  });
});
