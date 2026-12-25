import { uuidv7 } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot as bootPublic } from "./public-instance.ts";
import { boot, E } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;
const T0 = Date.UTC(2026, 9, 16, 20);
const SERVER_ID = "0F8B2C1A-93D4-4E0B-8B7A-1C2D3E4F5A6B";
const PLAIN_ID = "0f8b2c1a93d44e0b8b7a1c2d3e4f5a6b";
const API_KEY = "jellyfin-key-one";
const NEW_KEY = "jellyfin-key-two";

type Item = Record<string, unknown> & { Id: string };

const film = (): Item => ({
  Id: "f1",
  Name: "Northbound",
  Type: "Movie",
  ProductionYear: 2019,
  ProviderIds: { Tmdb: "7001" },
  RunTimeTicks: 72_000_000_000,
});
const episode = (n: number): Item => ({
  Id: `e${n}`,
  Name: `Episode ${n}`,
  Type: "Episode",
  SeriesId: "s1",
  SeriesName: "The Lantern Keepers",
  ParentIndexNumber: 1,
  IndexNumber: n,
  ProviderIds: {},
  RunTimeTicks: 13_200_000_000,
});

function fakeJellyfin() {
  const fake = {
    id: SERVER_ID as string,
    down: false,
    /** Hosts that do not answer, and hosts where someone else's server answers. */
    gone: new Set<string>(),
    foreign: new Map<string, { id: string; keys: Set<string> }>(),
    asked: [] as { host: string; token: string }[],
    calls: 0,
    keys: new Set([API_KEY]),
    items: [film(), episode(1), episode(2), episode(3)] as Item[],
    series: {
      Id: "s1",
      Name: "The Lantern Keepers",
      Type: "Series",
      ProductionYear: 2021,
      ProviderIds: { Tmdb: "9001" },
    } as Item,
    sessions: [] as Record<string, unknown>[],
    log: [] as { ItemId: string; DateCreated: string; PlayDuration: number }[],
    /** Marks an item played, as Jellyfin keeps it. */
    played(id: string, at: number, count = 1) {
      const it = fake.items.find((i) => i.Id === id) as Item;
      it.UserData = { PlayCount: count, LastPlayedDate: new Date(at).toISOString(), Played: true };
    },
    unplayed(id: string) {
      const it = fake.items.find((i) => i.Id === id) as Item;
      it.UserData = { PlayCount: 0, Played: false };
    },
    async send(url: string, init: { method?: string; headers?: Record<string, string> }) {
      fake.calls++;
      const u = new URL(url);
      if (fake.down || fake.gone.has(u.host)) throw new Error("ECONNREFUSED");
      const other = fake.foreign.get(u.host);
      const ok = (v: unknown) => ({ status: 200, text: JSON.stringify(v) });
      const info = { Id: other?.id ?? fake.id, ServerName: "Home", Version: "10.11.11" };
      if (u.pathname === "/System/Info/Public") return ok(info);
      const token =
        /Token="([^"]+)"/.exec(init.headers?.authorization ?? "")?.[1] ??
        init.headers?.["x-emby-token"] ??
        "";
      fake.asked.push({ host: u.host, token });
      if (!(other?.keys ?? fake.keys).has(token)) return { status: 401, text: "" };
      if (u.pathname === "/System/Info") return ok(info);
      if (u.pathname === "/Users") {
        return ok([
          { Id: "u1", Name: "robin" },
          { Id: "u2", Name: "sam" },
        ]);
      }
      if (u.pathname === "/Sessions") return ok(fake.sessions);
      if (u.pathname === "/Plugins") {
        return ok(
          fake.log.length ? [{ Id: "5c53438191a343cb907a35aa02eb9d2c", Status: "Active" }] : [],
        );
      }
      if (u.pathname === "/user_usage_stats/submit_custom_query") {
        const sql = String((init as { body?: string }).body);
        const after = Number(/rowid > (\d+)/.exec(sql)?.[1] ?? 0);
        const rows = fake.log.map((r, i) => [i + 1, r.DateCreated, r.ItemId, r.PlayDuration]);
        return ok({
          colums: ["RowId", "DateCreated", "ItemId", "PlayDuration"],
          results: rows.filter((r) => Number(r[0]) > after),
        });
      }
      const mark = /^\/UserPlayedItems\/([^/]+)$/.exec(u.pathname)?.[1];
      if (mark) {
        const date = u.searchParams.get("datePlayed");
        if (init.method === "DELETE") fake.unplayed(mark);
        else fake.played(mark, date ? Date.parse(date) : T0);
        return ok((fake.items.find((i) => i.Id === mark) as Item).UserData);
      }
      if (u.pathname === "/Items") {
        const all = [...fake.items, fake.series];
        const ids = u.searchParams.get("ids")?.split(",");
        const term = u.searchParams.get("searchTerm")?.toLowerCase();
        const parent = u.searchParams.get("parentId");
        let hits = all;
        if (ids) hits = all.filter((i) => ids.includes(i.Id));
        else if (term) hits = all.filter((i) => String(i.Name).toLowerCase().includes(term));
        else if (parent) hits = all.filter((i) => i.SeriesId === parent);
        else if (u.searchParams.get("isPlayed") === "true") {
          hits = all.filter((i) => (i.UserData as { Played?: boolean } | undefined)?.Played);
        }
        return ok({ Items: hits, TotalRecordCount: hits.length });
      }
      return { status: 404, text: "" };
    },
  };
  return fake;
}

interface SessionOptions {
  item?: string;
  user?: string;
  id?: string;
  start: number;
  end: number;
  /** The last real position, as a share of the runtime. */
  at?: number | null;
}

async function setup(o: { env?: Record<string, string>; link?: boolean } = {}) {
  const jf = fakeJellyfin();
  const send = (async (url: string, init: never) => jf.send(url, init)) as never;
  const t = await boot(T0, { channelSend: send, ...(o.env ? { env: o.env } : {}) });
  const rowan = (
    t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'rowan'").get() as { id: string }
  ).id;
  const media = () => {
    if (!t.core.media) throw new Error("No media servers here");
    return t.core.media;
  };
  const plugin = () => {
    if (!t.core.jellyfinPlugin) throw new Error("No plugin module here");
    return t.core.jellyfinPlugin;
  };
  const request = async (method: string, path: string, body?: unknown, key?: string) => {
    const r = await t.app.request(`/api/v1/plugins/jellyfin${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
  };
  const newCode = async () =>
    (await t.me.post("/media-servers/jellyfin-plugin/code", {})).body.code as string;
  const pairBody = (code: string, apiKey = API_KEY, url = "https://jf.lan") => ({
    code,
    server: { id: SERVER_ID, name: "Home", version: "10.11.11", url },
    apiKey,
    pluginVersion: "0.1.0",
  });
  const pair = async (apiKey = API_KEY) =>
    request("POST", "/pair", pairBody(await newCode(), apiKey));
  const serverId = () =>
    (t.core.dbs.app.prepare("SELECT id FROM media_servers").get() as { id: string }).id;
  const linked = async () => {
    await t.me.put(`/media-servers/${serverId()}/links/${rowan}`, { remoteUserId: "u1" });
    for (let i = 0; i < 400; i++) {
      const s = (await t.me.get("/media-servers")).body.servers[0];
      if (s?.links[0]?.importedAt) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("The history never came in");
  };
  let key = "";
  if (o.link !== false) {
    key = (await pair()).body.key;
    await linked();
  }
  const session = (s: SessionOptions) => {
    const share = s.at === undefined ? 0.95 : s.at;
    const item = s.item ?? "f1";
    const runtime = item === "f1" ? 7200 : 1320;
    return {
      id: s.id ?? uuidv7(s.end),
      type: "session",
      userId: s.user ?? "u1",
      itemId: item,
      at: new Date(s.end).toISOString(),
      item: {
        kind: item === "f1" ? "movie" : "episode",
        name: item === "f1" ? "Northbound" : "Episode",
        providerIds: item === "f1" ? { tmdb: "7001" } : {},
      },
      sessionId: `play-${s.start}`,
      startedAt: new Date(s.start).toISOString(),
      endedAt: new Date(s.end).toISOString(),
      positionSeconds: share === null ? null : Math.round(runtime * share),
      playedSeconds: Math.round(runtime * (share ?? 0.5)),
      runtimeSeconds: runtime,
      playedPercentage: 90,
    };
  };
  const mark = (type: "marked" | "unmarked", item = "f1", at = t.now()) => ({
    id: uuidv7(at),
    type,
    userId: "u1",
    itemId: item,
    at: new Date(at).toISOString(),
    item: { kind: item === "f1" ? "movie" : "episode", name: "x", providerIds: {} },
  });
  /** Sends events and lets Dimfall handle them. */
  const deliver = async (...events: unknown[]) => {
    const r = await request("POST", "/events", { events }, key);
    expect(r.status).toBe(200);
    await plugin().handle();
    return r.body.results as { id: string; status: string; code?: string }[];
  };
  const status = (playing: unknown[] = []) =>
    request(
      "POST",
      "/status",
      {
        sentAt: new Date(t.now()).toISOString(),
        serverVersion: "10.11.11",
        pluginVersion: "0.1.0",
        waiting: 0,
        playing,
      },
      key,
    );
  const viewings = () =>
    t.core.dbs.app
      .prepare(
        "SELECT id, title_key AS k, episode_id AS e, watched_at AS at FROM watch_events WHERE source = 'jellyfin' AND deleted_at IS NULL ORDER BY watched_at",
      )
      .all() as { id: string; k: string; e: number | null; at: number | null }[];
  const reimport = () => media().reimportLink(serverId(), rowan, { removeMissing: true }).done;
  return {
    t,
    jf,
    send,
    rowan,
    media,
    plugin,
    request,
    newCode,
    pairBody,
    pair,
    serverId,
    linked,
    session,
    mark,
    deliver,
    status,
    viewings,
    reimport,
    key: () => key,
  };
}

describe("pairing", () => {
  test("a revoked code connects nothing, and only an admin revokes it", async () => {
    const s = await setup({ link: false });
    const path = "/media-servers/jellyfin-plugin/code";
    const code = await s.newCode();
    const sam = await s.t.addFriend("sam");
    expect((await sam.del(path, undefined)).status).toBe(403);
    expect((await s.t.me.del(path, undefined)).status).toBe(204);
    const r = await s.request("POST", "/pair", s.pairBody(code));
    expect([r.status, r.body.code]).toEqual([403, "pairing_code_invalid"]);
    await s.t.core.stop();
  });

  test("a new server is connected, and the key is shown to the plugin only", async () => {
    const s = await setup({ link: false });
    const r = await s.pair();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      key: expect.stringMatching(/^dfp_[A-Za-z0-9_-]{43}$/),
      name: "Dimfall",
      keepApiKey: true,
    });
    const list = (await s.t.me.get("/media-servers")).body;
    expect(list.servers).toEqual([
      expect.objectContaining({ kind: "jellyfin", url: "https://jf.lan", name: "Home" }),
    ]);
    const admin = (await s.t.me.get("/media-servers/jellyfin-plugin")).body;
    expect(admin.plugins).toEqual([
      expect.objectContaining({ serverId: s.serverId(), pluginVersion: "0.1.0", waiting: 0 }),
    ]);
    const shown = JSON.stringify([list, admin]) + s.t.lines.join("\n");
    expect(shown).not.toContain(r.body.key);
    expect(shown).not.toContain(API_KEY);
    await s.t.core.stop();
  });

  test("the same server again keeps links, history and a working API key; the old key stops", async () => {
    const s = await setup();
    s.jf.played("f1", T0 - 5 * D);
    await s.reimport();
    const before = s.viewings();
    expect(before).toHaveLength(1);
    const id = s.serverId();
    s.jf.keys.add(NEW_KEY);
    const r = await s.pair(NEW_KEY);
    expect(r.body.keepApiKey).toBe(false);
    expect(s.serverId()).toBe(id);
    expect(s.viewings()).toEqual(before);
    expect((await s.t.me.get("/media-servers")).body.servers[0].links).toHaveLength(1);
    expect((await s.request("DELETE", "/pair", undefined, s.key())).status).toBe(401);
    expect((await s.request("DELETE", "/pair", undefined, r.body.key)).status).toBe(204);
    await s.t.core.stop();
  });

  test("a server connected by hand is recognised, and its revoked key is replaced", async () => {
    const s = await setup({ link: false });
    await s.t.me.post("/media-servers", {
      kind: "jellyfin",
      url: "https://old.lan",
      apiKey: API_KEY,
    });
    const id = s.serverId();
    s.jf.keys = new Set([NEW_KEY]);
    const r = await s.pair(NEW_KEY);
    expect(r.body.keepApiKey).toBe(true);
    expect((await s.t.me.get("/media-servers")).body.servers).toEqual([
      expect.objectContaining({ id, url: "https://jf.lan" }),
    ]);
    await s.linked();
    await s.t.core.stop();
  });

  test("claiming a known server's ID from another address gets neither its place nor its key", async () => {
    const s = await setup();
    const mine = "the-callers-own-key";
    s.jf.foreign.set("evil.lan", { id: SERVER_ID, keys: new Set([mine, API_KEY]) });
    const code = await s.newCode();
    const r = await s.request("POST", "/pair", s.pairBody(code, mine, "https://evil.lan"));
    expect([r.status, r.body.code]).toEqual([422, "server_moved"]);
    expect(s.jf.asked).not.toContainEqual({ host: "evil.lan", token: API_KEY });
    // With the known address away it proves no more.
    s.jf.gone.add("jf.lan");
    const away = await s.request("POST", "/pair", s.pairBody(code, mine, "https://evil.lan"));
    expect(away.body.code).toBe("server_moved");
    expect(s.jf.asked).not.toContainEqual({ host: "evil.lan", token: API_KEY });
    s.jf.gone.clear();
    expect((await s.t.me.get("/media-servers")).body.servers[0].url).toBe("https://jf.lan");
    expect((await s.status()).status).toBe(200);
    await s.t.core.stop();
  });

  test("a moved server comes back with a code made for it", async () => {
    const s = await setup();
    const id = s.serverId();
    s.jf.gone.add("jf.lan");
    s.jf.keys.add(NEW_KEY);
    const made = await s.t.me.post("/media-servers/jellyfin-plugin/code", { serverId: id });
    const body = s.pairBody(made.body.code, NEW_KEY, "https://new.lan");
    const r = await s.request("POST", "/pair", body);
    expect([r.status, r.body.keepApiKey]).toEqual([200, true]);
    expect(s.jf.asked).not.toContainEqual({ host: "new.lan", token: API_KEY });
    const { servers } = (await s.t.me.get("/media-servers")).body;
    expect(servers).toEqual([expect.objectContaining({ id, url: "https://new.lan" })]);
    expect(servers[0].links).toHaveLength(1);
    await s.t.core.stop();
  });

  test("pairing at a new address uses the plugin's key there, also when the old one still works", async () => {
    const s = await setup();
    s.jf.foreign.set("new.lan", { id: SERVER_ID, keys: new Set([NEW_KEY]) });
    const made = await s.t.me.post("/media-servers/jellyfin-plugin/code", {
      serverId: s.serverId(),
    });
    const body = s.pairBody(made.body.code, NEW_KEY, "https://new.lan");
    const r = await s.request("POST", "/pair", body);
    expect([r.status, r.body.keepApiKey]).toEqual([200, true]);
    s.t.tick(5 * MIN);
    await s.media().poll();
    expect(s.jf.asked).not.toContainEqual({ host: "new.lan", token: API_KEY });
    expect((await s.t.me.get("/media-servers")).body.servers[0].lastError).toBeNull();
    await s.t.core.stop();
  });

  test("a wrong, used or expired code gives one answer", async () => {
    const s = await setup({ link: false });
    const wrong = await s.request("POST", "/pair", s.pairBody("AAAA-BBBB-CCCC"));
    expect([wrong.status, wrong.body.code]).toEqual([403, "pairing_code_invalid"]);
    const old = await s.newCode();
    const code = await s.newCode();
    expect((await s.request("POST", "/pair", s.pairBody(old))).status).toBe(403);
    expect((await s.request("POST", "/pair", s.pairBody(code.toLowerCase()))).status).toBe(200);
    expect((await s.request("POST", "/pair", s.pairBody(code))).status).toBe(403);
    const late = await s.newCode();
    s.t.tick(10 * MIN + 1);
    expect((await s.request("POST", "/pair", s.pairBody(late))).status).toBe(403);
    expect((await s.request("POST", "/pair", { code: late })).body.code).toBe("invalid_request");
    await s.t.core.stop();
  });

  test("what does not answer as that server stores nothing, and the code stays", async () => {
    const s = await setup({ link: false });
    const code = await s.newCode();
    const tryIt = async (body = s.pairBody(code)) => {
      const r = await s.request("POST", "/pair", body);
      return [r.status, r.body.code];
    };
    s.jf.down = true;
    expect(await tryIt()).toEqual([422, "server_unreachable"]);
    s.jf.down = false;
    s.jf.id = "ffffffffffffffffffffffffffffffff";
    expect(await tryIt()).toEqual([422, "server_mismatch"]);
    s.jf.id = PLAIN_ID;
    expect(await tryIt(s.pairBody(code, "not-the-key"))).toEqual([422, "server_key_refused"]);
    const bad = s.pairBody(code);
    bad.server.url = "ftp://jf.lan";
    expect(await tryIt(bad)).toEqual([422, "server_url_blocked"]);
    expect((await s.t.me.get("/media-servers")).body.servers).toEqual([]);
    expect((await tryIt())[0]).toBe(200);
    await s.t.core.stop();
  });

  test("wrong codes are limited", async () => {
    const s = await setup({ link: false });
    let last = 0;
    let wait: string | null = null;
    for (let i = 0; i < 11; i++) {
      const r = await s.request("POST", "/pair", s.pairBody("AAAA-BBBB-CCCC"));
      last = r.status;
      wait = r.headers.get("retry-after");
    }
    expect(last).toBe(429);
    expect(Number(wait)).toBeGreaterThan(0);
    await s.t.core.stop();
  });

  test("only the plugin's key opens its calls, and it opens nothing else", async () => {
    const s = await setup();
    const login = await s.t.app.request("/api/auth/sign-in/username", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "rowan", password: "correct horse 1" }),
    });
    const token = login.headers.get("set-auth-token") as string;
    const cookie = login.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    expect((await s.request("DELETE", "/pair", undefined, token)).status).toBe(401);
    const byCookie = await s.t.app.request("/api/v1/plugins/jellyfin/pair", {
      method: "DELETE",
      headers: { cookie, origin: "http://localhost" },
    });
    expect(byCookie.status).toBe(401);
    for (const path of ["/api/v1/media-servers", "/api/v1/me/media-servers"]) {
      const r = await s.t.app.request(path, { headers: { authorization: `Bearer ${s.key()}` } });
      expect(r.status).toBe(401);
    }
    await s.t.core.stop();
  });

  test("disconnecting makes the old key a 401; the server and its history stay", async () => {
    const s = await setup();
    await s.deliver(s.session({ start: T0 - 3 * H, end: T0 - H }));
    const r = await s.t.me.del(`/media-servers/${s.serverId()}/jellyfin-plugin`, undefined);
    expect(r.body.plugins).toEqual([]);
    const after = await s.status();
    expect([after.status, after.body.code]).toEqual([401, "plugin_key_invalid"]);
    expect(s.viewings()).toHaveLength(1);
    expect((await s.t.me.get("/media-servers")).body.servers).toHaveLength(1);
    await s.t.core.stop();
  });

  test("nothing exists on a public instance", async () => {
    const p = await bootPublic();
    const auth = await p.operatorAuth();
    for (const [method, path] of [
      ["POST", "/api/v1/plugins/jellyfin/pair"],
      ["POST", "/api/v1/plugins/jellyfin/status"],
      ["POST", "/api/v1/plugins/jellyfin/events"],
      ["DELETE", "/api/v1/plugins/jellyfin/pair"],
      ["POST", "/api/v1/media-servers/jellyfin-plugin/code"],
      ["GET", "/api/v1/media-servers/jellyfin-plugin"],
    ] as const) {
      const r = await p.call(method, path, method === "POST" ? {} : undefined, auth);
      expect([path, r.status]).toEqual([path, 404]);
    }
    await p.core.stop();
  });
});

describe("status", () => {
  test("answers the linked users, and keeps what the admin sees", async () => {
    const s = await setup();
    const r = await s.status([
      { sessionId: "a", userId: "u2", itemId: "f1", startedAt: new Date(T0).toISOString() },
    ]);
    expect(r.body).toEqual({
      users: ["u1"],
      minPluginVersion: "0.1.0",
      serverTime: new Date(T0).toISOString(),
    });
    const [p] = (await s.t.me.get("/media-servers/jellyfin-plugin")).body.plugins;
    expect(p).toMatchObject({ statusAt: new Date(T0).toISOString(), playing: 0 });
    await s.t.core.stop();
  });
});

describe("counting once", () => {
  test("85 % on Monday and the rest on Tuesday is one viewing", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H, at: 0.85 }));
    await s.media().poll();
    expect(s.viewings()).toEqual([]);
    s.t.tick(D);
    const tue = T0 + D;
    await s.deliver(s.session({ start: tue, end: tue + 20 * MIN }));
    s.jf.played("f1", tue, 2);
    await s.media().poll();
    expect(s.viewings()).toEqual([expect.objectContaining({ k: "movie:7001", at: tue })]);
    await s.t.core.stop();
  });

  test("a vanished app gives no viewing, also after the next poll and Import again", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H, at: 0.25 }));
    s.jf.played("f1", T0);
    await s.media().poll();
    s.t.tick(5 * MIN);
    await s.media().poll();
    expect(s.viewings()).toEqual([]);
    await s.reimport();
    expect(s.viewings()).toEqual([]);
    await s.t.core.stop();
  });

  for (const [name, hours] of [
    ["an evening", 2],
    ["an overnight pause", 11],
  ] as const) {
    for (const date of ["start", "end"] as const) {
      for (const first of ["session", "poll"] as const) {
        test(`${first} first, dated at the ${date}, ${name}: one viewing`, async () => {
          const s = await setup();
          const end = T0 + hours * H;
          s.t.tick(hours * H + MIN);
          s.jf.played("f1", date === "start" ? T0 : end);
          const deliver = () => s.deliver(s.session({ start: T0, end }));
          if (first === "session") {
            await deliver();
            await s.media().poll();
          } else {
            await s.media().poll();
            expect(s.viewings()).toHaveLength(1);
            await deliver();
          }
          s.t.tick(5 * MIN);
          await s.media().poll();
          expect(s.viewings()).toHaveLength(1);
          await s.t.core.stop();
        });
      }
    }
  }

  test("a deleted viewing stays deleted when the session arrives late and after Import again", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    // Jellyfin 12: the poll dates it at the end, hours after the session's own start.
    s.jf.played("f1", T0 + 2 * H);
    await s.media().poll();
    const [v] = s.viewings();
    s.t.core.tracking.deleteEvents(s.rowan, [(v as { id: string }).id]);
    await s.deliver(s.session({ start: T0 - 7 * H, end: T0 + 2 * H }));
    expect(s.viewings()).toEqual([]);
    await s.reimport();
    expect(s.viewings()).toEqual([]);
    await s.t.core.stop();
  });

  test("a rewatch the next day is a second viewing", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H }));
    s.jf.played("f1", T0);
    await s.media().poll();
    s.t.tick(D);
    s.jf.played("f1", T0 + D, 2);
    await s.media().poll();
    await s.deliver(s.session({ start: T0 + D, end: T0 + D + 2 * H }));
    expect(s.viewings().map((v) => v.at)).toEqual([T0, T0 + D]);
    await s.t.core.stop();
  });

  test("a mark by hand after an unfinished session counts, also days later", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H, at: 0.25 }));
    s.jf.played("f1", T0);
    await s.media().poll();
    expect(s.viewings()).toEqual([]);
    s.t.tick(3 * D);
    // Marked without a date: the last played date stays what it was.
    await s.deliver(s.mark("marked"));
    await s.media().poll();
    expect(s.viewings()).toHaveLength(1);
    await s.media().poll();
    expect(s.viewings()).toHaveLength(1);
    await s.t.core.stop();
  });

  for (const polled of [false, true]) {
    const when = polled ? "after a poll passed over it" : "before any poll";
    test(`a mark by hand while it still plays counts, ${when}`, async () => {
      const s = await setup();
      s.t.tick(H);
      s.jf.played("f1", T0);
      s.jf.sessions = [{ UserId: "u1", NowPlayingItem: { Id: "f1", Name: "Northbound" } }];
      await s.status([
        { sessionId: "x", userId: "u1", itemId: "f1", startedAt: new Date(T0).toISOString() },
      ]);
      await s.deliver(s.mark("marked"));
      if (polled) await s.media().poll();
      s.t.tick(5 * MIN);
      s.jf.sessions = [];
      await s.deliver(s.session({ start: T0, end: T0 + H + 4 * MIN, at: 0.5 }));
      await s.media().poll();
      expect(s.viewings()).toHaveLength(1);
      await s.media().poll();
      expect(s.viewings()).toHaveLength(1);
      await s.t.core.stop();
    });
  }

  test("marked and unmarked again while it plays is not a viewing", async () => {
    const s = await setup();
    s.t.tick(H);
    await s.deliver(s.mark("marked", "f1", T0 + 10 * MIN), s.mark("unmarked", "f1", T0 + 20 * MIN));
    await s.deliver(s.session({ start: T0, end: T0 + H, at: 0.5 }));
    s.jf.played("f1", T0);
    await s.media().poll();
    expect(s.viewings()).toEqual([]);
    await s.t.core.stop();
  });

  test("the echo of write back does not count twice", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H, at: 0.25 }));
    s.media().setWriteBack(s.serverId(), s.rowan, true);
    await s.t.me.post("/events", {
      events: [
        {
          id: uuidv7(s.t.now()),
          titleKey: "movie:7001",
          episodeId: null,
          watchedAt: new Date(T0).toISOString(),
          precision: "exact",
        },
      ],
    });
    await s.media().writeBack(s.rowan, "movie:7001", null);
    await s.deliver(s.mark("marked"));
    await s.media().poll();
    expect(s.viewings()).toEqual([]);
    await s.t.core.stop();
  });

  test("the poll leaves what is still playing, but not without a status or after a day", async () => {
    const playing = (startedAt: number) => [
      { sessionId: "a", userId: "u1", itemId: "f1", startedAt: new Date(startedAt).toISOString() },
    ];
    for (const [started, silence, inJellyfin, count] of [
      [T0, 0, true, 0],
      [T0, 16 * MIN, true, 1],
      [T0, 0, false, 1],
      [T0 - 25 * H, 0, true, 1],
    ] as const) {
      const s = await setup();
      s.t.tick(H);
      await s.status(playing(started));
      s.jf.sessions = inJellyfin ? [{ UserId: "u1", NowPlayingItem: film() }] : [];
      s.jf.played("f1", T0);
      s.t.tick(silence);
      await s.media().poll();
      expect([silence, inJellyfin, s.viewings().length]).toEqual([silence, inJellyfin, count]);
      await s.t.core.stop();
    }
  });

  test("unmarked within a day removes a mark by hand, after asking Jellyfin", async () => {
    const s = await setup();
    s.t.tick(H);
    await s.deliver(s.mark("marked"));
    s.jf.played("f1", s.t.now());
    await s.media().poll();
    expect(s.viewings()).toHaveLength(1);
    s.t.tick(H);
    // Jellyfin still calls it played: nothing is removed.
    await s.deliver(s.mark("unmarked"));
    expect(s.viewings()).toHaveLength(1);
    s.jf.unplayed("f1");
    await s.deliver(s.mark("unmarked"));
    expect(s.viewings()).toEqual([]);
    await s.t.core.stop();
  });

  test("unmarked after a day keeps the viewing", async () => {
    const s = await setup();
    s.t.tick(H);
    await s.deliver(s.mark("marked"));
    s.jf.played("f1", s.t.now());
    await s.media().poll();
    s.t.tick(25 * H);
    s.jf.unplayed("f1");
    await s.deliver(s.mark("unmarked"));
    expect(s.viewings()).toHaveLength(1);
    await s.t.core.stop();
  });

  test("a really played season that is unmarked the same day stays", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    await s.deliver(
      s.session({ item: "e1", start: T0, end: T0 + 20 * MIN }),
      s.session({ item: "e2", start: T0 + H, end: T0 + H + 20 * MIN }),
    );
    for (const id of ["e1", "e2"]) s.jf.unplayed(id);
    await s.deliver(s.mark("unmarked", "e1"), s.mark("unmarked", "e2"));
    expect(s.viewings().map((v) => v.e)).toEqual([E(1, 1), E(1, 2)]);
    await s.t.core.stop();
  });

  test("an event about someone who left Jellyfin does not hold up the others", async () => {
    let refuse = false;
    const s = await setup();
    const send = s.jf.send;
    s.jf.send = async (url, init) =>
      refuse && new URL(url).searchParams.get("userId") === "u2"
        ? { status: 404, text: "" }
        : send(url, init);
    await s.t.addFriend("sam");
    const samId = (
      s.t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as {
        id: string;
      }
    ).id;
    await s.t.me.put(`/media-servers/${s.serverId()}/links/${samId}`, { remoteUserId: "u2" });
    s.t.core.dbs.app.prepare("UPDATE media_links SET imported_at = ?").run(s.t.now());
    refuse = true;
    s.t.tick(5 * H);
    const start = s.t.now() - 4 * H;
    await s.deliver(
      s.session({ user: "u2", start, end: start + H }),
      s.session({ start: start + H, end: start + 3 * H }),
    );
    // Both count: what the plugin said about the film is enough.
    expect(s.viewings()).toHaveLength(2);
    const [p] = (await s.t.me.get("/media-servers/jellyfin-plugin")).body.plugins;
    expect(p.unhandled).toBe(0);
    await s.t.core.stop();
  });

  test("a first import that keeps failing does not make the plugin's job run in circles", async () => {
    const s = await setup();
    s.t.core.dbs.app.prepare("UPDATE media_links SET imported_at = NULL").run();
    s.jf.down = true;
    s.t.tick(3 * H);
    await s.request(
      "POST",
      "/events",
      { events: [s.session({ start: T0, end: T0 + 2 * H })] },
      s.key(),
    );
    expect(await s.plugin().handle(s.serverId())).toBeNull();
    await s.t.core.stop();
  });

  test("events during a first import wait; someone not linked is refused and stored nowhere", async () => {
    const s = await setup();
    s.t.core.dbs.app.prepare("UPDATE media_links SET imported_at = NULL").run();
    s.t.tick(3 * H);
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H }));
    expect(s.viewings()).toEqual([]);
    const [p] = (await s.t.me.get("/media-servers/jellyfin-plugin")).body.plugins;
    expect(p.unhandled).toBe(1);
    const r = await s.deliver(s.session({ user: "u2", start: T0, end: T0 + 2 * H }));
    expect(r[0]).toMatchObject({ status: "refused", code: "not_linked" });
    const n = s.t.core.dbs.app.prepare("SELECT count(*) AS n FROM jellyfin_events").get();
    expect(n).toEqual({ n: 1 });
    await s.media().poll();
    await s.plugin().handle();
    expect(s.viewings()).toHaveLength(1);
    await s.t.core.stop();
  });

  test("Import again keeps a session's verdict and ID; Playback Reporting's copy counts once", async () => {
    const s = await setup();
    s.t.tick(3 * D);
    // A viewing with a long pause, and an unfinished one of an episode.
    await s.deliver(
      s.session({ start: T0, end: T0 + 9 * H }),
      s.session({ item: "e1", start: T0 + D, end: T0 + D + 20 * MIN, at: 0.3 }),
    );
    const before = s.viewings();
    expect(before).toHaveLength(1);
    // As 10.11 keeps them: the date and the log's stamp are the start.
    s.jf.played("f1", T0);
    s.jf.played("e1", T0 + D);
    const stamp = (at: number) => new Date(at).toISOString().replace("T", " ").slice(0, 19);
    s.jf.log = [
      { ItemId: "f1", DateCreated: stamp(T0), PlayDuration: 6900 },
      { ItemId: "e1", DateCreated: stamp(T0 + D), PlayDuration: 1300 },
    ];
    await s.reimport();
    expect(s.viewings()).toEqual(before);
    await s.reimport();
    expect(s.viewings()).toEqual(before);
    s.t.core.tracking.deleteEvents(s.rowan, [(before[0] as { id: string }).id]);
    await s.reimport();
    expect(s.viewings()).toEqual([]);
    await s.t.core.stop();
  });

  test("sent twice, or resent, counts once; a restart before handling loses nothing", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    const ev = s.session({ start: T0, end: T0 + 2 * H });
    const send = () => s.request("POST", "/events", { events: [ev, ev] }, s.key());
    expect((await send()).body.results).toEqual([
      { id: ev.id, status: "accepted" },
      { id: ev.id, status: "accepted" },
    ]);
    const dataDir = s.t.dataDir;
    await s.t.core.stop();

    const again = await boot(T0 + 4 * H, { channelSend: s.send, env: { DATA_DIR: dataDir } });
    const count = () =>
      again.core.dbs.app
        .prepare("SELECT count(*) AS n FROM watch_events WHERE source = 'jellyfin'")
        .get();
    for (let i = 0; i < 20; i++) await again.core.queue.runOne();
    expect(count()).toEqual({ n: 1 });
    const r = await again.app.request("/api/v1/plugins/jellyfin/events", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${s.key()}` },
      body: JSON.stringify({ events: [ev] }),
    });
    expect(r.status).toBe(200);
    await again.core.jellyfinPlugin?.handle();
    expect(count()).toEqual({ n: 1 });
    await again.core.stop();
  });

  test("an item gone from the server is matched by what the event says", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    s.jf.items = [];
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H }));
    expect(s.viewings()).toEqual([expect.objectContaining({ k: "movie:7001", at: T0 })]);
    await s.t.core.stop();
  });

  test("while Jellyfin cannot be reached the event waits", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    s.jf.down = true;
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H }));
    expect(s.viewings()).toEqual([]);
    s.jf.down = false;
    await s.plugin().handle();
    expect(s.viewings()).toHaveLength(1);
    await s.t.core.stop();
  });
});

describe("limits", () => {
  test("a server that is away is asked once, not once per waiting event", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    s.jf.down = true;
    s.jf.calls = 0;
    const one = (n: number) => s.session({ item: `e${n}`, start: T0 + n * MIN, end: T0 + H });
    await s.deliver(one(1), one(2), one(3));
    expect(s.jf.calls).toBeLessThanOrEqual(2);
    expect(await s.plugin().handle(s.serverId())).toBeNull();
    s.jf.down = false;
    await s.plugin().handle();
    expect(s.viewings()).toHaveLength(3);
    await s.t.core.stop();
  });

  test("a clock that runs an hour ahead loses nothing", async () => {
    const s = await setup();
    const theirs = T0 + H;
    await s.request(
      "POST",
      "/status",
      {
        sentAt: new Date(theirs).toISOString(),
        serverVersion: "10.11.11",
        pluginVersion: "0.1.0",
        waiting: 0,
        playing: [],
      },
      s.key(),
    );
    const [r] = await s.deliver(s.session({ start: theirs - 2 * H, end: theirs }));
    expect(r?.status).toBe("accepted");
    expect(s.viewings()).toHaveLength(1);
    await s.t.core.stop();
  });

  test("handled marks are dropped after a month, sessions stay", async () => {
    const s = await setup();
    s.t.tick(3 * H);
    s.jf.played("e1", T0);
    await s.deliver(s.session({ start: T0, end: T0 + 2 * H }), s.mark("marked", "e1"));
    await s.media().poll();
    s.t.tick(32 * D);
    await s.plugin().handle();
    const left = s.t.core.dbs.app.prepare("SELECT type FROM jellyfin_events").all();
    expect(left).toEqual([{ type: "session" }]);
    await s.t.core.stop();
  });

  test("101 events, 257 kB, too old, in the future, another server's person, the rate", async () => {
    const s = await setup();
    const send = (body: unknown) => s.request("POST", "/events", body, s.key());
    const one = s.session({ start: T0 - 2 * H, end: T0 - H });
    const many = await send({ events: Array.from({ length: 101 }, () => one) });
    expect([many.status, many.body.code]).toEqual([400, "invalid_request"]);
    expect((await send({ events: [] })).status).toBe(400);
    expect((await send({ events: [{ ...one, pad: "x".repeat(257 * 1024) }] })).status).toBe(413);

    const old = s.session({ start: T0 - 31 * D - H, end: T0 - 31 * D });
    const ahead = s.session({ start: T0, end: T0 + H });
    const other = s.session({ start: T0 - 2 * H, end: T0 - H, user: "someone" });
    const long = s.session({ start: T0 - 30 * H, end: T0 - H });
    const series = { ...one, id: uuidv7(T0), item: { ...one.item, kind: "series" } };
    const broken = { ...one, id: "not-an-id" };
    const r = await send({ events: [old, ahead, other, long, series, broken] });
    expect(r.body.results.map((x: { code: string }) => x.code)).toEqual([
      "too_old",
      "in_future",
      "not_linked",
      "invalid",
      "unsupported_item",
      "invalid",
    ]);

    let last = await s.status();
    for (let i = 0; i < 120 && last.status === 200; i++) last = await s.status();
    expect([last.status, last.body.code]).toEqual([429, "rate_limited"]);
    expect(Number(last.headers.get("retry-after"))).toBeGreaterThan(0);
    s.t.tick(MIN);
    expect((await s.status()).status).toBe(200);
    await s.t.core.stop();
  });
});
