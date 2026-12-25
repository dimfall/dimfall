import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { importId, uuidv7 } from "@dimfall/core";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot as bootPublic } from "./public-instance.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const KEY = "good-key-123";
type Item = Record<string, unknown> & { Id: string; savedAt: number };

/** A Jellyfin 12 that answers like the real one, from items the test changes. */
/** What is stopped halfway and what plays now, for Continue watching and Now playing. */
type Live = {
  resume: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
  /** What the library has besides the played items: the series, episodes nobody played yet. */
  library: Item[];
  /** Write back as the server saw it: "played e2", "unplayed e2". */
  marks: string[];
  /** The next mark is applied, but its answer is lost on the way back. */
  loseNextAnswer?: boolean;
  /** A series that answers no children (Jellyfin 10.11 with an .nfo-only library). */
  hideChildren?: boolean;
  clock: () => number;
};

/** The Playback Reporting plugin: installed or not, its rows, how many it gives at most per answer. */
type PlaybackRow = { UserId: string; ItemId: string; DateCreated: string; PlayDuration: number };
type Plugin = {
  installed: boolean;
  rows: PlaybackRow[];
  fail: boolean;
  /** Answers left that fail as a real plugin does while it writes ("database is locked", 500). */
  busy: number;
  cap: number;
  sql: string[];
  /** Answer integer columns as JSON numbers instead of text. */
  numbers: boolean;
};
const PLUGIN_ID = "5c534381-91a3-43cb-907a-35aa02eb9d2c";

/** The people who can sign in on the fake server, with their passwords. */
const PEOPLE = [
  { Id: "u1", Name: "robin", Pw: "robin's long secret" },
  { Id: "u2", Name: "sam", Pw: "sam secret 42" },
];
/** The session token the fake hands out on a sign-in. */
const SESSION = "session-token-7f3a9c";
/** Sign-ins the fake saw, and the session tokens it was asked to log out. */
type SignIns = { headers: Record<string, string>[]; bodies: unknown[]; logouts: string[] };
/** Failures the test turns on: item pages that fail, a sign-in that is down or answers oddly. */
type Flaky = { items: number; signIn?: "down" | "odd" | undefined };

function fakeJellyfin(
  items: Item[],
  calls: string[],
  flaky: Flaky,
  live: Live,
  signIns: SignIns,
  plugin: Plugin = {
    installed: false,
    rows: [],
    fail: false,
    busy: 0,
    cap: 1000,
    sql: [],
    numbers: false,
  },
) {
  return async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string; maxBytes?: number },
  ) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    // As `outgoing` does: an answer over the cap (64 KB unless the call allows more) is cut off.
    const ok = (v: unknown) => {
      const text = JSON.stringify(v);
      const cap = init.maxBytes ?? 64 * 1024;
      return text.length > cap
        ? { status: 200, text: text.slice(0, cap), truncated: true }
        : { status: 200, text };
    };
    // A sign-in carries no token, only who the client is (Jellyfin 12.4 OpenAPI; Emby UserService).
    if (u.pathname === "/Users/AuthenticateByName" && init.method === "POST") {
      signIns.headers.push(init.headers ?? {});
      if (flaky.signIn === "down") return { status: 503, text: "" };
      // A session, but no user to go with it.
      if (flaky.signIn === "odd") return ok({ AccessToken: SESSION, User: { Name: "?" } });
      const b = JSON.parse(init.body ?? "{}") as { Username?: string; Pw?: string };
      signIns.bodies.push(b);
      const known = PEOPLE.find((p) => p.Name.toLowerCase() === b.Username?.toLowerCase());
      // Answered differently here on purpose: ours must still say the same thing for both.
      if (!known) return { status: 403, text: "No such user" };
      if (known.Pw !== b.Pw) return { status: 401, text: "Invalid password" };
      const who = known;
      return ok({
        User: { Id: who.Id, Name: who.Name, ServerId: "srv1" },
        SessionInfo: { Id: "sess1", UserId: who.Id },
        AccessToken: SESSION,
        ServerId: "srv1",
      });
    }
    if (u.pathname === "/Sessions/Logout" && init.method === "POST") {
      const h = init.headers ?? {};
      const token = /Token="([^"]+)"/.exec(h.authorization ?? "")?.[1] ?? h["x-emby-token"] ?? "";
      signIns.logouts.push(token);
      return { status: 204, text: "" };
    }
    const jellyfin = init.headers?.authorization?.includes(`Token="${KEY}"`);
    const emby = init.headers?.["x-emby-token"] === KEY;
    if (!jellyfin && !emby) return { status: 401, text: "" };
    // Emby keeps the user in the path, as Jellyfin did before 10.9.
    const inPath = /^\/Users\/(u\d)\/Items$/.exec(u.pathname)?.[1];
    // Emby's lists leave out the play date, and count 0, unless `fields` asks for them.
    const embyBare =
      emby &&
      !(
        u.searchParams.get("fields")?.includes("UserDataLastPlayedDate") &&
        u.searchParams.get("fields")?.includes("UserDataPlayCount")
      );
    const shape = ({ savedAt: _s, ...i }: Item) =>
      embyBare && i.UserData
        ? { ...i, UserData: { PlayCount: 0, Played: (i.UserData as { Played?: boolean }).Played } }
        : i;
    if (emby && inPath) {
      u.pathname = "/Items";
      u.searchParams.set("userId", inPath);
    }
    // A real server with plugins: every installed plugin, with all its changelogs, in /System/Info.
    if (u.pathname === "/System/Info") {
      return ok({
        ServerName: "Home",
        Version: "12.3.0",
        CompletedInstallations: Array.from({ length: 40 }, (_, i) => ({
          Name: `Plugin ${i}`,
          Changelog: "A long changelog. ".repeat(200),
        })),
      });
    }
    if (u.pathname === "/System/Info/Public") {
      return ok({ Id: "0f8b2c1a93d44e0b8b7a1c2d3e4f5a6b", ServerName: "Home", Version: "12.3.0" });
    }
    // Marking played or unplayed: Jellyfin 10.9+ and Emby, as their API documents say.
    const mark =
      /^\/UserPlayedItems\/([^/]+)$/.exec(u.pathname)?.[1] ??
      /^\/Users\/u\d\/PlayedItems\/([^/]+)$/.exec(u.pathname)?.[1];
    if (mark && (init.method === "POST" || init.method === "DELETE")) {
      const it = [...items, ...live.library].find((i) => i.Id === mark);
      if (!it) return { status: 404, text: "" };
      const played = init.method === "POST";
      const date = u.searchParams.get("datePlayed");
      const before = (it.UserData as { PlayCount?: number } | undefined)?.PlayCount ?? 0;
      it.UserData = played
        ? {
            PlayCount: before + 1,
            LastPlayedDate: date ?? new Date(live.clock()).toISOString(),
            Played: true,
          }
        : { PlayCount: 0, Played: false };
      it.savedAt = live.clock();
      if (!items.includes(it)) items.push(it);
      live.marks.push(`${played ? "played" : "unplayed"} ${mark}`);
      if (live.loseNextAnswer) {
        live.loseNextAnswer = false;
        return { status: 502, text: "" };
      }
      return ok(it.UserData);
    }
    if (u.pathname === "/Sessions") return ok(live.sessions);
    if (u.pathname === "/Plugins") {
      return ok([
        { Name: "Webhook", Id: "71552a5a-5c5c-4350-a2ae-ebe451a30173", Status: "Active" },
        ...(plugin.installed
          ? [{ Name: "Playback Reporting", Id: PLUGIN_ID, Version: "19.0.0.0", Status: "Active" }]
          : []),
      ]);
    }
    if (u.pathname === "/user_usage_stats/submit_custom_query") {
      if (!plugin.installed) return { status: 404, text: "" };
      if (plugin.fail) return { status: 500, text: "" };
      if (plugin.busy > 0) {
        plugin.busy--;
        return { status: 500, text: "Error processing request." };
      }
      // The plugin runs the SQL it is given; this one understands the one query we send.
      const sql = (JSON.parse(init.body ?? "{}") as { CustomQueryString?: string })
        .CustomQueryString;
      plugin.sql.push(sql ?? "");
      const user = /UserId = '([^']*)'/.exec(sql ?? "")?.[1];
      const after = Number(/rowid > (\d+)/.exec(sql ?? "")?.[1] ?? 0);
      const limit = Number(/LIMIT (\d+)/.exec(sql ?? "")?.[1] ?? 0);
      const rows = plugin.rows
        .map((r, i) => ({ ...r, rowid: i + 1 }))
        .filter((r) => r.UserId === user && r.rowid > after)
        .slice(0, Math.min(limit, plugin.cap));
      if (!rows.length) {
        return ok({ colums: [], results: [], message: "Query executed, no data returned." });
      }
      return ok({
        colums: ["RowId", "DateCreated", "ItemId", "PlayDuration"],
        results: rows.map((r) => [
          plugin.numbers ? r.rowid : String(r.rowid),
          r.DateCreated,
          r.ItemId,
          plugin.numbers ? r.PlayDuration : String(r.PlayDuration),
        ]),
        message: "",
      });
    }
    if (u.pathname === "/Items" && u.searchParams.get("filters") === "IsResumable") {
      return ok({ Items: live.resume, TotalRecordCount: live.resume.length });
    }
    if (u.pathname === "/Users") {
      return ok([
        { Id: "u1", Name: "robin" },
        { Id: "u2", Name: "sam" },
      ]);
    }
    if (u.pathname === "/Items" && ["u1", "u2"].includes(u.searchParams.get("userId") ?? "")) {
      const all = [...items, ...live.library];
      const term = u.searchParams.get("searchTerm");
      if (term) {
        const types = (u.searchParams.get("includeItemTypes") ?? "").split(",");
        const hits = all.filter(
          (i) =>
            types.includes(String(i.Type)) &&
            String(i.Name).toLowerCase().includes(term.toLowerCase()),
        );
        return ok({ Items: hits.map(shape), TotalRecordCount: hits.length });
      }
      const parent = u.searchParams.get("parentId");
      if (parent) {
        const season = Number(u.searchParams.get("parentIndexNumber"));
        // Jellyfin 10.11: a series that shows no children.
        const hits = live.hideChildren
          ? []
          : all.filter(
              (i) =>
                i.Type === "Episode" && i.SeriesId === parent && i.ParentIndexNumber === season,
            );
        return ok({ Items: hits.map(shape), TotalRecordCount: hits.length });
      }
      // Episodes asked for by season and number, with no parent.
      const wantNumber = u.searchParams.get("indexNumber");
      if (u.searchParams.get("includeItemTypes") === "Episode" && wantNumber) {
        const season = Number(u.searchParams.get("parentIndexNumber"));
        // The server may ignore a filter: the number is not applied here.
        const hits = all.filter((i) => i.Type === "Episode" && i.ParentIndexNumber === season);
        return ok({ Items: hits.map(shape), TotalRecordCount: hits.length });
      }
      const ids = u.searchParams.get("ids");
      if (ids) {
        const want = ids.split(",");
        return ok({ Items: all.filter((i) => want.includes(i.Id)).map(shape) });
      }
      if (flaky.items > 0) {
        flaky.items--;
        return { status: 503, text: "" };
      }
      // Jellyfin 10.11 and later: this filter is the item's own save date, not the viewing's.
      const since = u.searchParams.get("minDateLastSavedForUser");
      const shown = items.filter((i) => !since || i.savedAt > Date.parse(since));
      const playedAt = (i: Item) =>
        Date.parse(
          String((i.UserData as { LastPlayedDate?: string } | undefined)?.LastPlayedDate),
        ) || 0;
      if (u.searchParams.get("sortBy") === "DatePlayed")
        shown.sort((a, b) => playedAt(b) - playedAt(a));
      const from = Number(u.searchParams.get("startIndex") ?? 0);
      const limit = Number(u.searchParams.get("limit") ?? shown.length);
      return ok({
        Items: shown.slice(from, from + limit).map(shape),
        TotalRecordCount: shown.length,
      });
    }
    return { status: 404, text: "" };
  };
}

const played = (count: number, at: string) => ({
  PlayCount: count,
  LastPlayedDate: at,
  Played: true,
});

type Extra = (
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; text: string }> | undefined;

async function setup(extra?: Extra) {
  const T0 = Date.UTC(2026, 9, 16, 20);
  const items: Item[] = [
    {
      Id: "f1",
      Name: "Northbound",
      Type: "Movie",
      ProductionYear: 2019,
      ProviderIds: { Tmdb: "7001" },
      RunTimeTicks: 72_000_000_000,
      UserData: played(2, "2026-09-01T20:00:00.0000000Z"),
      savedAt: T0 - 1000,
    },
    {
      Id: "e1",
      Name: "Episode 1",
      Type: "Episode",
      SeriesId: "s1",
      SeriesName: "The Lantern Keepers",
      ParentIndexNumber: 1,
      IndexNumber: 1,
      ProviderIds: {},
      RunTimeTicks: 13_200_000_000,
      UserData: played(1, "2026-09-02T20:00:00.0000000Z"),
      savedAt: T0 - 1000,
    },
    {
      Id: "e9",
      Name: "Not there",
      Type: "Episode",
      SeriesId: "s1",
      SeriesName: "The Lantern Keepers",
      ParentIndexNumber: 1,
      IndexNumber: 9,
      UserData: played(1, "2026-09-03T20:00:00.0000000Z"),
      savedAt: T0 - 1000,
    },
    {
      Id: "x1",
      Name: "Nothing Real",
      Type: "Movie",
      ProductionYear: 1901,
      ProviderIds: {},
      UserData: played(1, "2026-09-04T20:00:00.0000000Z"),
      savedAt: T0 - 1000,
    },
  ];
  const calls: string[] = [];
  const flaky: Flaky = { items: 0 };
  const signIns: SignIns = { headers: [], bodies: [], logouts: [] };
  const live: Live = {
    resume: [],
    sessions: [],
    library: [
      {
        Id: "s1",
        Name: "The Lantern Keepers",
        Type: "Series",
        ProductionYear: 2021,
        ProviderIds: { Tmdb: "9001", Tvdb: "390001" },
        savedAt: 0,
      },
      {
        Id: "e2",
        Name: "Episode 2",
        Type: "Episode",
        SeriesId: "s1",
        SeriesName: "The Lantern Keepers",
        ParentIndexNumber: 1,
        IndexNumber: 2,
        savedAt: 0,
      },
      {
        Id: "e3",
        Name: "Episode 3",
        Type: "Episode",
        SeriesId: "s1",
        SeriesName: "The Lantern Keepers",
        ParentIndexNumber: 1,
        IndexNumber: 3,
        savedAt: 0,
      },
    ],
    marks: [],
    clock: () => T0,
  };
  const plugin: Plugin = {
    installed: false,
    rows: [],
    fail: false,
    busy: 0,
    cap: 1000,
    sql: [],
    numbers: false,
  };
  const t = await boot(T0, {
    channelSend: (async (url: string, init: never) =>
      extra?.(url, init) ??
      fakeJellyfin(items, calls, flaky, live, signIns, plugin)(url, init)) as never,
  });
  live.clock = () => t.now();
  const rowan = (
    t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'rowan'").get() as { id: string }
  ).id;
  const viewings = () =>
    t.core.dbs.app
      .prepare(
        "SELECT title_key AS k, episode_id AS e, watched_at AS at, precision AS p FROM watch_events WHERE source IN ('jellyfin', 'emby') ORDER BY title_key, watched_at",
      )
      .all() as { k: string; e: number | null; at: number | null; p: string }[];
  const media = () => {
    if (!t.core.media) throw new Error("No media servers here");
    return t.core.media;
  };
  return { t, items, calls, rowan, viewings, T0, flaky, media, live, signIns, plugin };
}

/** The history comes in in the background after linking (a busy plugin is asked again: seconds). */
async function imported(t: Awaited<ReturnType<typeof setup>>["t"]) {
  for (let i = 0; i < 400; i++) {
    const s = (await t.me.get("/media-servers")).body.servers[0];
    if (s?.links[0]?.importedAt) return s;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("The history never came in");
}

describe("Jellyfin", () => {
  test("only an admin connects, and only a server that answers; the key is never shown", async () => {
    const { t } = await setup();
    const sam = await t.addFriend("sam");
    const body = { kind: "jellyfin", url: "https://jellyfin.lan", apiKey: KEY };
    expect((await sam.post("/media-servers", body)).status).toBe(403);
    expect((await t.me.post("/media-servers", { ...body, apiKey: "bad-key-000" })).status).toBe(
      422,
    );
    const r = await t.me.post("/media-servers", { ...body, url: "https://jellyfin.lan/" });
    expect(r.body.servers).toEqual([
      expect.objectContaining({
        kind: "jellyfin",
        url: "https://jellyfin.lan",
        name: "Home",
        version: "12.3.0",
        links: [],
        unmatched: 0,
      }),
    ]);
    expect(JSON.stringify(r.body)).not.toContain(KEY);
    await t.core.stop();
  });

  test("linking brings the history in: one dated viewing, the rest undated; misses are queued", async () => {
    const { t, rowan, viewings } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    expect((await t.me.get(`/media-servers/${id}/users`)).body.users).toEqual([
      { id: "u1", name: "robin" },
      { id: "u2", name: "sam" },
    ]);
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    const s = await imported(t);
    expect(s.links[0]).toMatchObject({ userName: "Rowan", remoteName: "robin" });

    expect(viewings()).toEqual([
      { k: "movie:7001", e: null, at: null, p: "unknown" },
      { k: "movie:7001", e: null, at: Date.parse("2026-09-01T20:00:00Z"), p: "day" },
      { k: "tv:9001", e: 900_101, at: Date.parse("2026-09-02T20:00:00Z"), p: "day" },
    ]);
    const queue = (await t.me.get("/media-servers/unmatched")).body.items;
    expect(queue.map((q: { label: string; reason: string }) => [q.label, q.reason]).sort()).toEqual(
      [
        ["Nothing Real (1901)", "title"],
        ["The Lantern Keepers · S1E9", "episode"],
      ],
    );
    expect(s.unmatched).toBe(2);
    await t.core.stop();
  });

  test("a first import of more than 40 unknown films brings every one of them in", async () => {
    const { t, rowan, items, viewings } = await setup();
    server.use(
      http.get("https://api.themoviedb.org/3/movie/:id", ({ params }) =>
        HttpResponse.json({
          id: Number(params.id),
          title: `Film ${params.id}`,
          original_title: `Film ${params.id}`,
          original_language: "en",
          release_date: "2019-05-01",
          runtime: 100,
          status: "Released",
          genres: [],
        }),
      ),
    );
    for (let i = 0; i < 45; i++) {
      items.push({
        Id: `bulk${i}`,
        Name: `Film ${300_000 + i}`,
        Type: "Movie",
        ProductionYear: 2019,
        ProviderIds: { Tmdb: String(300_000 + i) },
        UserData: played(1, "2026-09-05T20:00:00.0000000Z"),
        savedAt: t.now() - 1000,
      });
    }
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    // TMDB's rate limiter reads the test clock, which stands still: keep it moving.
    const timer = setInterval(() => t.tick(50), 5);
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    clearInterval(timer);
    expect(viewings().filter((v) => v.k.startsWith("movie:3"))).toHaveLength(45);
    await t.core.stop();
  });

  test("the poll asks only for what changed, and records a new viewing at its moment, once", async () => {
    const { t, rowan, viewings, items, calls, media } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const before = viewings().length;

    t.tick(10 * 60_000);
    const e1 = items.find((i) => i.Id === "e1") as Item;
    e1.UserData = played(2, "2026-10-16T20:05:00.0000000Z");
    // Jellyfin 10.11 and later leave the item's save date as it was after a viewing, and a
    // library scan moves it for an item watched long ago.
    (items.find((i) => i.Id === "f1") as Item).savedAt = t.now();
    await media().poll();
    expect(calls.at(-2)).toContain("sortBy=DatePlayed");
    expect(calls.at(-2)).not.toContain("minDateLastSavedForUser=");
    expect(viewings()).toHaveLength(before + 1);
    expect(viewings()).toContainEqual({
      k: "tv:9001",
      e: 900_101,
      at: Date.parse("2026-10-16T20:05:00Z"),
      p: "exact",
    });

    t.tick(5 * 60_000);
    await media().poll();
    expect(viewings()).toHaveLength(before + 1);
    await t.core.stop();
  });

  test("a long film still arrives when the server dates it by its start (Jellyfin 10.10, 10.11)", async () => {
    const { t, rowan, viewings, items, media } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const before = viewings().length;

    // The film starts, the polls go on, and it only becomes played near the end.
    const started = t.now();
    for (let i = 0; i < 22; i++) {
      t.tick(5 * 60_000);
      await media().poll();
    }
    const f1 = items.find((i) => i.Id === "f1") as Item;
    f1.UserData = played(4, new Date(started).toISOString());
    await media().poll();
    expect(viewings()).toHaveLength(before + 1);
    expect(viewings()).toContainEqual({ k: "movie:7001", e: null, at: started, p: "exact" });

    t.tick(5 * 60_000);
    await media().poll();
    expect(viewings()).toHaveLength(before + 1);
    await t.core.stop();
  });

  test("a queued viewing can be left out; unlinking and disconnecting keep the viewings", async () => {
    const { t, rowan, viewings } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const after = (await t.me.post(`/media-servers/${id}/unmatched/${rowan}/x1/ignore`, {})).body;
    expect(after.items.map((i: { itemId: string }) => i.itemId)).toEqual(["e9"]);
    expect((await t.me.post("/media-servers/unmatched/retry", {})).body.items).toHaveLength(1);

    await t.me.del(`/media-servers/${id}/links/${rowan}`, undefined);
    expect((await t.me.del(`/media-servers/${id}`, undefined)).body.servers).toEqual([]);
    expect(viewings()).toHaveLength(3);
    await t.core.stop();
  });

  test("the admin picks the film by hand: it counts now, for later viewings, and for everyone", async () => {
    const { t, rowan, viewings, items, media } = await setup();
    const sam = await t.addFriend("sam");
    const samId = (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as { id: string }
    ).id;
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const queue = (await t.me.get("/media-servers/unmatched")).body.items;
    const x1 = queue.find((q: { itemId: string }) => q.itemId === "x1");
    // The queue says what to look for: the film's own name and year.
    expect(x1).toMatchObject({ kind: "movie", search: { title: "Nothing Real", year: 1901 } });

    const path = `/media-servers/${id}/unmatched/${rowan}/x1/match`;
    expect((await sam.post(path, { titleKey: "movie:7001" })).status).toBe(403);
    expect((await t.me.post(path, { titleKey: "tv:9001" })).status).toBe(422);
    expect((await t.me.post(path, { titleKey: "nonsense" })).status).toBe(422);
    expect(
      (
        await t.me.post(`/media-servers/${id}/unmatched/${rowan}/nope/match`, {
          titleKey: "movie:7001",
        })
      ).status,
    ).toBe(404);

    const before = viewings().length;
    const after = (await t.me.post(path, { titleKey: "movie:7001" })).body;
    expect(after.items.map((i: { itemId: string }) => i.itemId)).toEqual(["e9"]);
    expect(viewings()).toHaveLength(before + 1);
    expect(viewings()).toContainEqual({
      k: "movie:7001",
      e: null,
      at: Date.parse("2026-09-04T20:00:00Z"),
      p: "day",
    });

    // A new viewing of the same item is matched with the choice, without the queue.
    t.tick(10 * 60_000);
    const x = items.find((i) => i.Id === "x1") as Item;
    x.UserData = played(2, "2026-10-16T20:05:00.0000000Z");
    x.savedAt = t.now();
    await media().poll();
    expect(viewings()).toHaveLength(before + 2);

    // Someone else on the server who watched it is matched with the same choice.
    await t.me.put(`/media-servers/${id}/links/${samId}`, { remoteUserId: "u2" });
    for (let i = 0; i < 100; i++) {
      const s = (await t.me.get("/media-servers")).body.servers[0];
      if (s.links.every((l: { importedAt: string | null }) => l.importedAt)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const samMovies = t.core.dbs.app
      .prepare(
        "SELECT count(*) AS n FROM watch_events WHERE user_id = ? AND title_key = 'movie:7001' AND source = 'jellyfin'",
      )
      .get(samId) as { n: number };
    // Two of his items are this one film (f1 and the chosen x1, two plays each): one set of viewings.
    expect(samMovies.n).toBe(2);
    expect(
      (await t.me.get("/media-servers/unmatched")).body.items.map(
        (i: { itemId: string }) => i.itemId,
      ),
    ).toEqual(["e9", "e9"]);

    // A missing episode stays: the series is right, the episode is not there.
    const e9 = await t.me.post(`/media-servers/${id}/unmatched/${rowan}/e9/match`, {
      titleKey: "tv:9001",
    });
    expect(e9.status).toBe(200);
    expect(e9.body.items).toHaveLength(2);
    await t.core.stop();
  });

  test("Continue watching and Now playing: matched, mine only, and nothing without a server", async () => {
    const { t, rowan, live, calls } = await setup();
    const sam = await t.addFriend("sam");
    // Standalone first: nobody linked, nothing asked.
    expect((await t.me.get("/me/now-watching")).body).toEqual({ items: [] });
    expect(calls).toEqual([]);

    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const episode = (n: number, position: number) => ({
      Id: `e${n}`,
      Name: `Episode ${n}`,
      Type: "Episode",
      SeriesId: "s1",
      SeriesName: "The Lantern Keepers",
      ParentIndexNumber: 1,
      IndexNumber: n,
      RunTimeTicks: 30_000_000_000,
      UserData: { PlaybackPositionTicks: position, PlayCount: 0, Played: false },
    });
    live.resume = [
      {
        Id: "f1",
        Name: "Northbound",
        Type: "Movie",
        ProductionYear: 2019,
        ProviderIds: { Tmdb: "7001" },
        RunTimeTicks: 60_000_000_000,
        UserData: { PlaybackPositionTicks: 15_000_000_000, PlayCount: 0, Played: false },
      },
      // Playing now as well: listed once, as playing.
      episode(1, 10_000_000_000),
      // Not started: not something to continue.
      {
        ...episode(2, 0),
      },
    ];
    live.sessions = [
      {
        UserId: "u1",
        NowPlayingItem: episode(1, 0),
        PlayState: { PositionTicks: 15_000_000_000 },
        // A real client's device profile: large enough to pass a short answer's cap.
        Capabilities: { DeviceProfile: "x".repeat(80_000) },
      },
      // Someone else on the server.
      { UserId: "u2", NowPlayingItem: episode(1, 0), PlayState: { PositionTicks: 1 } },
    ];
    const r = await t.me.get("/me/now-watching");
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([
      expect.objectContaining({
        titleKey: "tv:9001",
        kind: "tv",
        episodeId: 900_101,
        season: 1,
        number: 1,
        progress: 0.5,
        playing: true,
        server: "Home",
      }),
      expect.objectContaining({
        titleKey: "movie:7001",
        kind: "movie",
        episodeId: null,
        progress: 0.25,
        playing: false,
      }),
    ]);
    expect(r.body.items[0].title).toBeTruthy();
    // Sam is linked to nothing and sees nothing of mine.
    expect((await sam.get("/me/now-watching")).body.items).toEqual([]);
    expect((await t.app.request("/api/v1/me/now-watching")).status).toBe(401);
    await t.core.stop();
  });

  test("the webhook: a secret address that only makes the poll run now", async () => {
    const { t, rowan, items, viewings, calls } = await setup();
    const sam = await t.addFriend("sam");
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const hook = (path: string, body = "{}") =>
      t.app.request(path, {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
      });

    expect((await t.me.get(`/media-servers/${id}/webhook`)).body).toEqual({
      path: null,
      url: null,
    });
    expect((await sam.put(`/media-servers/${id}/webhook`, { on: true })).status).toBe(403);
    const on = (await t.me.put(`/media-servers/${id}/webhook`, { on: true })).body;
    expect(on.path).toMatch(new RegExp(`^/hooks/media/${id}/[A-Za-z0-9_-]{32}$`));
    expect((await t.me.get("/media-servers")).body.servers[0].webhook).toBe(true);
    expect((await t.me.get(`/media-servers/${id}/webhook`)).body.path).toBe(on.path);

    // A wrong secret, or another server's: nothing happens, and nothing tells which.
    expect((await hook(`/hooks/media/${id}/wrong`)).status).toBe(404);
    expect((await hook(`/hooks/media/00000000-0000-4000-8000-000000000000/x`)).status).toBe(404);

    // Played now: the webhook's body is ignored (even a lie), the server is asked.
    t.tick(2 * 60_000);
    const e1 = items.find((i) => i.Id === "e1") as Item;
    e1.UserData = played(2, "2026-10-16T20:01:00.0000000Z");
    e1.savedAt = t.now();
    // A second server with someone linked: a call for the first must not poll it.
    const other = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf2.lan", apiKey: KEY })
    ).body.servers.find((s: { url: string }) => s.url === "https://jf2.lan").id;
    const samId = (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as { id: string }
    ).id;
    await t.me.put(`/media-servers/${other}/links/${samId}`, { remoteUserId: "u2" });
    for (let i = 0; i < 100; i++) {
      const s = (await t.me.get("/media-servers")).body.servers;
      if (
        s.every((x: { links: { importedAt: string | null }[] }) =>
          x.links.every((l) => l.importedAt),
        )
      )
        break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const cursor = (serverId: string) =>
      (
        t.core.dbs.app
          .prepare("SELECT cursor FROM media_links WHERE server_id = ?")
          .get(serverId) as { cursor: number | null }
      ).cursor;
    const otherBefore = cursor(other);
    const before = viewings().length;
    const asked = calls.length;

    // A burst of calls is one job in the queue.
    for (let i = 0; i < 3; i++) {
      expect(
        (await hook(on.path, JSON.stringify({ NotificationType: "PlaybackStop", ItemId: "f1" })))
          .status,
      ).toBe(204);
    }
    const hooks = () =>
      (
        t.core.dbs.catalog
          .prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'media.hook'")
          .get() as { n: number }
      ).n;
    expect(hooks()).toBe(1);
    for (let i = 0; i < 20 && hooks() > 0; i++) await t.core.queue.runOne();
    expect(hooks()).toBe(0);
    expect(viewings()).toHaveLength(before + 1);
    expect(calls.slice(asked).some((c) => c.includes("sortBy=DatePlayed"))).toBe(true);
    expect(cursor(other)).toBe(otherBefore);

    // A new address replaces the old one; off is off.
    const again = (await t.me.put(`/media-servers/${id}/webhook`, { on: true })).body;
    expect(again.path).not.toBe(on.path);
    expect((await hook(on.path)).status).toBe(404);
    await t.me.put(`/media-servers/${id}/webhook`, { on: false });
    expect((await hook(again.path)).status).toBe(404);
    expect(
      (await t.me.get("/media-servers")).body.servers.find((s: { id: string }) => s.id === id)
        .webhook,
    ).toBe(false);
    await t.core.stop();
  });

  test("the webhook does not restart a first import that has not come in", async () => {
    const { t, rowan, flaky, media } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    flaky.items = 1;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    for (let i = 0; i < 50 && flaky.items > 0; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 50));
    expect((await t.me.get("/media-servers")).body.servers[0].links[0].importedAt).toBeNull();
    await media().poll(id, { importsToo: false });
    expect((await t.me.get("/media-servers")).body.servers[0].links[0].importedAt).toBeNull();
    await t.core.stop();
  });

  test("on a public instance there is no webhook", async () => {
    const t = await bootPublic();
    const r = await t.app.request("/hooks/media/00000000-0000-4000-8000-000000000000/x", {
      method: "POST",
    });
    expect(r.status).toBe(404);
    await t.core.stop();
  });

  test("the admin chooses what new links start with; existing links never change", async () => {
    const { t, rowan } = await setup();
    const added = await t.me.post("/media-servers", {
      kind: "jellyfin",
      url: "https://jf.lan",
      apiKey: KEY,
    });
    expect(added.body.servers[0].writeBackDefault).toBe(false);
    const id = added.body.servers[0].id;
    const links = async () =>
      Object.fromEntries(
        (await t.me.get("/media-servers")).body.servers[0].links.map(
          (l: { userId: string; writeBack: boolean }) => [l.userId, l.writeBack],
        ),
      );
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);

    const sam = await t.addFriend("sam");
    const samId = (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as { id: string }
    ).id;
    const path = `/media-servers/${id}/link-defaults`;
    expect((await sam.put(path, { writeBack: true })).status).toBe(403);
    const on = await t.me.put(path, { writeBack: true });
    expect(on.status).toBe(200);
    expect(on.body.servers[0].writeBackDefault).toBe(true);
    expect(await links()).toEqual({ [rowan]: false });

    await t.me.put(`/media-servers/${id}/links/${samId}`, { remoteUserId: "u2" });
    expect(await links()).toEqual({ [rowan]: false, [samId]: true });

    // Their own choice stays, also when the admin links them again.
    await sam.put(`/me/media-servers/${id}/write-back`, { on: false });
    await t.me.put(`/media-servers/${id}/links/${samId}`, { remoteUserId: "u2" });
    expect((await links())[samId]).toBe(false);
    await t.me.put(path, { writeBack: false });
    expect(await links()).toEqual({ [rowan]: false, [samId]: false });

    const gone = "/media-servers/00000000-0000-4000-8000-000000000000/link-defaults";
    expect((await t.me.put(gone, { writeBack: true })).status).toBe(404);
    await t.core.stop();
  });

  test("write back: my marks reach the server once, undo marks it unplayed, nothing echoes", async () => {
    const { t, rowan, live, viewings, items, media } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const jobs = () =>
      (
        t.core.dbs.catalog
          .prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'media.writeback'")
          .get() as { n: number }
      ).n;
    // Write back waits a few seconds, so a mark and its quick undo are one write.
    const runJobs = async () => {
      t.tick(10_000);
      for (let i = 0; i < 40 && jobs() > 0; i++) await t.core.queue.runOne();
    };
    const mark = async (
      titleKey: string,
      episodeId: number | null,
      o: { source?: string; at?: number } = {},
    ) => {
      const eventId = uuidv7();
      await t.me.post("/events", {
        events: [
          {
            id: eventId,
            titleKey,
            episodeId,
            watchedAt: new Date(o.at ?? t.now()).toISOString(),
            precision: "exact",
            ...(o.source ? { source: o.source } : {}),
          },
        ],
      });
      return eventId;
    };

    // Off by default: nothing is queued, nothing written.
    await mark("tv:9001", 900_101);
    expect(jobs()).toBe(0);

    const mine = (await t.me.put(`/me/media-servers/${id}/write-back`, { on: true })).body;
    expect(mine.servers).toEqual([
      expect.objectContaining({
        kind: "jellyfin",
        link: expect.objectContaining({ writeBack: true }),
      }),
    ]);
    const sam = await t.addFriend("sam");
    expect((await sam.put(`/me/media-servers/${id}/write-back`, { on: true })).status).toBe(404);

    // An import is history, not a mark: it is never sent to the server.
    await mark("movie:7001", null, { source: "import:trakt" });
    expect(jobs()).toBe(0);

    // S1E2, not played there: found through the series, marked played with my date.
    t.tick(60_000);
    const when = t.now();
    const e2 = await mark("tv:9001", 900_102, { at: when });
    expect(jobs()).toBe(1);
    await runJobs();
    expect(live.marks).toEqual(["played e2"]);
    const e2item = live.library.find((i) => i.Id === "e2") as Item;
    expect((e2item.UserData as { LastPlayedDate: string }).LastPlayedDate).toBe(
      new Date(when).toISOString(),
    );
    // The poll sees the server's new state as known: no second viewing of my own mark.
    const before = viewings().length;
    t.tick(5 * 60_000);
    await media().poll();
    expect(viewings()).toHaveLength(before);
    // Running again (a retry, a restart) writes nothing: the server is played already.
    await media().writeBack(rowan, "tv:9001", 900_102);
    expect(live.marks).toEqual(["played e2"]);

    // A second viewing of S1E2: undoing one leaves the other, so it stays played there.
    const again = await mark("tv:9001", 900_102);
    await runJobs();
    await t.me.del("/events", { ids: [again] });
    await runJobs();
    expect(live.marks).toEqual(["played e2"]);
    // Undoing the last one marks it unplayed; bringing it back marks it played again.
    await t.me.del("/events", { ids: [e2] });
    await runJobs();
    expect(live.marks.at(-1)).toBe("unplayed e2");
    await t.me.post("/events/restore", { ids: [e2] });
    await runJobs();
    expect(live.marks.at(-1)).toBe("played e2");

    // A mark and its undo before the job runs: nothing is written at all.
    const marks = live.marks.length;
    const quick = await mark("tv:9001", 900_103);
    await t.me.del("/events", { ids: [quick] });
    await runJobs();
    expect(live.marks).toHaveLength(marks);

    // A film, found by name and confirmed by its TMDB ID; already played there: nothing written.
    await mark("movie:7001", null);
    await runJobs();
    expect(live.marks).toHaveLength(marks);

    // Viewings that came from the server are never sent back to it.
    const e1 = items.find((i) => i.Id === "e1") as Item;
    e1.UserData = played(3, "2026-10-16T21:00:00.0000000Z");
    e1.savedAt = t.now();
    t.tick(5 * 60_000);
    await media().poll();
    expect(jobs()).toBe(0);
    expect(live.marks).toHaveLength(marks);
    await t.core.stop();
  });

  test("an import I choose to send is marked on my server, spread out, what is there already left alone", async () => {
    const { t, rowan, live } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    // Write back is off in Settings: the import's choice is its own.
    expect((await t.me.get("/me/media-servers")).body.servers[0].link.writeBack).toBe(false);
    const at = (d: string) => new Date(d).toISOString();
    const ev = (titleKey: string, episodeId: number | null, when: string) => ({
      id: uuidv7(),
      titleKey,
      episodeId,
      watchedAt: at(when),
      precision: "day",
      source: "import:trakt",
    });
    await t.me.post("/events", {
      events: [
        ev("tv:9001", 900_102, "2024-03-01"),
        ev("tv:9001", 900_102, "2024-05-01"),
        ev("tv:9001", 900_103, "2024-03-02"),
        ev("movie:7001", null, "2019-06-01"),
      ],
      markOnServers: true,
    });
    const rows = t.core.dbs.catalog
      .prepare(
        "SELECT key, run_at AS runAt FROM jobs WHERE kind = 'media.writeback' ORDER BY run_at",
      )
      .all() as { key: string; runAt: number }[];
    // One job per film or episode, half a second apart.
    expect(rows).toHaveLength(3);
    expect((rows[1]?.runAt ?? 0) - (rows[0]?.runAt ?? 0)).toBe(500);
    t.tick(60_000);
    for (let i = 0; i < 40; i++) {
      const left = t.core.dbs.catalog
        .prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'media.writeback'")
        .get() as { n: number };
      if (left.n === 0) break;
      await t.core.queue.runOne();
    }
    // S1E2 and S1E3 were not played there; the film was, and is left as it is.
    expect(live.marks.sort()).toEqual(["played e2", "played e3"]);
    const e2 = live.library.find((i) => i.Id === "e2") as Item;
    // The newest date of the import, not today.
    expect((e2.UserData as { LastPlayedDate: string }).LastPlayedDate).toBe(at("2024-05-01"));

    // Someone linked to no server: the choice queues nothing.
    const sam = await t.addFriend("sam");
    await sam.post("/events", {
      events: [ev("tv:9001", 900_102, "2024-03-01")],
      markOnServers: true,
    });
    const samJobs = t.core.dbs.catalog
      .prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'media.writeback'")
      .get() as { n: number };
    expect(samJobs.n).toBe(0);
    await t.core.stop();
  });

  test("write back: a lost answer neither echoes nor writes twice; a rescanned item is found again", async () => {
    const { t, rowan, live, viewings, media } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    await t.me.put(`/me/media-servers/${id}/write-back`, { on: true });
    const ev = uuidv7();
    await t.me.post("/events", {
      events: [
        {
          id: ev,
          titleKey: "tv:9001",
          episodeId: 900_102,
          watchedAt: new Date(t.now()).toISOString(),
          precision: "exact",
        },
      ],
    });
    // The server takes the mark but its answer never arrives.
    live.loseNextAnswer = true;
    await expect(media().writeBack(rowan, "tv:9001", 900_102)).rejects.toThrow();
    expect(live.marks).toEqual(["played e2"]);
    const before = viewings().length;
    t.tick(5 * 60_000);
    await media().poll();
    expect(viewings()).toHaveLength(before);
    await media().writeBack(rowan, "tv:9001", 900_102);
    expect(live.marks).toEqual(["played e2"]);

    await t.me.del("/events", { ids: [ev] });
    await media().writeBack(rowan, "tv:9001", 900_102);
    expect(live.marks.at(-1)).toBe("unplayed e2");

    // The server rescans: the episode gets a new ID. Bringing the viewing back finds it again.
    const e2 = live.library.find((i) => i.Id === "e2") as Item;
    e2.Id = "e2b";
    await t.me.post("/events/restore", { ids: [ev] });
    await media().writeBack(rowan, "tv:9001", 900_102);
    expect(live.marks.at(-1)).toBe("played e2b");
    await t.core.stop();
  });

  test("write back: an undo does not wipe a viewing on the server that the poll has not seen", async () => {
    const { t, rowan, live, media } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    await t.me.put(`/me/media-servers/${id}/write-back`, { on: true });
    const ev = uuidv7();
    await t.me.post("/events", {
      events: [
        {
          id: ev,
          titleKey: "tv:9001",
          episodeId: 900_102,
          watchedAt: null,
          precision: "unknown",
        },
      ],
    });
    // Before the job runs, the person watches S1E2 on the server itself, then undoes the mark.
    const e2 = live.library.find((i) => i.Id === "e2") as Item;
    e2.UserData = played(1, new Date(t.now()).toISOString());
    await t.me.del("/events", { ids: [ev] });
    await media().writeBack(rowan, "tv:9001", 900_102);
    expect(live.marks).toEqual([]);
    await t.core.stop();
  });

  test("Emby: the same, with its own token header and the user in the path", async () => {
    const { t, rowan, viewings, calls } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "emby", url: "https://emby.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    expect(calls.some((c) => c.startsWith("/Users/u1/Items?"))).toBe(true);
    expect(viewings()).toHaveLength(3);
    await t.core.stop();
  });

  test("Emby: the import is dated and counts, because the list asks for them", async () => {
    const { t, rowan, calls } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "emby", url: "https://emby.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const list =
      calls.find((c) => c.startsWith("/Users/u1/Items?") && c.includes("isPlayed=true")) ?? "";
    expect(decodeURIComponent(list)).toContain("UserDataPlayCount,UserDataLastPlayedDate");
    const dated = t.core.dbs.app
      .prepare(
        "SELECT watched_at AS at, precision AS p FROM watch_events WHERE source = 'emby' AND title_key = 'movie:7001'",
      )
      .all() as { at: number | null; p: string }[];
    expect(dated.some((e) => e.at === Date.parse("2026-09-01T20:00:00Z") && e.p === "day")).toBe(
      true,
    );
    await t.core.stop();
  });

  test("write back finds the episode when the series answers no children, and not another series' one", async () => {
    const { t, rowan, live, media } = await setup();
    live.hideChildren = true;
    // The same season and number in another series: never the one to mark.
    live.library.push({
      Id: "other-e2",
      Name: "Episode 2",
      Type: "Episode",
      SeriesId: "s2",
      SeriesName: "Another Show",
      ParentIndexNumber: 1,
      IndexNumber: 2,
      savedAt: 0,
    });
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    await t.me.put(`/me/media-servers/${id}/write-back`, { on: true });
    await t.me.post("/events", {
      events: [
        {
          id: uuidv7(),
          titleKey: "tv:9001",
          episodeId: 900_102,
          watchedAt: new Date(t.now()).toISOString(),
          precision: "exact",
        },
      ],
    });
    await media().writeBack(rowan, "tv:9001", 900_102);
    expect(live.marks).toEqual(["played e2"]);
    await t.core.stop();
  });

  test("Emby with an empty season does not look episodes up outside the series", async () => {
    const { t, rowan, live, media, calls } = await setup();
    live.hideChildren = true;
    const id = (
      await t.me.post("/media-servers", { kind: "emby", url: "https://emby.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    await t.me.put(`/me/media-servers/${id}/write-back`, { on: true });
    await t.me.post("/events", {
      events: [
        {
          id: uuidv7(),
          titleKey: "tv:9001",
          episodeId: 900_102,
          watchedAt: new Date(t.now()).toISOString(),
          precision: "exact",
        },
      ],
    });
    await media().writeBack(rowan, "tv:9001", 900_102);
    expect(live.marks).toEqual([]);
    expect(calls.some((c) => c.includes("indexNumber="))).toBe(false);
    await t.core.stop();
  });

  test("two people who watched the same item each keep their own viewings", async () => {
    const { t, rowan } = await setup();
    const sam = await t.addFriend("sam");
    const samId = (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as { id: string }
    ).id;
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await t.me.put(`/media-servers/${id}/links/${samId}`, { remoteUserId: "u2" });
    for (let i = 0; i < 100; i++) {
      const s = (await t.me.get("/media-servers")).body.servers[0];
      if (s.links.length === 2 && s.links.every((l: { importedAt: string | null }) => l.importedAt))
        break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const count = (userId: string) =>
      (
        t.core.dbs.app
          .prepare(
            "SELECT count(*) AS n FROM watch_events WHERE user_id = ? AND source = 'jellyfin'",
          )
          .get(userId) as { n: number }
      ).n;
    expect(count(rowan)).toBe(3);
    expect(count(samId)).toBe(3);
    expect((await sam.get("/stats")).body.totals.films).toBe(1);
    await t.core.stop();
  });

  test("a history import that fails is tried again by the next poll", async () => {
    const { t, rowan, viewings, flaky, media } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    flaky.items = 1;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    for (let i = 0; i < 50 && flaky.items > 0; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 50));
    const failed = (await t.me.get("/media-servers")).body.servers[0];
    expect(failed.links[0].importedAt).toBeNull();
    expect(failed.lastError).toBeTruthy();
    await media().poll();
    const s = (await t.me.get("/media-servers")).body.servers[0];
    expect(s.links[0].importedAt).not.toBeNull();
    expect(s.lastError).toBeNull();
    expect(viewings()).toHaveLength(3);
    await t.core.stop();
  });

  test("linking to another user there forgets the old one's queue and state", async () => {
    const { t, rowan, items } = await setup();
    const id = (
      await t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    expect((await t.me.get("/media-servers/unmatched")).body.items).toHaveLength(2);
    // The other user there has watched nothing.
    items.splice(0);
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u2" });
    await imported(t);
    expect((await t.me.get("/media-servers/unmatched")).body.items).toEqual([]);
    const state = t.core.dbs.app
      .prepare("SELECT count(*) AS n FROM media_item_state WHERE user_id = ?")
      .get(rowan) as { n: number };
    expect(state.n).toBe(0);
    expect((await t.me.get("/media-servers")).body.servers[0].links[0].remoteName).toBe("sam");
    await t.core.stop();
  });
});

describe("Jellyfin with the Playback Reporting plugin", () => {
  const H = 3_600_000;
  /** A stamp the way the plugin writes it: the Jellyfin process's local time, `shift` hours from UTC. */
  const stamp = (utc: string, shift: number, fraction = "") =>
    `${new Date(Date.parse(`${utc}Z`) + shift * H)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ")}${fraction}`;
  /**
   * What the plugin logged for robin (u1). The server saved each last played date (UTC, in the items
   * of `setup`) when the playback stopped, so the last session of f1 and e1 ends at it. `shift` is
   * the Jellyfin process's offset: 0 for the official Docker image, 2 for a Brussels summer.
   */
  const log = (plugin: Plugin, shift = 0) => {
    plugin.installed = true;
    const row = (item: string, utc: string, seconds: number, user = "u1", fraction = "") => ({
      UserId: user,
      ItemId: item,
      DateCreated: stamp(utc, shift, fraction),
      PlayDuration: seconds,
    });
    plugin.rows.push(
      row("f1", "2026-08-10T20:00:00", 7000, "u1", ".1234567"),
      // A short look at the film and a play of someone else's: neither counts for robin.
      row("f1", "2026-08-20T21:00:00", 600),
      row("f1", "2026-08-25T21:00:00", 7000, "u2"),
      row("f1", "2026-09-01T18:05:00", 6900),
      row("e1", "2026-09-02T19:38:20", 1300),
      // Something robin no longer has marked as played is left alone.
      row("z9", "2026-09-02T22:00:00", 9000),
    );
  };
  const start = async (s: Awaited<ReturnType<typeof setup>>, zone = "Europe/Brussels") => {
    await s.t.me.patch("/me/preferences", { timezone: zone });
    const id = (
      await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    return id as string;
  };
  const aug10 = Date.parse("2026-08-10T20:00:00.123Z");
  const sep1 = Date.parse("2026-09-01T18:05:00Z");

  test("every playback is a viewing with its own date, read by the clock of the server", async () => {
    const s = await setup();
    log(s.plugin);
    // robin is in Brussels, but Jellyfin runs in UTC (the Docker default): the dates are not moved.
    await start(s);
    expect(s.viewings()).toEqual([
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
      { k: "movie:7001", e: null, at: sep1, p: "exact" },
      { k: "tv:9001", e: 900_101, at: Date.parse("2026-09-02T19:38:20Z"), p: "exact" },
    ]);
    // Only this person's rows were asked for, as films and episodes, in bounded pages.
    expect(s.plugin.sql[0]).toMatch(
      /UserId = 'u1'.*ItemType IN \('Movie', 'Episode'\).*LIMIT \d+/s,
    );
    // The ones that cannot be matched wait as before.
    expect((await s.t.me.get("/media-servers/unmatched")).body.items).toHaveLength(2);
    await s.t.core.stop();
  });

  test("a server in the person's zone keeps the zone: winter and summer time both come out right", async () => {
    const s = await setup();
    log(s.plugin, 2);
    // Local 21:00 on a January evening in Brussels is 20:00 UTC.
    s.plugin.rows.push({
      UserId: "u1",
      ItemId: "f1",
      DateCreated: "2026-01-15 21:00:00",
      PlayDuration: 7000,
    });
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: Date.parse("2026-01-15T20:00:00Z"), p: "exact" },
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
      { k: "movie:7001", e: null, at: sep1, p: "exact" },
    ]);
    await s.t.core.stop();
  });

  test("where the log covers an item its sessions are the viewings, whatever the play count says", async () => {
    const s = await setup();
    log(s.plugin);
    // Three sessions (one a short look), so three plays: the restarts are no more.
    (s.items[0] as Item).UserData = played(3, "2026-09-01T20:00:00.0000000Z");
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
      { k: "movie:7001", e: null, at: sep1, p: "exact" },
    ]);
    await s.t.core.stop();
  });

  test("a last play the log missed keeps the server's date; the log dates the plays before it", async () => {
    const s = await setup();
    log(s.plugin);
    // The server saw another play a month later that the log has no session for: the count (4)
    // is one more than the log's three sessions (the short look included).
    (s.items[0] as Item).UserData = played(4, "2026-10-05T20:00:00.0000000Z");
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
      { k: "movie:7001", e: null, at: sep1, p: "exact" },
      { k: "movie:7001", e: null, at: Date.parse("2026-10-05T20:00:00Z"), p: "day" },
    ]);
    await s.t.core.stop();
  });

  test("a later date on a count the sessions already explain adds no viewing", async () => {
    const s = await setup();
    log(s.plugin);
    // Three sessions (one a short look) and a count of three: the October date is a mark or a look.
    (s.items[0] as Item).UserData = played(3, "2026-10-05T20:00:00.0000000Z");
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
      { k: "movie:7001", e: null, at: sep1, p: "exact" },
    ]);
    await s.t.core.stop();
  });

  test("a log with more plays than the count adds them; a short session is not a play", async () => {
    const s = await setup();
    log(s.plugin);
    (s.items[0] as Item).UserData = played(1, "2026-09-01T20:00:00.0000000Z");
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toHaveLength(2);
    await s.t.core.stop();
  });

  test("sessions of one sitting count once, dated by the first", async () => {
    const s = await setup();
    s.plugin.installed = true;
    s.plugin.rows.push(
      { UserId: "u1", ItemId: "f1", DateCreated: "2026-09-01 17:00:00", PlayDuration: 3000 },
      { UserId: "u1", ItemId: "f1", DateCreated: "2026-09-01 18:58:20", PlayDuration: 3600 },
    );
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: Date.parse("2026-09-01T17:00:00Z"), p: "exact" },
    ]);
    await s.t.core.stop();
  });

  test("importing again, or polling, never counts a viewing twice", async () => {
    const s = await setup();
    log(s.plugin);
    const id = await start(s);
    const before = s.viewings();
    const again = await s.media().importHistory(id, s.rowan);
    expect(again?.created).toBe(0);
    expect(s.viewings()).toEqual(before);
    s.t.tick(10 * 60_000);
    await s.media().poll();
    expect(s.viewings()).toEqual(before);
    await s.t.core.stop();
  });

  /** A third play of the film, on the server and in the log, which the poll records. */
  const playAgain = async (s: Awaited<ReturnType<typeof setup>>) => {
    const f1 = s.items[0] as Item;
    s.plugin.rows.push({
      UserId: "u1",
      ItemId: "f1",
      DateCreated: "2026-10-01 18:05:00",
      PlayDuration: 6900,
    });
    s.t.tick(10 * 60_000);
    f1.UserData = played(3, new Date(s.t.now() - 60_000).toISOString());
    await s.media().poll();
  };
  const films = (s: Awaited<ReturnType<typeof setup>>) =>
    s.viewings().filter((v) => v.k === "movie:7001");

  test("linking the same person again after a new play does not import their history again", async () => {
    const s = await setup();
    log(s.plugin);
    const id = await start(s);
    await playAgain(s);
    expect(films(s)).toHaveLength(3);
    const before = (await s.t.me.get("/media-servers")).body.servers[0].links[0];

    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await new Promise((r) => setTimeout(r, 200));
    // Three plays, three viewings: the log and the poll did not both count the last one.
    expect(films(s)).toHaveLength(3);
    const after = (await s.t.me.get("/media-servers")).body.servers[0].links[0];
    expect(after.importedAt).toBe(before.importedAt);
    await s.t.core.stop();
  });

  test("an import that runs again keeps to what the poll knows: its items are not slotted anew", async () => {
    const s = await setup();
    log(s.plugin);
    const id = await start(s);
    await playAgain(s);
    s.t.core.dbs.app.prepare("UPDATE media_links SET imported_at = NULL").run();
    await s.media().importHistory(id, s.rowan);
    expect(films(s)).toHaveLength(3);
    expect(s.viewings()).toHaveLength(4);
    expect((await s.t.me.get("/media-servers")).body.servers[0].links[0].importedAt).toBeTruthy();
    await s.t.core.stop();
  });

  test("a plugin that answers a few rows at a time is read to the end", async () => {
    const s = await setup();
    log(s.plugin);
    s.plugin.cap = 2;
    await start(s);
    expect(s.viewings()).toHaveLength(3);
    expect(s.plugin.sql.length).toBeGreaterThan(3);
    expect(s.plugin.sql[1]).toContain("rowid > 2");
    await s.t.core.stop();
  });

  test("a plugin that gives its integer columns as JSON numbers is read the same", async () => {
    const s = await setup();
    log(s.plugin);
    s.plugin.numbers = true;
    await start(s);
    expect(s.viewings()).toHaveLength(3);
    expect(s.viewings().every((v) => v.p === "exact")).toBe(true);
    expect(s.t.lines.some((l) => /Playback Reporting/.test(l))).toBe(false);
    await s.t.core.stop();
  });

  test("without the plugin the play count and last date are all there is, and nothing is asked of it", async () => {
    const s = await setup();
    s.plugin.rows.push({
      UserId: "u1",
      ItemId: "f1",
      DateCreated: "2026-08-10 20:00:00",
      PlayDuration: 7000,
    });
    await start(s);
    expect(s.viewings()).toHaveLength(3);
    expect(s.viewings().every((v) => v.p !== "exact")).toBe(true);
    expect(s.calls.some((c) => c.includes("user_usage_stats"))).toBe(false);
    await s.t.core.stop();
  });

  // Seen on a real Jellyfin 10.11 in CI: a query right after a playback stopped met the plugin's
  // own write, and its SQLite answered "database is locked" (a 500).
  test("a plugin busy writing is asked again, and its log still dates the viewings", async () => {
    const s = await setup();
    log(s.plugin);
    s.plugin.busy = 2;
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
      { k: "movie:7001", e: null, at: sep1, p: "exact" },
    ]);
    expect(s.t.lines.filter((l) => /Playback Reporting/.test(l))).toHaveLength(0);
    await s.t.core.stop();
  });

  test("a plugin that fails is skipped with one line in the log, and the import goes on", async () => {
    const s = await setup();
    log(s.plugin);
    s.plugin.fail = true;
    await start(s);
    expect(s.viewings()).toHaveLength(3);
    expect(s.viewings().every((v) => v.p !== "exact")).toBe(true);
    expect(s.t.lines.filter((l) => /Playback Reporting/.test(l))).toHaveLength(1);
    expect((await s.t.me.get("/media-servers")).body.servers[0].lastError).toBeNull();
    await s.t.core.stop();
  });

  test("Emby is not asked: its log is another plugin", async () => {
    const s = await setup();
    log(s.plugin);
    const id = (
      await s.t.me.post("/media-servers", { kind: "emby", url: "https://emby.lan", apiKey: KEY })
    ).body.servers[0].id;
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    expect(s.calls.some((c) => c === "/Plugins" || c.includes("user_usage_stats"))).toBe(false);
    await s.t.core.stop();
  });
});

describe("signing in with my own Jellyfin or Emby user", () => {
  const ROBIN = PEOPLE[0]?.Pw as string;
  const SAM = PEOPLE[1]?.Pw as string;
  type T = Awaited<ReturnType<typeof setup>>["t"];
  const idOf = (t: T, username: string) =>
    (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as {
        id: string;
      }
    ).id;
  const connect = async (t: T, kind = "jellyfin") =>
    (await t.me.post("/media-servers", { kind, url: "https://jf.lan", apiKey: KEY })).body
      .servers[0].id as string;
  /** Every file under the data directory, as text: nothing secret may be in any of them. */
  const everyFile = (dir: string): string =>
    readdirSync(dir, { withFileTypes: true })
      .map((e) =>
        e.isDirectory()
          ? everyFile(join(dir, e.name))
          : readFileSync(join(dir, e.name)).toString("latin1"),
      )
      .join("\n");
  /** Waits until a person's own link has its history. */
  const settled = async (api: T["me"]) => {
    for (let i = 0; i < 100; i++) {
      const s = (await api.get("/me/media-servers")).body.servers[0];
      if (s?.link?.importedAt) return s;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("The history never came in");
  };

  test("a person links themselves once; the password and the session token are kept nowhere", async () => {
    const { t, signIns } = await setup();
    const id = await connect(t);
    const sam = await t.addFriend("sam");
    expect((await sam.get("/me/media-servers")).body.servers).toEqual([
      { id, kind: "jellyfin", name: "Home", link: null },
    ]);

    const r = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "robin",
      password: ROBIN,
    });
    expect(r.status).toBe(200);
    expect(r.body.servers[0].link).toMatchObject({ remoteName: "robin" });
    const s = await settled(sam);
    expect(s.link.error).toBeNull();
    const count = (
      t.core.dbs.app
        .prepare("SELECT count(*) AS n FROM watch_events WHERE user_id = ? AND source = 'jellyfin'")
        .get(idOf(t, "sam")) as { n: number }
    ).n;
    expect(count).toBe(3);
    // The admin sees the link like one they made.
    expect((await t.me.get("/media-servers")).body.servers[0].links).toEqual([
      expect.objectContaining({ userName: "sam", remoteUserId: "u1", remoteName: "robin" }),
    ]);

    // The request: the body Jellyfin documents, and who we are, but never the admin's key.
    expect(signIns.bodies).toEqual([{ Username: "robin", Pw: ROBIN }]);
    const h = signIns.headers[0]?.authorization ?? "";
    expect(h).toMatch(/^MediaBrowser /);
    for (const part of ["Client=", "Device=", "DeviceId=", "Version="]) expect(h).toContain(part);
    expect(h).not.toContain("Token=");
    expect(JSON.stringify(signIns.headers)).not.toContain(KEY);
    // The session the sign-in opened is closed again at once.
    expect(signIns.logouts).toEqual([SESSION]);

    expect(JSON.stringify(r.body)).not.toContain(SESSION);
    await t.core.stop();
    const files = everyFile(t.dataDir);
    expect(files).not.toContain(ROBIN);
    expect(files).not.toContain(SESSION);
    expect(t.lines.join("\n")).not.toContain(ROBIN);
    expect(t.lines.join("\n")).not.toContain(SESSION);
  });

  test("an unknown user and a wrong password get the same answer", async () => {
    const { t } = await setup();
    const id = await connect(t);
    const sam = await t.addFriend("sam");
    const wrong = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "robin",
      password: "not it",
    });
    const unknown = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "nobody",
      password: "not it",
    });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe("wrong_credentials");
    expect(unknown.status).toBe(wrong.status);
    expect(unknown.body).toEqual(wrong.body);
    expect((await sam.get("/me/media-servers")).body.servers[0].link).toBeNull();
    await t.core.stop();
    expect(t.lines.join("\n")).not.toContain("not it");
  });

  test("two wrong passwords for a username hold it for everyone, before the server locks it", async () => {
    const { t } = await setup();
    const id = await connect(t);
    const sam = await t.addFriend("sam");
    const bob = await t.addFriend("bob");
    const signIn = (api: T["me"], username: string, password: string) =>
      api.post(`/me/media-servers/${id}/sign-in`, { username, password });
    expect((await signIn(sam, "robin", "guess 1")).status).toBe(403);
    expect((await signIn(sam, "Robin", "guess 2")).status).toBe(403);
    // A third guess at Robin, by anyone, waits: even the right password.
    const third = await signIn(bob, "robin", ROBIN);
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("too_many_attempts");
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(third.headers.get("retry-after"))).toBeLessThanOrEqual(15 * 60);
    // Another username is not held back.
    expect((await signIn(bob, "sam", SAM)).status).toBe(200);
    t.tick(15 * 60_000 + 1);
    expect((await signIn(sam, "robin", ROBIN)).status).toBe(200);
    await t.core.stop();
  });

  test("five sign-ins per person and server; signing in as yourself buys no more guesses", async () => {
    const { t } = await setup();
    const id = await connect(t);
    const sam = await t.addFriend("sam");
    const bob = await t.addFriend("bob");
    const signIn = (api: T["me"], username: string, password: string) =>
      api.post(`/me/media-servers/${id}/sign-in`, { username, password });
    for (let i = 0; i < 4; i++) {
      expect((await signIn(sam, `someone${i}`, "guess")).status).toBe(403);
    }
    // The right password for his own user does not wipe the count.
    expect((await signIn(sam, "sam", SAM)).status).toBe(200);
    const sixth = await signIn(sam, "someone9", "guess");
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get("retry-after")).toBeTruthy();
    // Bob's count is his own.
    expect((await signIn(bob, "someone0", "guess")).status).toBe(403);
    t.tick(15 * 60_000 + 1);
    expect((await signIn(sam, "someone9", "guess")).status).toBe(403);
    await t.core.stop();
  });

  test("parallel guesses all count", async () => {
    const { t } = await setup();
    const id = await connect(t);
    const sam = await t.addFriend("sam");
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        sam.post(`/me/media-servers/${id}/sign-in`, { username: `someone${i}`, password: "x" }),
      ),
    );
    const statuses = answers.map((a) => a.status).sort();
    expect(statuses.filter((s) => s === 403)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
    await t.core.stop();
  });

  test("a user linked to someone else stays theirs; signing in again changes nothing", async () => {
    const { t, rowan, signIns } = await setup();
    const id = await connect(t);
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId: "u1" });
    await imported(t);
    const sam = await t.addFriend("sam");
    const taken = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "robin",
      password: ROBIN,
    });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe("taken");
    // The session was closed even so.
    expect(signIns.logouts).toEqual([SESSION]);

    // Rowan signs in as the user he is already linked to: the history is not fetched again.
    const before = (await t.me.get("/me/media-servers")).body.servers[0].link;
    expect(before.importedAt).not.toBeNull();
    expect(
      (await t.me.post(`/me/media-servers/${id}/sign-in`, { username: "robin", password: ROBIN }))
        .status,
    ).toBe(200);
    expect((await t.me.get("/me/media-servers")).body.servers[0].link).toEqual(before);
    await t.core.stop();
  });

  test("a server that does not answer says so, without using up tries", async () => {
    const { t, flaky, signIns } = await setup();
    const id = await connect(t);
    const sam = await t.addFriend("sam");
    flaky.signIn = "down";
    for (let i = 0; i < 6; i++) {
      const down = await sam.post(`/me/media-servers/${id}/sign-in`, {
        username: "robin",
        password: ROBIN,
      });
      expect(down.status).toBe(422);
      expect(down.body.code).toBe("rejected");
    }
    // A session without a user: closed at once, and nothing linked.
    flaky.signIn = "odd";
    const odd = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "robin",
      password: ROBIN,
    });
    expect(odd.status).toBe(422);
    expect(signIns.logouts).toEqual([SESSION]);
    flaky.signIn = undefined;
    expect(
      (await sam.post(`/me/media-servers/${id}/sign-in`, { username: "robin", password: ROBIN }))
        .status,
    ).toBe(200);
    await t.core.stop();
  });

  test("I can unlink myself; without a session there is nothing", async () => {
    const { t } = await setup();
    const id = await connect(t);
    const sam = await t.addFriend("sam");
    await sam.post(`/me/media-servers/${id}/sign-in`, { username: "robin", password: ROBIN });
    await settled(sam);
    const r = await sam.del(`/me/media-servers/${id}/link`, undefined);
    expect(r.status).toBe(200);
    expect(r.body.servers[0].link).toBeNull();
    expect((await t.me.get("/media-servers")).body.servers[0].links).toEqual([]);
    // Not signed in: nothing.
    expect(
      (
        await t.app.request(`/api/v1/me/media-servers/${id}/sign-in`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "robin", password: ROBIN }),
        })
      ).status,
    ).toBe(401);
    await t.core.stop();
  });

  test("Emby: its own authorization header, the same answer", async () => {
    const { t, signIns } = await setup();
    const id = await connect(t, "emby");
    const sam = await t.addFriend("sam");
    const r = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "sam",
      password: SAM,
    });
    expect(r.status).toBe(200);
    expect(r.body.servers[0].link).toMatchObject({ remoteName: "sam" });
    const h = signIns.headers[0]?.["x-emby-authorization"] ?? "";
    expect(h).toMatch(/^Emby /);
    for (const part of ["Client=", "Device=", "DeviceId=", "Version="]) expect(h).toContain(part);
    expect(h).not.toContain("Token=");
    expect(JSON.stringify(signIns.headers)).not.toContain(KEY);
    expect(signIns.logouts).toEqual([SESSION]);
    await t.core.stop();
  });
});

describe("what a real Jellyfin showed", () => {
  const episode = (
    id: string,
    season: number,
    number: number,
    extra: Record<string, unknown> = {},
    series = "s1",
  ): Item => ({
    Id: id,
    Name: `Episode ${number}`,
    Type: "Episode",
    SeriesId: series,
    SeriesName: "The Lantern Keepers",
    ParentIndexNumber: season,
    IndexNumber: number,
    ProviderIds: {},
    savedAt: 0,
    ...extra,
  });
  const run = async (s: Awaited<ReturnType<typeof setup>>) => {
    const id = (
      await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id;
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    return id as string;
  };
  /** The viewings of the series per TMDB episode: [date or null, ...]. */
  const perEpisode = (s: Awaited<ReturnType<typeof setup>>, key = "tv:9001") => {
    const out: Record<number, (number | null)[]> = {};
    for (const v of s.viewings()) {
      if (v.k !== key || v.e === null) continue;
      out[v.e] = [...(out[v.e] ?? []), v.at];
    }
    return out;
  };
  const day = (iso: string) => Date.parse(`${iso}T20:00:00Z`);

  test("a file of several episodes, the same episode in two folders, and played by hand", async () => {
    const s = await setup();
    // S2E1-2 in one file; S1E1 again in a second folder (a second series item); S1E3 marked played
    // by hand, which Jellyfin counts as 0 plays.
    s.items.push(
      episode("m1", 2, 1, {
        IndexNumberEnd: 2,
        UserData: played(1, "2026-09-05T20:00:00.0000000Z"),
        savedAt: 1,
      }),
      episode(
        "dup1",
        1,
        1,
        { UserData: played(3, "2026-09-10T20:00:00.0000000Z"), savedAt: 1 },
        "s1b",
      ),
      episode("p0", 1, 3, {
        UserData: { PlayCount: 0, Played: true, LastPlayedDate: "2026-09-11T20:00:00.0000000Z" },
        savedAt: 1,
      }),
    );
    s.live.library.push({
      Id: "s1b",
      Name: "The Lantern Keepers",
      Type: "Series",
      ProductionYear: 2021,
      ProviderIds: { Tmdb: "9001" },
      savedAt: 0,
    });
    const id = await run(s);

    const seen = perEpisode(s);
    // Both episodes of the file, once each, on the same day.
    expect(seen[900_201]).toEqual([day("2026-09-05")]);
    expect(seen[900_202]).toEqual([day("2026-09-05")]);
    // The two items are one episode: the later play and the highest count (3), not 1 + 3.
    expect(seen[900_101]).toHaveLength(3);
    expect(seen[900_101]).toContain(day("2026-09-10"));
    expect(seen[900_101]).not.toContain(day("2026-09-02"));
    // Played by hand is one play, and the state remembers one.
    expect(seen[900_103]).toEqual([day("2026-09-11")]);
    const state = s.t.core.dbs.app
      .prepare("SELECT play_count AS n FROM media_item_state WHERE item_id = 'p0'")
      .get() as { n: number };
    expect(state.n).toBe(1);

    // Importing it all again, as if the poll knew nothing, changes nothing.
    const before = s.viewings();
    s.t.core.dbs.app.prepare("DELETE FROM media_item_state").run();
    const again = await s.media().importHistory(id, s.rowan);
    expect(again?.created).toBe(0);
    expect(s.viewings()).toEqual(before);
    await s.t.core.stop();
  });

  test("a double episode the server split, and a special TMDB keeps in season 0", async () => {
    const s = await setup();
    // TMDB has two episodes in season 2; the server has three, the last "(2)" of the double.
    s.live.library.push(episode("l21", 2, 1), episode("l22", 2, 2));
    s.items.push(
      episode("fin", 2, 3, {
        Name: "The Long Night (2)",
        UserData: played(1, "2026-09-06T20:00:00.0000000Z"),
        savedAt: 1,
      }),
      // A special the server files under a season of its own, by the day it aired.
      episode("sp", 5, 1, {
        Name: "Holiday",
        PremiereDate: "2021-12-24T00:00:00.0000000Z",
        UserData: played(1, "2026-09-07T20:00:00.0000000Z"),
        savedAt: 1,
      }),
      // Nothing fits this one: it stays in the queue, as before.
      episode("bad", 6, 2, {
        Name: "Mystery",
        UserData: played(1, "2026-09-08T20:00:00.0000000Z"),
        savedAt: 1,
      }),
    );
    await run(s);
    const seen = perEpisode(s);
    expect(seen[900_202]).toEqual([day("2026-09-06")]);
    expect(seen[900_001]).toEqual([day("2026-09-07")]);
    const queue = (await s.t.me.get("/media-servers/unmatched")).body.items;
    expect(queue.map((q: { itemId: string }) => q.itemId).sort()).toEqual(["bad", "e9", "x1"]);
    await s.t.core.stop();
  });

  test("Try again matches what waited from before by the new rules, once", async () => {
    const s = await setup();
    s.items.push(
      episode("old", 5, 1, {
        Name: "Holiday",
        UserData: played(1, "2026-09-07T20:00:00.0000000Z"),
        savedAt: 1,
      }),
    );
    await run(s);
    expect(perEpisode(s)[900_001]).toBeUndefined();
    // As the queue was before the facts of an episode were kept with it; the server knows its day.
    s.t.core.dbs.app
      .prepare("UPDATE media_unmatched SET raw = json_remove(raw, '$.part.hint')")
      .run();
    (s.items.find((i) => i.Id === "old") as Item).PremiereDate = "2021-12-24T00:00:00.0000000Z";
    await s.media().retry();
    expect(perEpisode(s)[900_001]).toEqual([day("2026-09-07")]);
    const queue = (await s.t.me.get("/media-servers/unmatched")).body.items;
    expect(queue.map((q: { itemId: string }) => q.itemId)).not.toContain("old");
    await s.media().retry();
    expect(perEpisode(s)[900_001]).toHaveLength(1);
    await s.t.core.stop();
  });

  test("a revival TMDB keeps as another show is found by name and air day, and remembered", async () => {
    const s = await setup();
    let searches = 0;
    server.use(
      http.get("https://api.themoviedb.org/3/search/tv", () => {
        searches++;
        const show = (id: number, date: string) => ({
          id,
          name: "The Lantern Keepers",
          first_air_date: date,
          overview: "",
          poster_path: null,
          vote_average: 8,
          popularity: 10,
        });
        return HttpResponse.json({
          page: 1,
          total_pages: 1,
          results: [show(9001, "2021-01-01"), show(9002, "2024-03-05")],
        });
      }),
    );
    // The server keeps the revival as season 3 of the same series; TMDB has no season 3.
    s.items.push(
      episode("rv1", 3, 1, {
        Name: "Revival One",
        PremiereDate: "2024-03-05T00:00:00.0000000Z",
        UserData: played(1, "2026-09-09T20:00:00.0000000Z"),
        savedAt: 1,
      }),
      episode("rv2", 3, 2, {
        Name: "Revival Two",
        PremiereDate: "2024-03-12T00:00:00.0000000Z",
        UserData: played(1, "2026-09-10T20:00:00.0000000Z"),
        savedAt: 1,
      }),
    );
    await run(s);
    expect(perEpisode(s, "tv:9002")).toEqual({
      920101: [day("2026-09-09")],
      920102: [day("2026-09-10")],
    });
    const searchesAfterImport = searches;
    expect(searchesAfterImport).toBeGreaterThan(0);

    // Played again: matched from what was remembered, with no new search.
    s.t.tick(10 * 60_000);
    const rv1 = s.items.find((i) => i.Id === "rv1") as Item;
    rv1.UserData = played(2, "2026-10-16T20:30:00.0000000Z");
    rv1.savedAt = s.t.now();
    await s.media().poll();
    expect(searches).toBe(searchesAfterImport);
    expect(perEpisode(s, "tv:9002")[920_101]).toHaveLength(2);
    await s.t.core.stop();
  });
});

describe("on a public instance", () => {
  test("there are no media servers at all", async () => {
    const h = await bootPublic();
    expect(h.core.media).toBeUndefined();
    const r = await h.call(
      "POST",
      "/api/v1/me/media-servers/11111111-1111-4111-8111-111111111111/sign-in",
      { username: "robin", password: "robin's long secret" },
      await h.operatorAuth(),
    );
    expect(r.status).toBe(404);
    await h.core.stop();
  });
});

describe("Import again", () => {
  type S = Awaited<ReturnType<typeof setup>>;
  const rows = (s: S, userId: string) =>
    s.t.core.dbs.app
      .prepare(
        "SELECT id, source, source_ref AS ref, title_key AS k, episode_id AS e, deleted_at AS gone FROM watch_events WHERE user_id = ?",
      )
      .all(userId) as {
      id: string;
      source: string;
      ref: string | null;
      k: string;
      e: number | null;
      gone: number | null;
    }[];
  const live = (s: S, userId: string, source = "jellyfin") =>
    rows(s, userId)
      .filter((r) => r.source === source && r.gone === null)
      .map((r) => r.id)
      .sort();
  const put = (
    s: S,
    userId: string,
    source: string,
    ref: string | null,
    e: number | null,
    o: { id?: string; at?: number | null } = {},
  ) => {
    const id =
      o.id ??
      uuidv7(Date.UTC(2026, 8, 1), (b) => {
        crypto.getRandomValues(b);
        return b;
      });
    const at = o.at ?? null;
    s.t.core.dbs.app
      .prepare(
        "INSERT INTO watch_events (id, user_id, item_id, title_key, episode_id, watched_at, precision, source, source_ref, runtime_minutes, created_at, updated_at) VALUES (?, ?, ?, 'tv:9001', ?, ?, ?, ?, ?, 40, 1, 1)",
      )
      .run(id, userId, `episode:${e}`, e, at, at === null ? "unknown" : "exact", source, ref);
    return id;
  };
  /** The same episode kept in a second folder, played a day earlier: the old rules imported both. */
  const twoFolders = (s: S) => {
    s.items.push({
      Id: "dup1",
      Name: "Episode 1",
      Type: "Episode",
      SeriesId: "s1b",
      SeriesName: "The Lantern Keepers",
      ParentIndexNumber: 1,
      IndexNumber: 1,
      ProviderIds: {},
      UserData: played(1, "2026-09-01T12:00:00.0000000Z"),
      savedAt: 1,
    });
    s.live.library.push({
      Id: "s1b",
      Name: "The Lantern Keepers",
      Type: "Series",
      ProductionYear: 2021,
      ProviderIds: { Tmdb: "9001" },
      savedAt: 0,
    });
  };
  const oldDuplicate = (s: S, serverId: string) =>
    put(s, s.rowan, "jellyfin", null, 900_101, {
      id: importId(
        "jellyfin",
        `${serverId}:${s.rowan}:dup1:0`,
        Date.parse("2026-09-01T12:00:00.0000000Z"),
      ),
    });
  const start = async (s: S) => {
    const id = (
      await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id as string;
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    return id;
  };

  test("a history imported with old rules is made to match, and a second run changes nothing", async () => {
    const s = await setup();
    twoFolders(s);
    const id = await start(s);
    const right = live(s, s.rowan);
    expect(right.length).toBeGreaterThan(0);

    // As an older version left it: a duplicate, a manual viewing, one from another source, one I
    // deleted myself, and one the new rules produce that went missing.
    const dup = oldDuplicate(s, id);
    const former = put(s, s.rowan, "jellyfin", null, 900_101);
    const manual = put(s, s.rowan, "manual", null, 900_101);
    const other = put(s, s.rowan, "plex", null, 900_101);
    const mine = right[0] as string;
    await s.t.me.del("/events", { ids: [mine] });
    const missing = right[1] as string;
    s.t.core.dbs.app.prepare("DELETE FROM watch_events WHERE id = ?").run(missing);

    const first = s.media().reimportLink(id, s.rowan, { removeMissing: true });
    await first.done;
    const after = rows(s, s.rowan);
    const state = (x: string) => after.find((r) => r.id === x);
    expect(state(dup)?.gone).not.toBeNull();
    // Untagged and not one of this link's own IDs (a former server, a restored export): stays.
    expect(state(former)?.gone).toBeNull();
    expect(state(manual)?.gone).toBeNull();
    expect(state(other)?.gone).toBeNull();
    // Deleted by the person: stays deleted, and is not made again.
    expect(state(mine)?.gone).not.toBeNull();
    // Missing: added again.
    expect(state(missing)?.gone).toBeNull();
    expect(live(s, s.rowan)).toEqual([...right.filter((x) => x !== mine), former].sort());
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toEqual({
      added: 1,
      removed: 1,
      unmatched: 2,
      incomplete: false,
    });

    const settled = rows(s, s.rowan);
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    expect(rows(s, s.rowan)).toEqual(settled);
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toEqual({
      added: 0,
      removed: 0,
      unmatched: 2,
      incomplete: false,
    });
    await s.t.core.stop();
  });

  test("an item that goes to the queue, or is not reached, keeps its viewings", async () => {
    const s = await setup();
    const id = await start(s);
    // A viewing of an episode this run produces nothing for (its item did not match, say).
    const keep = put(s, s.rowan, "jellyfin", id, 900_999);
    const dup = put(s, s.rowan, "jellyfin", id, 900_101);
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    const after = rows(s, s.rowan);
    expect(after.find((r) => r.id === keep)?.gone).toBeNull();
    expect(after.find((r) => r.id === dup)?.gone).not.toBeNull();
    const queue = (await s.t.me.get("/media-servers/unmatched")).body.items;
    expect(queue.map((q: { itemId: string }) => q.itemId).sort()).toEqual(["e9", "x1"]);
    await s.t.core.stop();
  });

  test("a stored viewing the run no longer produces stays by default, and goes with removeMissing", async () => {
    const s = await setup();
    const id = await start(s);
    // The server shows this episode as unplayed now (a replaced file, say); the viewing was kept.
    const stale = put(s, s.rowan, "jellyfin", id, 900_101);
    await s.media().reimportLink(id, s.rowan).done;
    expect(rows(s, s.rowan).find((r) => r.id === stale)?.gone).toBeNull();
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toMatchObject({ removed: 0 });
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    expect(rows(s, s.rowan).find((r) => r.id === stale)?.gone).not.toBeNull();
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toMatchObject({ removed: 1 });
    await s.t.core.stop();
  });

  test("TMDB failing during the run removes nothing, and the report says so", async () => {
    const s = await setup();
    const id = await start(s);
    const dup = put(s, s.rowan, "jellyfin", id, 900_101);
    // Nothing is cached any more, and TMDB does not answer.
    s.t.core.dbs.app.prepare("DELETE FROM media_matches").run();
    s.t.core.dbs.app.prepare("DELETE FROM media_item_state").run();
    for (const t of ["episode_texts", "episodes", "seasons", "title_texts", "titles"]) {
      s.t.core.dbs.catalog.prepare(`DELETE FROM ${t}`).run();
    }
    server.use(
      http.all("https://api.themoviedb.org/*", () => HttpResponse.json({}, { status: 503 })),
    );
    const before = rows(s, s.rowan);
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    expect(rows(s, s.rowan).filter((r) => r.gone !== null)).toEqual(
      before.filter((r) => r.gone !== null),
    );
    expect(rows(s, s.rowan).find((r) => r.id === dup)?.gone).toBeNull();
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toMatchObject({
      removed: 0,
      incomplete: true,
    });
    await s.t.core.stop();
  });

  test("what Import again removed comes back when a later run produces it; the person's own deletes never do", async () => {
    const s = await setup();
    const id = await start(s);
    const right = live(s, s.rowan);
    const wrong = right[0] as string;
    const mine = right[1] as string;
    const redeleted = right[2] as string;
    // A wrong removal by an earlier run, recorded on the link; one I deleted myself; one I
    // brought back and deleted again after the run removed it.
    const db = s.t.core.dbs.app;
    db.prepare("UPDATE watch_events SET deleted_at = 111 WHERE id = ?").run(wrong);
    db.prepare("UPDATE watch_events SET deleted_at = 333 WHERE id = ?").run(redeleted);
    db.prepare("UPDATE media_links SET reimport_removed = ? WHERE user_id = ?").run(
      JSON.stringify({ [wrong]: 111, [redeleted]: 222 }),
      s.rowan,
    );
    await s.t.me.del("/events", { ids: [mine] });
    await s.media().reimportLink(id, s.rowan).done;
    const after = rows(s, s.rowan);
    expect(after.find((r) => r.id === wrong)?.gone).toBeNull();
    expect(after.find((r) => r.id === mine)?.gone).not.toBeNull();
    expect(after.find((r) => r.id === redeleted)?.gone).not.toBeNull();
    await s.t.core.stop();
  });

  test("a removal is remembered as the run's, so the next run can undo it", async () => {
    const s = await setup();
    twoFolders(s);
    const id = await start(s);
    const dup = oldDuplicate(s, id);
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    const remembered = JSON.parse(
      (
        s.t.core.dbs.app
          .prepare("SELECT reimport_removed AS r FROM media_links WHERE user_id = ?")
          .get(s.rowan) as { r: string }
      ).r,
    ) as Record<string, number>;
    expect(Object.keys(remembered)).toEqual([dup]);
    await s.t.core.stop();
  });

  test("viewings with a real time, as the poll records them, stay where the run has no log", async () => {
    const s = await setup();
    const id = await start(s);
    const rewatch = put(s, s.rowan, "jellyfin", id, 900_101, { at: Date.UTC(2026, 9, 5, 21) });
    const slot = put(s, s.rowan, "jellyfin", id, 900_101);
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    const after = rows(s, s.rowan);
    expect(after.find((r) => r.id === rewatch)?.gone).toBeNull();
    expect(after.find((r) => r.id === slot)?.gone).not.toBeNull();
    await s.t.core.stop();
  });

  test("pressed while the poll or an import holds the link: 409, and the card says why", async () => {
    const s = await setup();
    const id = await start(s);
    // The plugin is busy, so the import waits a while and holds the link.
    s.plugin.installed = true;
    s.plugin.busy = 1;
    s.t.core.dbs.app.prepare("DELETE FROM media_item_state").run();
    const running = s.media().importHistory(id, s.rowan);
    const r = await s.t.me.post(`/me/media-servers/${id}/reimport`, {});
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("busy");
    expect((await s.t.me.post(`/media-servers/${id}/links/${s.rowan}/reimport`, {})).status).toBe(
      409,
    );
    await running;
    await s.t.core.stop();
  });

  test("an item played twice under old rules gets one id again: the old one goes, the new one comes", async () => {
    const s = await setup();
    const id = await start(s);
    const right = live(s, s.rowan);
    // The same viewing under an ID the old rules gave (a shifted time makes another ID).
    const old = uuidv7(Date.UTC(2026, 8, 2), (b) => {
      crypto.getRandomValues(b);
      return b;
    });
    s.t.core.dbs.app
      .prepare("UPDATE watch_events SET id = ? WHERE id = ?")
      .run(old, right[0] as string);
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    expect(live(s, s.rowan)).toEqual(right);
    expect(rows(s, s.rowan).find((r) => r.id === old)?.gone).not.toBeNull();
    await s.t.core.stop();
  });

  test("another person's link and another server are untouched; the admin sees nothing of the viewings", async () => {
    const s = await setup();
    const id = await start(s);
    const sam = await s.t.addFriend("sam");
    const samId = (
      s.t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as { id: string }
    ).id;
    expect(
      (
        await sam.post(`/me/media-servers/${id}/sign-in`, {
          username: "sam",
          password: PEOPLE[1]?.Pw,
        })
      ).status,
    ).toBe(200);
    for (let i = 0; i < 400; i++) {
      const l = s.media().mine(samId)[0]?.link;
      if (l?.importedAt) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const samBefore = rows(s, samId);
    expect(samBefore.length).toBeGreaterThan(0);
    // Mine from another server of the same kind, and one of sam's that is not in the history.
    const elsewhere = put(s, s.rowan, "jellyfin", "another-server", 900_101);
    const samStale = put(s, samId, "jellyfin", null, 900_101);

    const r = await s.t.me.post(`/media-servers/${id}/links/${s.rowan}/reimport`, {});
    expect(r.status).toBe(200);
    // It only says it started: no viewings, no counts.
    expect(JSON.stringify(r.body)).not.toMatch(/removed|added/);
    const me = r.body.servers[0].links.find((l: { userId: string }) => l.userId === s.rowan);
    expect(me.importedAt === null || typeof me.importedAt === "string").toBe(true);
    for (let i = 0; i < 400; i++) {
      if (s.media().mine(s.rowan)[0]?.link?.reimport) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(rows(s, s.rowan).find((x) => x.id === elsewhere)?.gone).toBeNull();
    expect(
      rows(s, samId)
        .map((x) => x.id)
        .sort(),
    ).toEqual([...samBefore.map((x) => x.id), samStale].sort());
    expect(rows(s, samId).find((x) => x.id === samStale)?.gone).toBeNull();
    await s.t.core.stop();
  });

  test("a person reads their own history again; pressed twice while it runs is one run", async () => {
    const s = await setup();
    const id = await start(s);
    const first = await s.t.me.post(`/me/media-servers/${id}/reimport`, {});
    expect(first.status).toBe(200);
    expect(first.body.servers[0].link.importedAt).toBeNull();
    const second = await s.t.me.post(`/me/media-servers/${id}/reimport`, {});
    expect(second.status).toBe(200);
    for (let i = 0; i < 400; i++) {
      if (s.media().mine(s.rowan)[0]?.link?.reimport) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const done = (await s.t.me.get("/me/media-servers")).body.servers[0].link;
    expect(done.importedAt).not.toBeNull();
    expect(done.reimport).toMatchObject({ added: 0, removed: 0 });
    // Not linked: nothing to read again.
    const bob = await s.t.addFriend("bob");
    expect((await bob.post(`/me/media-servers/${id}/reimport`, {})).status).toBe(404);
    await s.t.core.stop();
  });
});

describe("Import again with the Playback Reporting plugin", () => {
  test("a log that cannot be read keeps the dated viewings, and the report says so", async () => {
    const s = await setup();
    const row = (utc: string, seconds: number) => ({
      UserId: "u1",
      ItemId: "f1",
      DateCreated: utc.replace("T", " "),
      PlayDuration: seconds,
    });
    s.plugin.installed = true;
    s.plugin.rows.push(row("2026-08-10T20:00:00", 7000), row("2026-09-01T18:05:00", 6900));
    await s.t.me.patch("/me/preferences", { timezone: "UTC" });
    const id = (
      await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id as string;
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    const dated = () =>
      s.t.core.dbs.app
        .prepare(
          "SELECT id FROM watch_events WHERE user_id = ? AND title_key = 'movie:7001' AND deleted_at IS NULL AND precision = 'exact'",
        )
        .all(s.rowan) as { id: string }[];
    const before = dated();
    expect(before.length).toBeGreaterThan(0);

    // The plugin is installed but its log fails: undated slots would replace the dated viewings.
    s.plugin.fail = true;
    await s.media().reimportLink(id, s.rowan).done;
    expect(dated()).toEqual(before);
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toMatchObject({
      removed: 0,
      incomplete: true,
    });
    await s.t.core.stop();
  });
});

describe("bulk marks in the server", () => {
  const bulkItems = (s: Awaited<ReturnType<typeof setup>>) => {
    // Marked played in one go: three items seconds apart. The fourth was watched on its own.
    const at = [
      "2026-03-19T08:09:25.0000000Z",
      "2026-03-19T08:09:27.0000000Z",
      "2026-03-19T08:09:29.0000000Z",
    ];
    for (const [i, id] of ["f1", "e1", "e9"].entries()) {
      const it = s.items.find((x) => x.Id === id);
      if (it) it.UserData = played(1, at[i] as string);
    }
  };

  test("their dates are not viewing dates; a play on its own keeps its day", async () => {
    const s = await setup();
    bulkItems(s);
    await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY });
    const id = (await s.t.me.get("/media-servers")).body.servers[0].id as string;
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    expect(s.viewings()).toEqual([
      { k: "movie:7001", e: null, at: null, p: "unknown" },
      { k: "tv:9001", e: 900_101, at: null, p: "unknown" },
    ]);
    // Reading it again changes nothing, and a viewing dated by an older version becomes undated.
    s.t.core.dbs.app
      .prepare(
        "INSERT INTO watch_events (id, user_id, item_id, title_key, episode_id, watched_at, precision, source, source_ref, runtime_minutes, created_at, updated_at) VALUES (?, ?, 'episode:900101', 'tv:9001', 900101, ?, 'day', 'jellyfin', ?, 40, 1, 1)",
      )
      .run(
        importId("jellyfin", `${id}:${s.rowan}:e1:0`, Date.parse("2026-03-19T08:09:27Z")),
        s.rowan,
        Date.parse("2026-03-19T08:09:27Z"),
        id,
      );
    await s.media().reimportLink(id, s.rowan, { removeMissing: true }).done;
    const alive = s.t.core.dbs.app
      .prepare(
        "SELECT title_key AS k, episode_id AS e, watched_at AS at, precision AS p FROM watch_events WHERE source = 'jellyfin' AND deleted_at IS NULL ORDER BY title_key, watched_at",
      )
      .all() as { k: string; e: number | null; at: number | null; p: string }[];
    expect(alive).toEqual([
      { k: "movie:7001", e: null, at: null, p: "unknown" },
      { k: "tv:9001", e: 900_101, at: null, p: "unknown" },
    ]);
    await s.t.core.stop();
  });
});

describe("Jellystat as a second session log", () => {
  const JS_KEY = "jellystat-key-123";
  /** A fake Jellystat at js.lan: a page per row, so paging is exercised; `mode` breaks it. */
  const jellystat = (sessions: { item: string; end: string; seconds: number }[]) => {
    const f = {
      mode: "ok" as "ok" | "refuse" | "down",
      /** Rows per page (Jellystat honours the size asked for, at most). */
      perPage: 1,
      /** Whether the answer names its number of pages; `emptyAt` answers that page empty. */
      names: true,
      emptyAt: 0,
      asked: [] as { path: string; body: string | undefined }[],
      send: ((url, init) => {
        const u = new URL(url);
        if (u.host !== "js.lan:3000") return undefined;
        f.asked.push({ path: u.pathname + u.search, body: init.body });
        if (f.mode === "down") return Promise.reject(new Error("down"));
        if (f.mode === "refuse" || init.headers?.["x-api-token"] !== JS_KEY) {
          return Promise.resolve({ status: 401, text: "" });
        }
        if (u.pathname === "/api/CheckForUpdates") {
          return Promise.resolve({ status: 200, text: "{}" });
        }
        const page = Number(u.searchParams.get("page") ?? 1);
        const mine = JSON.parse(init.body ?? "{}").userid === "u1" ? sessions : [];
        const size = Math.min(f.perPage, Number(u.searchParams.get("size") ?? 500));
        const rows = page === f.emptyAt ? [] : mine.slice((page - 1) * size, page * size);
        return Promise.resolve({
          status: 200,
          text: JSON.stringify({
            current_page: page,
            ...(f.names ? { pages: Math.max(Math.ceil(mine.length / size), 1) } : {}),
            size,
            // As Jellystat answers: an episode's session names its series and, apart, the episode.
            results: rows.map((row) => ({
              UserId: "u1",
              NowPlayingItemId: row.item.startsWith("e") ? "s1" : row.item,
              EpisodeId: row.item.startsWith("e") ? row.item : null,
              PlaybackDuration: row.seconds,
              ActivityDateInserted: row.end,
            })),
          }),
        });
      }) as Extra,
    };
    return f;
  };
  // A session's date is when it began: its end minus the seconds played.
  const jan19 = Date.parse("2026-01-19T20:30:00Z") - 7_000_000;
  const aug10 = Date.parse("2026-08-10T21:56:50Z") - 7_000_000;
  const sessions = [
    { item: "f1", end: "2026-01-19T21:30:00+01:00", seconds: 7000 },
    { item: "f1", end: "2026-08-10T21:56:50Z", seconds: 7000 },
    // A glance at an episode never counts.
    { item: "e1", end: "2026-02-01T10:00:00Z", seconds: 90 },
  ];
  const start = async (s: Awaited<ReturnType<typeof setup>>) => {
    const id = (
      await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id as string;
    const r = await s.t.me.put(`/media-servers/${id}/jellystat`, {
      url: "http://js.lan:3000/",
      apiKey: JS_KEY,
    });
    expect(r.status).toBe(200);
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    return id;
  };

  test("its sessions date the viewings, paged, and the key is never shown again", async () => {
    const jf = jellystat(sessions);
    const s = await setup(jf.send);
    (s.items[0] as Item).UserData = played(2, "2026-08-10T21:56:50.0000000Z");
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: jan19, p: "exact" },
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
    ]);
    // One page per row here: three pages were asked, each for this person only.
    const pages = jf.asked.filter((a) => a.path.startsWith("/api/getUserHistory"));
    expect(pages.map((a) => /page=(\d+)/.exec(a.path)?.[1])).toEqual(["1", "2", "3"]);
    expect(pages.every((a) => JSON.parse(a.body ?? "{}").userid === "u1")).toBe(true);
    const server = (await s.t.me.get("/media-servers")).body.servers[0];
    expect(server.jellystat).toEqual({ url: "http://js.lan:3000", error: null });
    expect(JSON.stringify(server)).not.toContain(JS_KEY);
    await s.t.core.stop();
  });

  test("an episode's session dates that episode, not its series", async () => {
    const jf = jellystat([{ item: "e1", end: "2026-02-01T21:00:00Z", seconds: 1300 }]);
    const s = await setup(jf.send);
    await start(s);
    expect(s.viewings().filter((v) => v.e !== null)).toEqual([
      expect.objectContaining({ at: Date.parse("2026-02-01T21:00:00Z") - 1_300_000, p: "exact" }),
    ]);
    await s.t.core.stop();
  });

  test("set up after the first import, its session dates the viewing already stored", async () => {
    const jf = jellystat([{ item: "e1", end: "2026-01-27T21:12:39Z", seconds: 1897 }]);
    const s = await setup(jf.send);
    const e1 = s.items.find((x) => x.Id === "e1") as Item;
    e1.UserData = played(1, "2026-03-29T20:21:17.0000000Z");
    const id = (
      await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id as string;
    await s.t.me.put(`/media-servers/${id}/links/${s.rowan}`, { remoteUserId: "u1" });
    await imported(s.t);
    const ep = () => s.viewings().filter((v) => v.e !== null);
    expect(ep()).toEqual([expect.objectContaining({ p: "day" })]);
    await s.t.me.put(`/media-servers/${id}/jellystat`, {
      url: "http://js.lan:3000",
      apiKey: JS_KEY,
    });
    await s.media().reimportJellystat(id).done;
    expect(ep()).toEqual([
      expect.objectContaining({ at: Date.parse("2026-01-27T21:12:39Z") - 1_897_000, p: "exact" }),
    ]);
    await s.t.core.stop();
  });

  test("a session both logs have is one viewing", async () => {
    const jf = jellystat(sessions);
    const s = await setup(jf.send);
    s.plugin.installed = true;
    s.plugin.rows.push({
      UserId: "u1",
      ItemId: "f1",
      DateCreated: "2026-08-10 20:00:00",
      PlayDuration: 7000,
    });
    (s.items[0] as Item).UserData = played(2, "2026-08-10T21:56:50.0000000Z");
    await start(s);
    const f = s.viewings().filter((v) => v.k === "movie:7001");
    expect(f.map((v) => v.at)).toEqual([jan19, Date.parse("2026-08-10T20:00:00Z")]);
    await s.t.core.stop();
  });

  test("import again gives the same viewings, and a refused key never blocks the import", async () => {
    const jf = jellystat(sessions);
    const s = await setup(jf.send);
    (s.items[0] as Item).UserData = played(2, "2026-08-10T21:56:50.0000000Z");
    const id = await start(s);
    const before = s.viewings();
    await s.media().reimportLink(id, s.rowan).done;
    expect(s.viewings()).toEqual(before);
    // The key is refused from now on: the run goes on without Jellystat, removes nothing, says so.
    jf.mode = "refuse";
    await s.media().reimportLink(id, s.rowan).done;
    expect(s.viewings()).toEqual(before);
    const server = (await s.t.me.get("/media-servers")).body.servers[0];
    expect(server.jellystat.error).toMatch(/refused/);
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toMatchObject({
      removed: 0,
      incomplete: true,
    });
    jf.mode = "down";
    await s.media().reimportLink(id, s.rowan).done;
    expect((await s.t.me.get("/media-servers")).body.servers[0].jellystat.error).toMatch(
      /could not be reached/,
    );
    expect(s.viewings()).toEqual(before);
    await s.t.core.stop();
  });

  test("it is kept only when it answers, and removing it leaves the viewings", async () => {
    const jf = jellystat(sessions);
    const s = await setup(jf.send);
    const id = (
      await s.t.me.post("/media-servers", { kind: "jellyfin", url: "https://jf.lan", apiKey: KEY })
    ).body.servers[0].id as string;
    const put = (apiKey: string) =>
      s.t.me.put(`/media-servers/${id}/jellystat`, { url: "http://js.lan:3000", apiKey });
    expect((await put("not the key at all")).status).toBe(422);
    expect((await s.t.me.get("/media-servers")).body.servers[0].jellystat).toBeNull();
    jf.mode = "down";
    expect((await put(JS_KEY)).status).toBe(422);
    jf.mode = "ok";
    expect((await put(JS_KEY)).status).toBe(200);
    expect((await s.t.me.post(`/media-servers/${id}/jellystat/test`, {})).status).toBe(200);
    expect((await s.t.me.post(`/media-servers/${id}/jellystat/import`, {})).status).toBe(200);
    const gone = await s.t.me.del(`/media-servers/${id}/jellystat`, undefined);
    expect(gone.body.servers[0].jellystat).toBeNull();
    await s.t.core.stop();
  });

  test("without a page count it pages on while pages are full, and an early stop makes the run incomplete", async () => {
    // 501 short looks at an episode make a second page at the real size of 500; none is a viewing.
    const looks = Array.from({ length: 501 }, (_, i) => ({
      item: "e1",
      end: new Date(Date.parse("2026-02-01T10:00:00Z") + i * 600_000).toISOString(),
      seconds: 90,
    }));
    const jf = jellystat([...sessions, ...looks]);
    jf.perPage = 500;
    jf.names = false;
    const s = await setup(jf.send);
    (s.items[0] as Item).UserData = played(2, "2026-08-10T21:56:50.0000000Z");
    const id = await start(s);
    expect(jf.asked.filter((a) => a.path.startsWith("/api/getUserHistory"))).toHaveLength(2);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toHaveLength(2);
    // A page that comes back empty before the last one named: used, but not the whole picture.
    jf.names = true;
    jf.perPage = 1;
    jf.emptyAt = 2;
    await s.media().reimportLink(id, s.rowan).done;
    expect(s.media().mine(s.rowan)[0]?.link?.reimport).toMatchObject({ incomplete: true });
    expect((await s.t.me.get("/media-servers")).body.servers[0].jellystat.error).toMatch(/early/);
    await s.t.core.stop();
  });

  test("plays from before Jellystat existed stay beside its sessions, undated", async () => {
    const jf = jellystat(sessions);
    const s = await setup(jf.send);
    // Three plays, two of them seen by Jellystat: the third was before January.
    (s.items[0] as Item).UserData = played(3, "2026-08-10T21:56:50.0000000Z");
    await start(s);
    expect(s.viewings().filter((v) => v.k === "movie:7001")).toEqual([
      { k: "movie:7001", e: null, at: null, p: "unknown" },
      { k: "movie:7001", e: null, at: jan19, p: "exact" },
      { k: "movie:7001", e: null, at: aug10, p: "exact" },
    ]);
    await s.t.core.stop();
  });
});
