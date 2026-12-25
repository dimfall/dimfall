// Opening a title on one's own server, and hearing what arrived there.
import { lookSlot } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fakeLibrary, type Thing } from "./fixtures/media-library.ts";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot, E } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const at = (day: number) => Date.UTC(2026, 8, day, 20);

const film = (id: string, day: number, more: Partial<Thing> = {}): Thing => ({
  id,
  type: "movie",
  name: "Northbound",
  year: 2019,
  tmdb: 7001,
  added: at(day),
  ...more,
});
const show = (id: string, day: number, more: Partial<Thing> = {}): Thing => ({
  id,
  type: "show",
  name: "The Lantern Keepers",
  year: 2021,
  tmdb: 9001,
  added: at(day),
  ...more,
});
const season = (id: string, showId: string, index: number, day: number): Thing => ({
  id,
  type: "season",
  name: `Season ${index}`,
  showId,
  index,
  added: at(day),
});

type Kind = "jellyfin" | "emby" | "plex";

async function setup(kind: Kind, lists: { rowan: Thing[]; sam?: Thing[] }) {
  const fake = fakeLibrary(kind, { rowan: lists.rowan, sam: lists.sam ?? [] });
  const t = await boot(Date.UTC(2026, 9, 16, 12), { channelSend: fake.send as never });
  const media = () => {
    if (!t.core.media) throw new Error("No media servers here");
    return t.core.media;
  };
  const idOf = (username: string) =>
    (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as {
        id: string;
      }
    ).id;
  const serverId = (await t.me.post("/media-servers", { kind, url: fake.url, apiKey: fake.key }))
    .body.servers[0].id as string;
  /** Runs what linking put in the queue. */
  const jobs = async () => {
    while (await t.core.queue.runOne()) {}
  };
  /** The history comes in on its own after linking; the tests wait, so it is not in their way. */
  const imported = async () => {
    const waiting = t.core.dbs.app.prepare(
      "SELECT count(*) AS n FROM media_links WHERE imported_at IS NULL",
    );
    for (let i = 0; i < 500 && (waiting.get() as { n: number }).n > 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const linkRowan = async (remoteUserId = fake.ids.rowan) => {
    await t.me.put(`/media-servers/${serverId}/links/${idOf("rowan")}`, { remoteUserId });
    await jobs();
    await imported();
  };
  const linkSam = async () => {
    const sam = await t.addFriend("sam");
    if (kind === "plex") {
      await sam.post(`/me/media-servers/${serverId}/plex-pin`, {});
      await sam.post(`/me/media-servers/${serverId}/plex-pin/77`, {});
    } else {
      await t.me.put(`/media-servers/${serverId}/links/${idOf("sam")}`, {
        remoteUserId: fake.ids.sam,
      });
    }
    await jobs();
    await imported();
    return sam;
  };
  const titles = (who = "rowan") =>
    media()
      .library.titles(idOf(who))
      .sort((a, b) => a.titleKey.localeCompare(b.titleKey));
  const keys = (who = "rowan") => titles(who).map((x) => x.titleKey);
  const status = () => media().library.status(idOf("rowan"))[0];
  /** To just after this server's daily moment, and the full look that is then due. */
  const nextMorning = async () => {
    // Past the half hour since the last look, too.
    t.tick(lookSlot(serverId, t.now() + 31 * MIN) + DAY + MIN - t.now());
    await media().look();
  };
  const later = async (ms = 31 * MIN) => {
    t.tick(ms);
    await media().look();
  };
  return {
    t,
    fake,
    media,
    idOf,
    serverId,
    linkRowan,
    linkSam,
    titles,
    keys,
    status,
    nextMorning,
    later,
    jobs,
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;
const news = async (x: Ctx) => {
  await x.t.core.media?.library.fill();
  await x.t.core.serverNews?.run();
};
const heard = async (x: Ctx) =>
  (await x.t.me.get("/notifications")).body.items.filter((n: { kind: string }) =>
    ["on_server", "on_server_many", "server_week"].includes(n.kind),
  );
const want = (x: Ctx, key: string) => x.t.me.patch(`/library/titles/${key}`, { status: "want" });

describe("where a title opens", () => {
  test("a film opens on the server's own page, a title that is not there nowhere", async () => {
    const x = await setup("jellyfin", { rowan: [film("f1", 1)] });
    expect((await x.t.me.get("/titles/movie:7001/places")).body).toEqual({
      linked: false,
      places: [],
    });
    await x.linkRowan();
    const base = new URL(x.fake.url).origin;
    const r = (await x.t.me.get("/titles/movie:7001/places")).body;
    expect(r.linked).toBe(true);
    expect(r.places).toHaveLength(1);
    expect(r.places[0].kind).toBe("jellyfin");
    await x.t.me.put(`/media-servers/${x.serverId}/open-url`, { url: "https://tv.example.com/" });
    const set = (await x.t.me.get("/titles/movie:7001/places")).body.places[0].url as string;
    expect(set).toContain("https://tv.example.com/web/#/details?id=f1");
    expect(set).not.toContain(base);
    expect(set).not.toContain(x.fake.key);
    expect((await x.t.me.get("/titles/movie:7002/places")).body.places).toEqual([]);
  });

  test("an episode opens itself, or its series when the server does not find it", async () => {
    const x = await setup("jellyfin", { rowan: [show("s1", 1), season("s1a", "s1", 1, 1)] });
    x.fake.state.episodes.push({ id: "ep2", showId: "s1", season: 1, number: 2 });
    await x.linkRowan();
    await x.t.me.get("/titles/tv:9001");
    await x.t.me.put(`/media-servers/${x.serverId}/open-url`, { url: "https://tv.example.com" });
    const place = async (id: number) =>
      (await x.t.me.get(`/titles/tv:9001/places?episode=${id}`)).body.places[0];
    expect((await place(E(1, 2))).url).toContain("id=ep2");
    expect((await place(E(1, 1))).url).toContain("id=s1");
    expect(await place(E(2, 1))).toMatchObject({ hasSeason: false });
  });

  test("only what someone may see there themselves", async () => {
    const x = await setup("jellyfin", { rowan: [film("f1", 1)], sam: [] });
    await x.linkRowan();
    const sam = await x.linkSam();
    expect((await sam.get("/titles/movie:7001/places")).body.places).toEqual([]);
    expect(
      (await sam.put(`/media-servers/${x.serverId}/open-url`, { url: "https://a.example" })).status,
    ).toBe(403);
  });

  test("the address is a plain web address, or none", async () => {
    const x = await setup("jellyfin", { rowan: [] });
    const put = (url: string | null) =>
      x.t.me.put(`/media-servers/${x.serverId}/open-url`, { url });
    expect((await put("javascript:alert(1)")).status).toBe(422);
    expect((await put("https://me:pw@tv.example.com")).status).toBe(422);
    expect((await put("https://tv.example.com/web/")).body.servers[0].openUrl).toBe(
      "https://tv.example.com",
    );
    expect((await put(null)).body.servers[0].openUrl).toBeNull();
  });

  test("Plex opens through app.plex.tv and has no address to set", async () => {
    const x = await setup("plex", { rowan: [film("11", 1)] });
    await x.linkRowan();
    expect((await x.t.me.get("/titles/movie:7001/places")).body.places[0].url).toMatch(
      /^https:\/\/app\.plex\.tv\/desktop\/#!\/server\/m1\/details/,
    );
    expect(
      (await x.t.me.put(`/media-servers/${x.serverId}/open-url`, { url: "https://a.example" }))
        .status,
    ).toBe(404);
  });
});

describe("from my watchlist, on my server", () => {
  const lists = () => ({ rowan: [] as Thing[] });

  test("what was there at the first look is silent, what arrives is told once", async () => {
    const l = { rowan: [show("s1", 1)] };
    const x = await setup("jellyfin", l);
    await want(x, "tv:9001");
    await want(x, "movie:7001");
    await x.linkRowan();
    await news(x);
    expect(await heard(x)).toEqual([]);
    l.rowan.push(film("f1", 16, { added: x.t.now() }));
    await x.later();
    await news(x);
    await news(x);
    const list = await heard(x);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: "on_server",
      titleKey: "movie:7001",
      fromWatchlist: true,
    });
  });

  test("a file replaced by a better one is not new", async () => {
    const l = { rowan: [film("f1", 1), show("s1", 1)] };
    const x = await setup("jellyfin", l);
    await want(x, "movie:7001");
    await x.linkRowan();
    await news(x);
    l.rowan.splice(0, 1, film("f1-4k", 16, { added: x.t.now() }));
    await x.nextMorning();
    await news(x);
    expect(await heard(x)).toEqual([]);
  });

  test("gone for a while and back again is not new either", async () => {
    const l = { rowan: [show("s1", 1)] as Thing[] };
    const x = await setup("jellyfin", l);
    await want(x, "movie:7001");
    await x.linkRowan();
    await news(x);
    l.rowan.push(film("f1", 16, { added: x.t.now() }));
    await x.later();
    await news(x);
    l.rowan.pop();
    await x.nextMorning();
    await news(x);
    l.rowan.push(film("f2", 17, { added: x.t.now() }));
    await x.later();
    await news(x);
    expect(await heard(x)).toHaveLength(1);
  });

  test("several at once are one notice", async () => {
    const l = { rowan: [film("f0", 1, { tmdb: 7002, name: "Other" })] as Thing[] };
    const x = await setup("jellyfin", l);
    await want(x, "movie:7001");
    await want(x, "tv:9001");
    await x.linkRowan();
    await news(x);
    l.rowan.push(film("f1", 16, { added: x.t.now() }), show("s1", 16, { added: x.t.now() }));
    await x.later();
    await news(x);
    const list = await heard(x);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "on_server_many", server: { films: 1, series: 1 } });
    expect(list[0].server.titles).toHaveLength(2);
    // Asked for in Seerr as well: that is the same news.
    await x.t.core.notifications.announceOnServer(x.idOf("rowan"), "movie:7001");
    expect(await heard(x)).toHaveLength(1);
  });

  test("a season asked for later is news again, though the series was told about before", async () => {
    const l = { rowan: [film("f1", 1)] as Thing[] };
    const x = await setup("jellyfin", l);
    await want(x, "tv:9001");
    await x.linkRowan();
    await news(x);
    l.rowan.push(show("s1", 16, { added: x.t.now() }));
    await x.later();
    await news(x);
    expect(await heard(x)).toHaveLength(1);
    const rowan = x.idOf("rowan");
    const announce = x.t.core.notifications.announceOnServer;
    // Asked for before the notice: the same news.
    await announce(rowan, "tv:9001", x.t.now() - 60_000);
    expect(await heard(x)).toHaveLength(1);
    const later = x.t.now() + 60_000;
    x.t.tick(3_600_000);
    await announce(rowan, "tv:9001", later);
    await announce(rowan, "tv:9001", later);
    expect(await heard(x)).toHaveLength(2);
  });

  test("an episode the catalog does not know is not said to be there", async () => {
    const x = await setup("jellyfin", { rowan: [show("s1", 1), season("s1a", "s1", 1, 1)] });
    await x.linkRowan();
    const r = (await x.t.me.get("/titles/tv:9001/places?episode=424242")).body;
    expect(r.places[0]).toMatchObject({ hasSeason: false });
  });

  test("switched off, or not on my watchlist: nothing", async () => {
    const l = { rowan: [show("s1", 1)] as Thing[] };
    const x = await setup("jellyfin", l);
    await x.linkRowan();
    await news(x);
    expect((await x.t.me.get("/notifications/server")).body).toEqual({
      watchlist: true,
      weekly: false,
    });
    l.rowan.push(film("f1", 16, { added: x.t.now() }));
    await x.later();
    await news(x);
    expect(await heard(x)).toEqual([]);
    await want(x, "movie:7003");
    await x.t.me.put("/notifications/server", { watchlist: false, weekly: false });
    l.rowan.push(film("f2", 17, { tmdb: 7002, name: "Other", added: x.t.now() }));
    await x.later();
    await news(x);
    expect(await heard(x)).toEqual([]);
  });

  test("the weekly overview: Friday evening where the person is, once, and only with news", async () => {
    const l = lists();
    l.rowan.push(show("s1", 1));
    const x = await setup("jellyfin", l);
    await x.linkRowan();
    await news(x);
    await x.t.me.put("/notifications/server", { watchlist: true, weekly: true });
    // Friday 16 October 2026, 18:00 UTC: nothing arrived yet.
    x.t.tick(Date.UTC(2026, 9, 16, 18) - x.t.now());
    await news(x);
    expect(await heard(x)).toEqual([]);
    l.rowan.push(film("f1", 20, { added: x.t.now() }));
    await x.later();
    x.t.tick(Date.UTC(2026, 9, 22, 20) - x.t.now());
    await news(x);
    expect(await heard(x)).toEqual([]);
    x.t.tick(Date.UTC(2026, 9, 23, 17, 5) - x.t.now());
    await news(x);
    await news(x);
    const list = await heard(x);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "server_week", server: { films: 1, series: 0 } });
    // The app was away on the next Friday evening: Saturday makes up for it, with only what is new.
    l.rowan.push(film("f2", 24, { tmdb: 7002, name: "Other", added: x.t.now() }));
    await x.later();
    await x.t.core.media?.library.fill();
    await x.t.core.serverNews?.run();
    x.t.tick(Date.UTC(2026, 9, 31, 9) - x.t.now());
    await news(x);
    await news(x);
    const both = await heard(x);
    expect(both).toHaveLength(2);
    expect(both[0]).toMatchObject({ kind: "server_week", server: { films: 1, series: 0 } });
  });
});
