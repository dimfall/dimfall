import { uuidv7, viewings } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fakeTautulli, historyRow, TAUTULLI_KEY, type TautulliState } from "./fixtures/tautulli.ts";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const OWNER = "owner-token-1234";
const ANN = "ann-account-token";
const ANN_SERVER = "ann-server-token";
const T = Math.floor(Date.UTC(2026, 8, 1, 20) / 1000);

type Meta = Record<string, unknown> & { lastViewedAt?: number };

/** A Plex Media Server and plex.tv, answering like the real ones for the tokens they know. */
function fakePlex(
  state: {
    approved: boolean;
    access: boolean;
    revoked: boolean;
    pinBy: string | null;
    watched: Record<string, Meta[]>;
    deck?: Record<string, Meta[]>;
    sessions?: Meta[];
    /** Write back as Plex saw it: "<token> played <key>". */
    scrobbled?: string[];
    /** The server's own play history, every account's (`/status/sessions/history/all`). */
    history?: Meta[];
  },
  calls: string[],
) {
  return async (url: string, init: { method?: string; headers?: Record<string, string> }) => {
    const u = new URL(url);
    calls.push(`${init.method ?? "GET"} ${u.host}${u.pathname}${u.search}`);
    const token = init.headers?.["x-plex-token"];
    const ok = (v: unknown) => ({ status: 200, text: JSON.stringify(v) });
    if (u.host === "plex.tv") {
      const client = init.headers?.["x-plex-client-identifier"] ?? null;
      if (u.pathname === "/api/v2/pins" && init.method === "POST") {
        state.pinBy = client;
        return ok({ id: 77, code: "ABCD" });
      }
      // plex.tv lets only the client that made a PIN read it.
      if (u.pathname === "/api/v2/pins/77") {
        if (client !== state.pinBy) return { status: 404, text: "" };
        return ok({ id: 77, code: "ABCD", authToken: state.approved ? ANN : null });
      }
      if (u.pathname === "/api/v2/user") {
        if (token === OWNER) return ok({ id: 1, username: "owner", title: "Owner" });
        if (token === ANN) return ok({ id: 2, username: "ann", title: "Ann" });
        return { status: 401, text: "" };
      }
      if (u.pathname === "/api/v2/resources" && token === ANN) {
        return ok(
          state.access
            ? [{ clientIdentifier: "m1", provides: "server", accessToken: ANN_SERVER }]
            : [],
        );
      }
      return { status: 404, text: "" };
    }
    // The server: `/identity` for anyone; the rest for the owner's token, or Ann's own token.
    if (u.pathname === "/identity") {
      return ok({
        MediaContainer: { friendlyName: "Home Plex", version: "1.41.0", machineIdentifier: "m1" },
      });
    }
    const who = token === OWNER ? "owner" : token === ANN_SERVER && !state.revoked ? "ann" : null;
    if (!who) return { status: 401, text: "" };
    if (u.pathname === "/library/onDeck") {
      return ok({ MediaContainer: { Metadata: state.deck?.[who] ?? [] } });
    }
    // The server's accounts and its play history: the owner's token only. Shapes from Plex's API
    // document (`GET /accounts`, `GET /status/sessions/history/all`).
    if (u.pathname === "/accounts") {
      if (who !== "owner") return { status: 401, text: "" };
      return ok({
        MediaContainer: {
          size: ACCOUNTS.length,
          identifier: "com.plexapp.system.accounts",
          Account: ACCOUNTS.map((a) => ({ ...a, key: `/accounts/${a.id}`, thumb: "" })),
        },
      });
    }
    if (u.pathname === "/status/sessions/history/all") {
      if (who !== "owner") return { status: 401, text: "" };
      const q = u.searchParams;
      const account = q.get("accountID");
      const after = q.get("viewedAt>");
      const all = (state.history ?? [])
        .filter(
          (h) =>
            (account === null || String(h.accountID) === account) &&
            (after === null || Number(h.viewedAt) > Number(after)),
        )
        .sort((a, b) => Number(b.viewedAt) - Number(a.viewedAt));
      // A page is never more than two here, whatever was asked: paging has to work.
      const start = Number(q.get("X-Plex-Container-Start") ?? 0);
      const size = Math.min(2, Number(q.get("X-Plex-Container-Size") ?? 2));
      const page = all.slice(start, start + size);
      return ok({
        MediaContainer: { offset: start, size: page.length, totalSize: all.length, Metadata: page },
      });
    }
    // Only the owner's token may see everyone's sessions.
    if (u.pathname === "/status/sessions") {
      if (who !== "owner") return { status: 401, text: "" };
      return ok({ MediaContainer: { Metadata: state.sessions ?? [] } });
    }
    if (u.pathname === "/library/sections") {
      return ok({
        MediaContainer: {
          Directory: [
            { key: "1", type: "movie" },
            { key: "2", type: "show" },
            { key: "3", type: "artist" },
          ],
        },
      });
    }
    // Plex's `>>=` is "greater than": `viewCount>>=0` is played, `lastViewedAt>>=` after.
    const since = /lastViewedAt%3E%3E=(\d+)/.exec(u.search)?.[1];
    const views = /viewCount%3E%3E=(\d+)/.exec(u.search)?.[1];
    const mine = (state.watched[who] ?? []).filter(
      (m) =>
        (!since || (m.lastViewedAt ?? 0) > Number(since)) &&
        (views === undefined || Number(m.viewCount ?? 0) > Number(views)),
    );
    if (u.pathname === "/library/sections/1/all") {
      return ok({ MediaContainer: { Metadata: mine.filter((m) => m.type === "movie") } });
    }
    if (u.pathname === "/library/sections/2/all") {
      return ok({ MediaContainer: { Metadata: mine.filter((m) => m.type === "episode") } });
    }
    // Write back: search by name, read an item with its GUIDs, a show's episodes, mark played.
    if (u.pathname === "/hubs/search") {
      const q = (u.searchParams.get("query") ?? "").toLowerCase();
      const all = state.watched[who] ?? [];
      return ok({
        MediaContainer: {
          Hub: [
            {
              type: "movie",
              Metadata: all
                .filter((m) => m.type === "movie" && String(m.title).toLowerCase().includes(q))
                .map((m) => ({ ratingKey: m.ratingKey, type: "movie" })),
            },
            {
              type: "show",
              Directory: "the lantern keepers".includes(q)
                ? [{ ratingKey: "100", type: "show" }]
                : [],
            },
          ],
        },
      });
    }
    if (u.pathname === "/library/metadata/100/allLeaves") {
      return ok({
        MediaContainer: {
          Metadata: [
            episode(),
            episode({ ratingKey: "13", index: 2, viewCount: 0 }),
            episode({ ratingKey: "15", index: 3, viewCount: 0, lastViewedAt: undefined }),
          ],
        },
      });
    }
    if (u.pathname === "/:/scrobble" || u.pathname === "/:/unscrobble") {
      const played = u.pathname === "/:/scrobble";
      const key = u.searchParams.get("key");
      state.scrobbled = [
        ...(state.scrobbled ?? []),
        `${token} ${played ? "played" : "unplayed"} ${key}`,
      ];
      return { status: 200, text: "" };
    }
    // Several items at once; Plex refuses the list when one of them is gone from the library.
    const several = /^\/library\/metadata\/(\d+(?:,\d+)+)$/.exec(u.pathname)?.[1];
    if (several) {
      const keys = several.split(",");
      const all = state.watched[who] ?? [];
      const hits = keys.map((k) => all.find((m) => m.ratingKey === k));
      if (hits.some((h) => !h)) return { status: 404, text: "" };
      return ok({ MediaContainer: { Metadata: hits } });
    }
    const single = /^\/library\/metadata\/(\d+)$/.exec(u.pathname)?.[1];
    if (single && single !== "100") {
      const marked = (k: string) =>
        (state.scrobbled ?? [])
          .filter((x) => x.endsWith(` ${k}`))
          .at(-1)
          ?.includes(" played ");
      const hit = [
        ...(state.watched[who] ?? []),
        episode({ ratingKey: "13", index: 2, viewCount: marked("13") ? 1 : 0 }),
        episode({
          ratingKey: "15",
          index: 3,
          viewCount: marked("15") ? 1 : 0,
          lastViewedAt: marked("15") ? T + 7200 : undefined,
        }),
      ].find((m) => m.ratingKey === single);
      return ok({ MediaContainer: { Metadata: hit ? [{ ...hit, Guid: hit.Guid ?? [] }] : [] } });
    }
    if (u.pathname === "/library/metadata/100") {
      return ok({
        MediaContainer: {
          Metadata: [
            {
              ratingKey: "100",
              type: "show",
              title: "The Lantern Keepers",
              year: 2021,
              Guid: [{ id: "tmdb://9001" }, { id: "tvdb://390001" }],
            },
          ],
        },
      });
    }
    return { status: 404, text: "" };
  };
}

/** The server's accounts: its system account, the owner, a managed Home user, and Ann (shared). */
const ACCOUNTS = [
  { id: 0, name: "" },
  { id: 1, name: "owner" },
  { id: 5001, name: "Kid" },
  { id: 2, name: "ann" },
];

/** One entry in the server's history: one viewing of one item by one account. */
const viewing = (accountID: number, viewedAt: number, m: Meta): Meta => ({
  historyKey: `/status/sessions/history/${accountID}${viewedAt}`,
  key: `/library/metadata/${m.ratingKey}`,
  ratingKey: m.ratingKey,
  librarySectionID: m.type === "movie" ? "1" : "2",
  type: m.type,
  title: m.title,
  ...(m.type === "episode"
    ? {
        grandparentKey: `/library/metadata/${m.grandparentRatingKey}`,
        grandparentRatingKey: m.grandparentRatingKey,
        grandparentTitle: m.grandparentTitle,
        parentIndex: m.parentIndex,
        index: m.index,
      }
    : { originallyAvailableAt: `${m.year}-03-01` }),
  viewedAt,
  accountID,
  deviceID: 3,
});

const film = (o: Partial<Meta> = {}): Meta => ({
  ratingKey: "10",
  type: "movie",
  title: "Northbound",
  year: 2019,
  viewCount: 2,
  lastViewedAt: T,
  Guid: [{ id: "tmdb://7001" }, { id: "imdb://tt7000001" }],
  ...o,
});
const episode = (o: Partial<Meta> = {}): Meta => ({
  ratingKey: "11",
  type: "episode",
  title: "Episode 1",
  grandparentRatingKey: "100",
  grandparentTitle: "The Lantern Keepers",
  parentIndex: 1,
  index: 1,
  viewCount: 1,
  lastViewedAt: T + 3600,
  ...o,
});

async function setup() {
  const state = {
    approved: false,
    access: true,
    revoked: false,
    pinBy: null as string | null,
    deck: undefined as Record<string, Meta[]> | undefined,
    sessions: undefined as Meta[] | undefined,
    scrobbled: undefined as string[] | undefined,
    history: undefined as Meta[] | undefined,
    watched: {
      owner: [film(), episode(), film({ ratingKey: "14", viewCount: 0, lastViewedAt: undefined })],
      ann: [episode({ ratingKey: "12", index: 2 })],
    },
  };
  const calls: string[] = [];
  /** The Tautulli that watches this server: it knows the owner (1), Ann (2) and Kid (5001). */
  const tautulli: TautulliState = { machineId: "m1", users: ["1", "2", "5001"], history: [] };
  const plex = fakePlex(state, calls);
  const tau = fakeTautulli(tautulli, calls);
  const t = await boot(Date.UTC(2026, 9, 16, 20), {
    channelSend: (async (url: string, init: { headers?: Record<string, string> }) =>
      new URL(url).host === "tautulli.lan:8181" ? tau(url, init) : plex(url, init)) as never,
  });
  const idOf = (username: string) =>
    (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as {
        id: string;
      }
    ).id;
  const count = (userId: string) =>
    (
      t.core.dbs.app
        .prepare("SELECT count(*) AS n FROM watch_events WHERE user_id = ? AND source = 'plex'")
        .get(userId) as { n: number }
    ).n;
  const serverId = (
    await t.me.post("/media-servers", {
      kind: "plex",
      url: "https://plex.lan:32400",
      apiKey: OWNER,
    })
  ).body.servers[0].id as string;
  return { t, state, calls, idOf, count, serverId, tautulli };
}

async function settled(t: Awaited<ReturnType<typeof setup>>["t"], links: number) {
  for (let i = 0; i < 100; i++) {
    const s = (await t.me.get("/media-servers")).body.servers[0];
    if (
      s.links.length === links &&
      s.links.every((l: { importedAt: string | null }) => l.importedAt)
    ) {
      return s;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("The history never came in");
}

describe("Plex", () => {
  test("connecting reads the server's name; the token's account is the one to link", async () => {
    const { t, serverId } = await setup();
    const s = (await t.me.get("/media-servers")).body.servers[0];
    expect(s).toMatchObject({ kind: "plex", name: "Home Plex", version: "1.41.0" });
    expect(JSON.stringify(s)).not.toContain(OWNER);
    expect((await t.me.get(`/media-servers/${serverId}/users`)).body.users[0]).toEqual({
      id: "1",
      name: "owner",
    });
    await t.core.stop();
  });

  test("the admin can link anyone with an account on the server, managed Home users too", async () => {
    const { t, serverId } = await setup();
    expect((await t.me.get(`/media-servers/${serverId}/users`)).body.users).toEqual([
      { id: "1", name: "owner" },
      { id: "account:5001", name: "Kid" },
      { id: "account:2", name: "ann" },
    ]);
    await t.core.stop();
  });

  test("a managed Home user's history comes from the server's own history, theirs only", async () => {
    const { t, state, calls, serverId, idOf, count } = await setup();
    const kid = await t.addFriend("kid");
    state.history = [
      viewing(5001, T - 86_400, film()),
      viewing(5001, T, film()),
      viewing(5001, T + 3600, episode()),
      // Gone from the library since: only its name is left, so it waits in the queue.
      viewing(5001, T + 100, { ratingKey: "99", type: "movie", title: "Zzqx Unknown", year: 1990 }),
      viewing(2, T + 50, film()),
      viewing(1, T + 60, episode({ ratingKey: "12", index: 2 })),
    ];
    await t.me.put(`/media-servers/${serverId}/links/${idOf("kid")}`, {
      remoteUserId: "account:5001",
    });
    const s = await settled(t, 1);
    expect(s.links[0]).toMatchObject({ remoteName: "Kid", canWriteBack: false });
    expect(calls.some((c) => c.includes("/status/sessions/history/all?accountID=5001"))).toBe(true);
    // Neither the library sections nor anyone else's history.
    expect(calls.some((c) => c.includes("/library/sections/1/all"))).toBe(false);
    expect(count(idOf("kid"))).toBe(3);
    expect(count(idOf("rowan"))).toBe(0);
    const films = t.core.dbs.app
      .prepare(
        "SELECT watched_at AS at, precision AS p FROM watch_events WHERE user_id = ? AND title_key = 'movie:7001' ORDER BY watched_at",
      )
      .all(idOf("kid"));
    expect(films).toEqual([
      { at: (T - 86_400) * 1000, p: "exact" },
      { at: T * 1000, p: "exact" },
    ]);
    const ep = t.core.dbs.app
      .prepare(
        "SELECT episode_id AS e FROM watch_events WHERE user_id = ? AND title_key = 'tv:9001'",
      )
      .get(idOf("kid")) as { e: number };
    expect(ep.e).toBe(900_101);
    const queue = (await t.me.get("/media-servers/unmatched")).body.items;
    expect(queue.map((i: { label: string }) => i.label)).toEqual(["Zzqx Unknown (1990)"]);
    // The person sees who they are linked as, and that write back needs their own sign-in.
    expect((await kid.get("/me/media-servers")).body.servers[0].link).toMatchObject({
      remoteName: "Kid",
      canWriteBack: false,
    });
    await t.core.stop();
  });

  test("the poll asks the history for what that account viewed since, and nobody else's", async () => {
    const { t, state, calls, serverId, idOf, count } = await setup();
    await t.addFriend("kid");
    state.history = [viewing(5001, T, film())];
    await t.me.put(`/media-servers/${serverId}/links/${idOf("kid")}`, {
      remoteUserId: "account:5001",
    });
    await settled(t, 1);
    t.tick(10 * 60_000);
    const later = Math.floor(t.now() / 1000) - 60;
    state.history.push(
      viewing(5001, later, episode({ ratingKey: "13", index: 3 })),
      viewing(2, later, episode({ ratingKey: "12", index: 2 })),
    );
    if (!t.core.media) throw new Error("no media");
    await t.core.media.poll();
    expect(calls.some((c) => /accountID=5001.*viewedAt%3E=\d+/.test(c))).toBe(true);
    expect(count(idOf("kid"))).toBe(2);
    const at = t.core.dbs.app
      .prepare("SELECT watched_at AS at, precision AS p FROM watch_events WHERE episode_id = ?")
      .get(900_103) as { at: number; p: string };
    expect(at).toEqual({ at: later * 1000, p: "exact" });
    // Again: the same viewing is not counted twice.
    t.tick(10 * 60_000);
    await t.core.media.poll();
    expect(count(idOf("kid"))).toBe(2);
    await t.core.stop();
  });

  test("a managed user's Now playing is narrowed to their account, without On Deck", async () => {
    const { t, state, calls, serverId, idOf } = await setup();
    const kid = await t.addFriend("kid");
    await t.me.put(`/media-servers/${serverId}/links/${idOf("kid")}`, {
      remoteUserId: "account:5001",
    });
    await settled(t, 1);
    state.sessions = [
      episode({ viewOffset: 600_000, duration: 1_800_000, User: { id: "5001" } }),
      film({ viewOffset: 1, duration: 10, User: { id: "1" } }),
    ];
    const items = (await kid.get("/me/now-watching")).body.items;
    expect(items.map((i: Record<string, unknown>) => [i.titleKey, i.playing])).toEqual([
      ["tv:9001", true],
    ]);
    expect(calls.some((c) => c.includes("/library/onDeck"))).toBe(false);
    await t.core.stop();
  });

  test("write back is not offered for an account linked without its own Plex sign-in", async () => {
    const { t, state, serverId, idOf } = await setup();
    const kid = await t.addFriend("kid");
    await t.me.put(`/media-servers/${serverId}/links/${idOf("kid")}`, {
      remoteUserId: "account:5001",
    });
    await settled(t, 1);
    const r = await kid.put(`/me/media-servers/${serverId}/write-back`, { on: true });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("own_sign_in_needed");
    // Even an import sent to every server leaves this one alone.
    await kid.post("/events", {
      events: [
        {
          id: uuidv7(),
          titleKey: "tv:9001",
          episodeId: 900_103,
          watchedAt: null,
          precision: "unknown",
        },
      ],
    });
    await t.core.media?.writeBack(idOf("kid"), "tv:9001", 900_103, { all: true });
    expect(state.scrobbled).toBeUndefined();
    await t.core.stop();
  });

  test("an account linked by the admin and a Plex sign-in are the same person", async () => {
    const { t, state, serverId, idOf } = await setup();
    const sam = await t.addFriend("sam");
    await t.addFriend("kid");
    // Ann (plex.tv 2) linked by the admin to kid; Sam then signs in as Ann.
    await t.me.put(`/media-servers/${serverId}/links/${idOf("kid")}`, {
      remoteUserId: "account:2",
    });
    await settled(t, 1);
    await sam.post(`/me/media-servers/${serverId}/plex-pin`, {});
    state.approved = true;
    expect((await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {})).status).toBe(409);
    await t.core.stop();
  });

  test("the owner's history: from the sections' view counts, matched by Plex's GUIDs", async () => {
    const { t, serverId, idOf, count } = await setup();
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    await settled(t, 1);
    expect(count(idOf("rowan"))).toBe(3);
    const ep = t.core.dbs.app
      .prepare("SELECT episode_id AS e FROM watch_events WHERE title_key = 'tv:9001'")
      .get() as { e: number };
    expect(ep.e).toBe(900_101);
    await t.core.stop();
  });

  test("Continue watching from On Deck (started only) and Now playing from the sessions", async () => {
    const { t, state, serverId, idOf } = await setup();
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    await settled(t, 1);
    state.deck = {
      owner: [
        film({ viewOffset: 1_800_000, duration: 7_200_000 }),
        // On Deck's next episode, not started: Up Next already offers it.
        episode({ ratingKey: "13", index: 2 }),
      ],
    };
    state.sessions = [
      episode({ viewOffset: 600_000, duration: 1_800_000, User: { id: "1" } }),
      episode({ ratingKey: "12", index: 2, viewOffset: 1, duration: 10, User: { id: "2" } }),
    ];
    const items = (await t.me.get("/me/now-watching")).body.items;
    expect(
      items.map((i: Record<string, unknown>) => [i.titleKey, i.number, i.playing, i.progress]),
    ).toEqual([
      ["tv:9001", 1, true, 1 / 3],
      ["movie:7001", null, false, 0.25],
    ]);
    await t.core.stop();
  });

  test("write back: a mark in the app is scrobbled on Plex with the person's own token", async () => {
    const { t, state, serverId, idOf } = await setup();
    const sam = await t.addFriend("sam");
    await sam.post(`/me/media-servers/${serverId}/plex-pin`, {});
    state.approved = true;
    await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {});
    await settled(t, 1);
    await sam.put(`/me/media-servers/${serverId}/write-back`, { on: true });
    const ev = uuidv7();
    await sam.post("/events", {
      events: [
        { id: ev, titleKey: "tv:9001", episodeId: 900_103, watchedAt: null, precision: "unknown" },
      ],
    });
    const run = async () => {
      t.tick(10_000);
      for (let i = 0; i < 20; i++) {
        const left = t.core.dbs.catalog
          .prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'media.writeback'")
          .get() as { n: number };
        if (left.n === 0) break;
        await t.core.queue.runOne();
      }
    };
    await run();
    // Ann's own server token, never the owner's: it is her account that changes.
    expect(state.scrobbled).toEqual([`${ANN_SERVER} played 15`]);
    // Running again writes nothing: Plex says it is played.
    await t.core.media?.writeBack(idOf("sam"), "tv:9001", 900_103);
    expect(state.scrobbled).toHaveLength(1);
    await sam.del("/events", { ids: [ev] });
    await run();
    expect(state.scrobbled?.at(-1)).toBe(`${ANN_SERVER} unplayed 15`);
    await t.core.stop();
  });

  test("a person links their own Plex account with the PIN sign-in, and gets their own history", async () => {
    const { t, state, serverId, idOf, count } = await setup();
    const sam = await t.addFriend("sam");
    expect((await sam.get("/me/media-servers")).body.servers).toEqual([
      { id: serverId, kind: "plex", name: "Home Plex", link: null },
    ]);
    const pin = (await sam.post(`/me/media-servers/${serverId}/plex-pin`, {})).body;
    expect(pin.pinId).toBe(77);
    expect(pin.authUrl).toContain("https://app.plex.tv/auth#?");
    expect(pin.authUrl).toContain("code=ABCD");
    expect(pin.authUrl).toContain(`clientID=dimfall-${serverId}`);
    expect((await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {})).body).toEqual({
      linked: false,
    });

    state.approved = true;
    expect((await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {})).body).toEqual({
      linked: true,
    });
    await settled(t, 1);
    expect((await sam.get("/me/media-servers")).body.servers[0].link).toMatchObject({
      remoteName: "ann",
    });
    expect(count(idOf("sam"))).toBe(1);
    // Ann's own token, never the owner's, is used for her.
    expect(count(idOf("rowan"))).toBe(0);
    await t.core.stop();
  });

  test("an account the server is not shared with cannot link", async () => {
    const { t, state, serverId } = await setup();
    const sam = await t.addFriend("sam");
    state.approved = true;
    state.access = false;
    await sam.post(`/me/media-servers/${serverId}/plex-pin`, {});
    expect((await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {})).status).toBe(404);
    // Plex never takes a password here: its own sign-in is the only way.
    expect(
      (await sam.post(`/me/media-servers/${serverId}/sign-in`, { username: "ann", password: "x" }))
        .status,
    ).toBe(404);
    await t.core.stop();
  });

  test("the poll asks only for what was viewed since, and records it at that moment", async () => {
    const { t, state, calls, serverId, idOf, count } = await setup();
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    await settled(t, 1);
    t.tick(10 * 60_000);
    const later = Math.floor(t.now() / 1000) - 60;
    state.watched.owner?.push(episode({ ratingKey: "13", index: 3, lastViewedAt: later }));
    if (!t.core.media) throw new Error("no media");
    await t.core.media.poll();
    expect(calls.some((c) => c.includes("lastViewedAt%3E%3E="))).toBe(true);
    expect(count(idOf("rowan"))).toBe(4);
    const at = t.core.dbs.app
      .prepare("SELECT watched_at AS at, precision AS p FROM watch_events WHERE episode_id = ?")
      .get(900_103) as { at: number; p: string };
    expect(at).toEqual({ at: later * 1000, p: "exact" });
    await t.core.stop();
  });

  test("a wrong token is refused when connecting, though the server answers who it is", async () => {
    const { t } = await setup();
    const r = await t.me.post("/media-servers", {
      kind: "plex",
      url: "https://plex.lan:32400",
      apiKey: "wrong-token-000",
    });
    expect(r.status).toBe(422);
    await t.core.stop();
  });

  test("nobody can claim someone else's sign-in", async () => {
    const { t, state, serverId, idOf, count } = await setup();
    const sam = await t.addFriend("sam");
    const bob = await t.addFriend("bob");
    await sam.post(`/me/media-servers/${serverId}/plex-pin`, {});
    state.approved = true;
    // Bob never started this sign-in: it is not his to finish.
    expect((await bob.post(`/me/media-servers/${serverId}/plex-pin/77`, {})).status).toBe(404);
    expect((await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {})).body.linked).toBe(
      true,
    );
    await settled(t, 1);
    // Done once: the same PIN does not link again.
    expect((await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {})).status).toBe(404);
    expect(count(idOf("bob"))).toBe(0);
    await t.core.stop();
  });

  test("when sharing stops, the person's link says so and the server stays healthy", async () => {
    const { t, state, serverId } = await setup();
    const sam = await t.addFriend("sam");
    await sam.post(`/me/media-servers/${serverId}/plex-pin`, {});
    state.approved = true;
    await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {});
    await settled(t, 1);
    state.revoked = true;
    t.tick(10 * 60_000);
    if (!t.core.media) throw new Error("no media");
    await t.core.media.poll();
    expect((await sam.get("/me/media-servers")).body.servers[0].link.error).toBe(
      "The token was refused",
    );
    expect((await t.me.get("/media-servers")).body.servers[0].lastError).toBeNull();
    await t.core.stop();
  });

  test("a person can unlink only their own Plex link", async () => {
    const { t, serverId } = await setup();
    const sam = await t.addFriend("sam");
    expect(
      (await sam.del("/me/media-servers/11111111-1111-4111-8111-111111111111/link", undefined))
        .status,
    ).toBe(404);
    expect((await sam.del(`/me/media-servers/${serverId}/link`, undefined)).status).toBe(200);
    await t.core.stop();
  });
});

const TAUTULLI = "http://tautulli.lan:8181";
const DAY = 86_400;

describe("Tautulli", () => {
  /** Every viewing of a person as the app counts them (ADR 0004: folded within six hours). */
  const viewingsOf = (t: Awaited<ReturnType<typeof setup>>["t"], userId: string) =>
    viewings(
      t.core.dbs.app
        .prepare(
          "SELECT id, item_id AS itemId, watched_at AS watchedAt, precision, deleted_at AS deletedAt FROM watch_events WHERE user_id = ?",
        )
        .all(userId) as never,
    );
  const rows = (t: Awaited<ReturnType<typeof setup>>["t"], userId: string) =>
    t.core.dbs.app
      .prepare(
        "SELECT item_id AS item, watched_at AS at, precision AS p FROM watch_events WHERE user_id = ? ORDER BY item_id, watched_at",
      )
      .all(userId);

  test("set up with a test call; the key is never shown or logged, a wrong one is not kept", async () => {
    const { t, serverId, calls } = await setup();
    const wrong = await t.me.put(`/media-servers/${serverId}/tautulli`, {
      url: TAUTULLI,
      apiKey: "wrong".repeat(8),
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.detail ?? wrong.body.title).toBeDefined();
    expect((await t.me.get("/media-servers")).body.servers[0].tautulli).toBeNull();

    const ok = await t.me.put(`/media-servers/${serverId}/tautulli`, {
      url: `${TAUTULLI}/`,
      apiKey: TAUTULLI_KEY,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.servers[0].tautulli).toEqual({ url: TAUTULLI, error: null });
    expect(calls.some((c) => c.includes("cmd=get_server_info"))).toBe(true);
    // In the header, not in the address; nowhere in what the admin sees.
    expect(calls.join(" ")).not.toContain(TAUTULLI_KEY);
    const listed = JSON.stringify((await t.me.get("/media-servers")).body);
    expect(listed).not.toContain(TAUTULLI_KEY);
    const stored = t.core.dbs.app
      .prepare("SELECT tautulli_sealed AS s FROM media_servers")
      .get() as { s: string };
    expect(stored.s).not.toContain(TAUTULLI_KEY);

    expect((await t.me.post(`/media-servers/${serverId}/tautulli/test`, {})).status).toBe(200);
    const removed = await t.me.del(`/media-servers/${serverId}/tautulli`, undefined);
    expect(removed.body.servers[0].tautulli).toBeNull();
    await t.core.stop();
  });

  test("a Tautulli that watches another Plex server is refused", async () => {
    const { t, serverId, tautulli } = await setup();
    tautulli.machineId = "someone-else";
    const r = await t.me.put(`/media-servers/${serverId}/tautulli`, {
      url: TAUTULLI,
      apiKey: TAUTULLI_KEY,
    });
    expect(r.status).toBe(422);
    expect(r.body.detail).toContain("another Plex server");
    await t.core.stop();
  });

  test("before v2.18 Tautulli reads the key only from the address: asked again with it", async () => {
    const { t, serverId, tautulli, calls } = await setup();
    tautulli.old = true;
    const r = await t.me.put(`/media-servers/${serverId}/tautulli`, {
      url: TAUTULLI,
      apiKey: TAUTULLI_KEY,
    });
    expect(r.status).toBe(200);
    expect(calls.filter((c) => c.includes("cmd=get_server_info"))).toHaveLength(2);
    await t.core.stop();
  });

  test("only the admin sets it up, tests it or imports again", async () => {
    const { t, serverId } = await setup();
    const sam = await t.addFriend("sam");
    const body = { url: TAUTULLI, apiKey: TAUTULLI_KEY };
    expect((await sam.put(`/media-servers/${serverId}/tautulli`, body)).status).toBe(403);
    expect((await sam.post(`/media-servers/${serverId}/tautulli/test`, {})).status).toBe(403);
    expect((await sam.post(`/media-servers/${serverId}/tautulli/import`, {})).status).toBe(403);
    expect((await sam.del(`/media-servers/${serverId}/tautulli`, undefined)).status).toBe(403);
    await t.core.stop();
  });

  test("a new link's history comes from Tautulli: watched plays only, dated when they ended", async () => {
    const { t, serverId, idOf, calls, tautulli } = await setup();
    // Plex: the film twice (once dated), the episode once. Tautulli has the film's two plays; the
    // episode was watched before Tautulli was installed, so only Plex knows it.
    tautulli.history = [
      historyRow({ user_id: 1, stopped: T - 30 * DAY }),
      historyRow({ user_id: 1, stopped: T + 600 }),
      // Half watched: not a viewing.
      historyRow({ user_id: 1, stopped: T - 10 * DAY, watched_status: 0.5, percent_complete: 52 }),
      // Gone from the library: only its name is left, so it waits in the queue.
      historyRow({
        user_id: 1,
        stopped: T - 5 * DAY,
        rating_key: 99,
        title: "Zzqx Unknown",
        year: 1990,
      }),
      // Someone else's.
      historyRow({ user_id: 2, stopped: T - 2 * DAY }),
    ];
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    await settled(t, 1);
    // Paged (two rows a page here), narrowed to the account, grouped, without what plays now.
    const asked = calls.filter((c) => c.includes("cmd=get_history"));
    expect(asked.length).toBeGreaterThan(1);
    expect(asked[0]).toContain("user_id=1");
    expect(asked[0]).toContain("grouping=1");
    expect(asked[0]).toContain("order_column=date");
    expect(asked[1]).toContain("start=2");
    // Every viewing has a date: the undated play of Plex's count took Tautulli's older one.
    expect(rows(t, idOf("rowan")).filter((r) => (r as { p: string }).p === "unknown")).toEqual([]);
    const seen = viewingsOf(t, idOf("rowan"));
    expect(seen.get("movie:7001")?.map((v) => [v.watchedAt, v.precision])).toEqual([
      [(T - 30 * DAY) * 1000, "exact"],
      [(T + 600) * 1000, "exact"],
    ]);
    // What was watched before Tautulli stays, from Plex's count.
    expect(seen.get("episode:900101")?.map((v) => v.watchedAt)).toEqual([(T + 3600) * 1000]);
    const queue = (await t.me.get("/media-servers/unmatched")).body.items;
    expect(queue.map((i: { label: string }) => i.label)).toEqual(["Zzqx Unknown (1990)"]);
    expect((await t.me.get("/media-servers")).body.servers[0].tautulli.error).toBeNull();
    await t.core.stop();
  });

  test("a managed Home user's history comes from Tautulli too, by their account ID", async () => {
    const { t, serverId, idOf, calls, tautulli, state } = await setup();
    await t.addFriend("kid");
    state.history = [viewing(5001, T, film())];
    tautulli.history = [
      historyRow({ user_id: 5001, stopped: T - 400 * DAY }),
      historyRow({ user_id: 5001, stopped: T + 300 }),
    ];
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    await t.me.put(`/media-servers/${serverId}/links/${idOf("kid")}`, {
      remoteUserId: "account:5001",
    });
    await settled(t, 1);
    expect(calls.some((c) => c.includes("cmd=get_history") && c.includes("user_id=5001"))).toBe(
      true,
    );
    // Plex's own history's viewing and Tautulli's newest are one viewing; the older is Tautulli's.
    expect(
      viewingsOf(t, idOf("kid"))
        .get("movie:7001")
        ?.map((v) => v.watchedAt),
    ).toEqual([(T - 400 * DAY) * 1000, T * 1000]);
    await t.core.stop();
  });

  test("imported from view counts first, then again from Tautulli: dated, nothing doubled, and again changes nothing", async () => {
    const { t, serverId, idOf, tautulli } = await setup();
    const me = idOf("rowan");
    // Plex's view counts: the film twice (one dated on the last day, one undated), the episode once.
    await t.me.put(`/media-servers/${serverId}/links/${me}`, { remoteUserId: "1" });
    await settled(t, 1);
    expect(rows(t, me)).toEqual([
      { item: "episode:900101", at: (T + 3600) * 1000, p: "day" },
      { item: "movie:7001", at: null, p: "unknown" },
      { item: "movie:7001", at: T * 1000, p: "day" },
    ]);

    tautulli.history = [
      historyRow({ user_id: 1, stopped: T - 100 * DAY }),
      historyRow({ user_id: 1, stopped: T + 400 }),
      historyRow({
        user_id: 1,
        stopped: T + 3600 + 200,
        media_type: "episode",
        rating_key: 11,
        title: "Episode 1",
      }),
    ];
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    const started = await t.me.post(`/media-servers/${serverId}/tautulli/import`, {});
    expect(started.status).toBe(200);
    expect(started.body.servers[0].links[0].importedAt).toBeNull();
    await settled(t, 1);

    // The undated slot took the old play's date; the newest play folds into the dated one.
    const after = rows(t, me);
    expect(after.filter((r) => (r as { p: string }).p === "unknown")).toEqual([]);
    const seen = viewingsOf(t, me);
    expect(seen.get("movie:7001")?.map((v) => [v.watchedAt, v.precision])).toEqual([
      [(T - 100 * DAY) * 1000, "exact"],
      [(T + 400) * 1000, "exact"],
    ]);
    expect(seen.get("episode:900101")).toHaveLength(1);

    // Again: the same rows, the same viewings.
    await t.me.post(`/media-servers/${serverId}/tautulli/import`, {});
    await settled(t, 1);
    expect(rows(t, me)).toEqual(after);

    // The poll goes on from Plex, and does not count Tautulli's newest play again.
    t.tick(10 * 60_000);
    await t.core.media?.poll();
    expect(rows(t, me)).toEqual(after);
    await t.core.stop();
  });

  test("Import again with Tautulli adds and dates only, and the report says nothing was removed", async () => {
    const { t, serverId, idOf, tautulli } = await setup();
    const me = idOf("rowan");
    tautulli.history = [historyRow({ user_id: 1, stopped: T - 100 * DAY })];
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    await t.me.put(`/media-servers/${serverId}/links/${me}`, { remoteUserId: "1" });
    await settled(t, 1);
    await t.core.media?.reimportLink(serverId, me).done;
    const report = t.core.media?.mine(me)[0]?.link?.reimport;
    expect(report).toMatchObject({ removed: 0, incomplete: true });
    await t.core.stop();
  });

  test("Tautulli down during an import: Plex's own sources instead, and the fault shows on the server", async () => {
    const { t, serverId, idOf, count, tautulli } = await setup();
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    tautulli.down = true;
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    const s = await settled(t, 1);
    // The view counts, as without Tautulli.
    expect(count(idOf("rowan"))).toBe(3);
    expect(s.tautulli.error).toBe("Tautulli could not be reached");
    expect(s.lastError).toBeNull();
    // The test says so too, and clears it once Tautulli is back.
    expect((await t.me.post(`/media-servers/${serverId}/tautulli/test`, {})).status).toBe(422);
    tautulli.down = false;
    const back = await t.me.post(`/media-servers/${serverId}/tautulli/test`, {});
    expect(back.body.servers[0].tautulli.error).toBeNull();
    await t.core.stop();
  });

  test("a key that stopped working: Plex's sources instead, and the server says why", async () => {
    const { t, serverId, idOf, count, tautulli } = await setup();
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    tautulli.history = [historyRow({ user_id: 1, stopped: T - 100 * DAY })];
    // Tautulli's key was made anew there: ours is refused.
    tautulli.key = "new-".repeat(8);
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    const s = await settled(t, 1);
    expect(count(idOf("rowan"))).toBe(3);
    expect(s.tautulli.error).toBe("Tautulli refused the API key");
    expect(s.lastError).toBeNull();
    await t.core.stop();
  });

  test("an account Tautulli does not know is read from Plex, without a fault", async () => {
    const { t, serverId, idOf, count, tautulli } = await setup();
    tautulli.users = ["2"];
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    const s = await settled(t, 1);
    expect(count(idOf("rowan"))).toBe(3);
    expect(s.tautulli.error).toBeNull();
    await t.core.stop();
  });

  test("an item that waits in the queue keeps its whole play count; Tautulli dates part of it", async () => {
    const { t, serverId, idOf, state, tautulli } = await setup();
    // Played three times in Plex, unknown to TMDB; Tautulli saw one of those plays.
    state.watched.owner?.push(
      film({ ratingKey: "16", title: "Zzqx Unknown", year: 1990, viewCount: 3, Guid: [] }),
    );
    tautulli.history = [
      historyRow({ user_id: 1, stopped: T - 50 * DAY, rating_key: 16, title: "Zzqx Unknown" }),
    ];
    await t.me.put(`/media-servers/${serverId}/tautulli`, { url: TAUTULLI, apiKey: TAUTULLI_KEY });
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId: "1" });
    await settled(t, 1);
    const queued = () => {
      const r = t.core.dbs.app
        .prepare("SELECT raw FROM media_unmatched WHERE item_id = '16'")
        .get() as { raw: string };
      const part = JSON.parse(r.raw).part as {
        events: { watchedAt: string | null; precision: string }[];
      };
      return part.events.map((e) => [e.watchedAt, e.precision]).sort();
    };
    const first = queued();
    expect(first).toEqual(
      [
        [new Date((T - 50 * DAY) * 1000).toISOString(), "exact"],
        [new Date(T * 1000).toISOString(), "day"],
        [null, "unknown"],
      ].sort(),
    );
    // Again: the queue holds the same three.
    await t.me.post(`/media-servers/${serverId}/tautulli/import`, {});
    await settled(t, 1);
    expect(queued()).toEqual(first);
    await t.core.stop();
  });

  test("an address with a query or fragment is refused, so a pasted key is never kept", async () => {
    const { t, serverId } = await setup();
    const r = await t.me.put(`/media-servers/${serverId}/tautulli`, {
      url: `${TAUTULLI}/?apikey=${TAUTULLI_KEY}`,
      apiKey: TAUTULLI_KEY,
    });
    expect(r.status).toBe(422);
    await t.core.stop();
  });

  test("without Tautulli, importing from it again is not offered", async () => {
    const { t, serverId } = await setup();
    expect((await t.me.post(`/media-servers/${serverId}/tautulli/import`, {})).status).toBe(404);
    expect((await t.me.post(`/media-servers/${serverId}/tautulli/test`, {})).status).toBe(404);
    await t.core.stop();
  });
});
