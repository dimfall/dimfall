import { lookSlot, uuidv7 } from "@dimfall/core";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fakeLibrary, type Thing } from "./fixtures/media-library.ts";
import {
  resetFakeTmdb,
  setSeasonTwoEpisodes,
  calls as tmdbCalls,
  tmdbHandlers,
} from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot } from "./tracking-app.ts";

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

describe.each<Kind>(["jellyfin", "emby", "plex"])("what is on a %s server", (kind) => {
  const library = () => [
    film("1", 2),
    show("2", 3),
    season("3", "2", 1, 3),
    season("4", "2", 2, 5),
    film("5", 4, { name: "Nothing Real", year: 1901, tmdb: undefined }),
  ];

  test("linking brings in films and series with their seasons and the date added", async () => {
    const s = await setup(kind, { rowan: library() });
    await s.linkRowan();
    expect(s.titles()).toEqual([
      { titleKey: "movie:7001", addedAt: at(2), seasons: [], servers: [expect.anything()] },
      { titleKey: "tv:9001", addedAt: at(3), seasons: [1, 2], servers: [expect.anything()] },
    ]);
    expect(s.status()).toMatchObject({ supported: true, completeAt: s.t.now(), error: null });
    // Kept without a title, and not put in the queue of viewings.
    expect(
      s.t.core.dbs.app.prepare("SELECT name FROM media_index_items WHERE title_key IS NULL").all(),
    ).toEqual([{ name: "Nothing Real" }]);
    expect((await s.t.me.get("/media-servers/unmatched")).body.items).toEqual([]);
    // Without Seerr or the *arrs, the posters still say so.
    expect((await s.t.me.get("/server/labels?keys=movie:7001,tv:9001,movie:9")).body).toEqual({
      connected: true,
      labels: { "movie:7001": "available", "tv:9001": "available" },
    });
    await s.t.core.stop();
  });

  test("a new item and a new season arrive within half an hour, newest first only", async () => {
    const s = await setup(kind, { rowan: [show("2", 3), season("3", "2", 1, 3)] });
    await s.linkRowan();
    await s.nextMorning();
    const added = Math.round((s.t.now() - at(1)) / DAY);
    s.fake.lists.rowan.push(film("9", added), season("10", "2", 2, added));
    s.fake.calls.length = 0;
    await s.later(10 * MIN);
    expect(s.fake.calls).toEqual([]);
    await s.later(25 * MIN);
    expect(s.keys()).toEqual(["movie:7001", "tv:9001"]);
    expect(s.titles()[1]?.seasons).toEqual([1, 2]);
    expect(s.status()?.error).toBeNull();
    await s.t.core.stop();
  });

  test("what is gone leaves after a complete look only", async () => {
    const s = await setup(kind, { rowan: library() });
    await s.linkRowan();
    await s.nextMorning();
    s.fake.lists.rowan.splice(0, 1);
    await s.later();
    expect(s.keys()).toEqual(["movie:7001", "tv:9001"]);

    s.fake.state.broken = true;
    await s.nextMorning();
    expect(s.keys()).toEqual(["movie:7001", "tv:9001"]);
    expect(s.status()?.error).toBeTruthy();
    s.fake.state.broken = false;

    s.fake.state.cut = true;
    await s.nextMorning();
    expect(s.keys()).toEqual(["movie:7001", "tv:9001"]);
    expect(s.status()?.error).toBeTruthy();
    s.fake.state.cut = false;

    const all = s.fake.lists.rowan.splice(0);
    // Once is not enough to believe an empty library.
    await s.nextMorning();
    expect(s.keys()).toEqual(["movie:7001", "tv:9001"]);
    expect(s.status()?.error).toBeTruthy();

    s.fake.lists.rowan.push(...all);
    await s.nextMorning();
    expect(s.keys()).toEqual(["tv:9001"]);
    expect(s.status()?.error).toBeNull();
    expect(s.status()?.completeAt).toBe(s.t.now());
    await s.t.core.stop();
  });

  test("someone whose libraries are all taken away sees nothing", async () => {
    const s = await setup(kind, { rowan: library() });
    await s.linkRowan();
    s.fake.lists.rowan.length = 0;
    s.fake.state.noLibraries = true;
    await s.nextMorning();
    expect(s.keys()).toEqual([]);
    await s.t.core.stop();
  });

  test("two people with different libraries never see each other's", async () => {
    const s = await setup(kind, {
      rowan: [film("1", 2)],
      sam: [show("2", 3), season("3", "2", 1, 3)],
    });
    await s.linkRowan();
    const sam = await s.linkSam();
    expect(s.keys("rowan")).toEqual(["movie:7001"]);
    expect(s.keys("sam")).toEqual(["tv:9001"]);
    const q = "/server/labels?keys=movie:7001,tv:9001";
    expect((await s.t.me.get(q)).body.labels).toEqual({ "movie:7001": "available" });
    expect((await sam.get(q)).body.labels).toEqual({ "tv:9001": "available" });

    // Unlinking takes the access with it, and what nobody else sees.
    await s.t.me.del(`/media-servers/${s.serverId}/links/${s.idOf("sam")}`, undefined);
    expect(s.keys("sam")).toEqual([]);
    expect(s.keys("rowan")).toEqual(["movie:7001"]);
    const items = () =>
      (
        s.t.core.dbs.app.prepare("SELECT count(*) AS n FROM media_index_items").get() as {
          n: number;
        }
      ).n;
    expect(items()).toBe(1);

    await s.t.me.del(`/media-servers/${s.serverId}`, undefined);
    expect(s.keys("rowan")).toEqual([]);
    expect(items()).toBe(0);
    await s.t.core.stop();
  });

  test("two versions of a film are one title with the earliest date", async () => {
    const s = await setup(kind, { rowan: [film("1", 6), film("2", 4)] });
    await s.linkRowan();
    expect(s.titles()).toEqual([
      { titleKey: "movie:7001", addedAt: at(4), seasons: [], servers: [expect.anything()] },
    ]);
    await s.t.core.stop();
  });

  test("an unreachable server changes nothing and says why", async () => {
    const s = await setup(kind, { rowan: [film("1", 2)] });
    await s.linkRowan();
    s.fake.state.down = true;
    await s.nextMorning();
    expect(s.keys()).toEqual(["movie:7001"]);
    expect(s.status()?.error).toMatch(/could not be reached/);
    await s.t.core.stop();
  });
});

test("a name is matched later in small steps, and catalog facts are asked for once", async () => {
  const s = await setup("jellyfin", { rowan: [film("1", 2, { tmdb: undefined })] });
  await s.linkRowan();
  expect(s.keys()).toEqual([]);
  await s.media().library.fill();
  expect(s.keys()).toEqual(["movie:7001"]);
  expect(s.t.core.catalog.stored("movie:7001")?.runtime).toBe(112);
  const asked = tmdbCalls.length;
  s.t.tick(2 * DAY);
  await s.media().library.fill();
  expect(tmdbCalls.length).toBe(asked);
  await s.t.core.stop();
});

test("a title chosen by hand corrects the index at once", async () => {
  const s = await setup("jellyfin", {
    rowan: [film("x1", 2, { name: "Nothing Real", year: 1901, tmdb: undefined, played: true })],
  });
  await s.linkRowan();
  for (let i = 0; i < 100; i++) {
    if ((await s.t.me.get("/media-servers/unmatched")).body.items.length) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  expect(s.keys()).toEqual([]);
  const queued = `/media-servers/${s.serverId}/unmatched/${s.idOf("rowan")}/x1/match`;
  expect((await s.t.me.post(queued, { titleKey: "movie:7001" })).status).toBe(200);
  expect(s.keys()).toEqual(["movie:7001"]);
  // And the next full look keeps the choice.
  await s.nextMorning();
  expect(s.keys()).toEqual(["movie:7001"]);
  await s.t.core.stop();
});

test("a managed Plex Home user has no index: the server cannot say what they may see", async () => {
  const s = await setup("plex", { rowan: [film("1", 2)] });
  s.fake.calls.length = 0;
  await s.linkRowan("account:5001");
  await s.nextMorning();
  expect(s.keys()).toEqual([]);
  expect(s.status()).toMatchObject({ supported: false, completeAt: null, error: null });
  expect(s.fake.calls.filter((c) => c.includes("/library/sections"))).toEqual([]);
  expect((await s.t.me.get("/server/labels?keys=movie:7001")).body).toEqual({
    connected: false,
    labels: {},
  });
  await s.t.core.stop();
});

test("a Plex account whose sharing stopped loses its access", async () => {
  const s = await setup("plex", { rowan: [], sam: [film("1", 2)] });
  await s.linkSam();
  expect(s.keys("sam")).toEqual(["movie:7001"]);
  s.fake.state.revoked = true;
  await s.later();
  expect(s.keys("sam")).toEqual([]);
  expect(s.media().library.status(s.idOf("sam"))[0]?.completeAt).toBeNull();
  await s.t.core.stop();
});

test("what Seerr says beyond being there stays on the poster", async () => {
  const s = await setup("jellyfin", { rowan: [film("1", 2), show("2", 3)] });
  await s.linkRowan();
  s.fake.state.seerr = [{ tmdbId: 9001, mediaType: "tv", status: 4 }];
  await s.t.me.put("/integrations/seerr", { url: "https://seerr.lan", apiKey: "good-key-123" });
  expect((await s.t.me.get("/server/labels?keys=movie:7001,tv:9001")).body.labels).toEqual({
    "movie:7001": "available",
    "tv:9001": "partial",
  });
  await s.t.core.stop();
});

const count = (s: Awaited<ReturnType<typeof setup>>, sql: string) =>
  (s.t.core.dbs.app.prepare(sql).get() as { n: number }).n;

describe.each<Kind>(["jellyfin", "emby"])("someone deleted on %s", (kind) => {
  test("loses the index, once the server itself says they are gone", async () => {
    const s = await setup(kind, { rowan: [film("1", 2)] });
    await s.linkRowan();
    s.fake.state.wrongPath = true;
    await s.nextMorning();
    await s.later();
    expect(s.keys()).toEqual(["movie:7001"]);
    s.fake.state.wrongPath = false;
    await s.nextMorning();
    s.fake.state.gone = "u1";
    // The short look: its 404 alone would prove nothing.
    await s.later();
    expect(s.keys()).toEqual([]);
    expect(s.status()).toMatchObject({
      completeAt: null,
      error: expect.stringMatching(/no longer/),
    });
    await s.nextMorning();
    expect(s.keys()).toEqual([]);
    await s.t.core.stop();
  });
});

test("an empty library is believed after three looks over a day, one a day", async () => {
  const s = await setup("jellyfin", { rowan: [film("1", 2)] });
  await s.linkRowan();
  s.fake.lists.rowan.length = 0;
  await s.nextMorning();
  s.fake.calls.length = 0;
  await s.later();
  await s.later();
  // Only the short looks in between, and the error stays.
  expect(s.fake.calls.filter((c) => c.includes("limit=500"))).toEqual([]);
  expect(s.status()?.error).toMatch(/empty/);
  await s.nextMorning();
  expect(s.keys()).toEqual(["movie:7001"]);
  await s.nextMorning();
  expect(s.keys()).toEqual([]);
  expect(s.status()?.error).toBeNull();
  await s.t.core.stop();
});

test("a TMDB outage is not a try; a title it does not know is", async () => {
  let asked = 0;
  server.use(
    http.get("https://api.themoviedb.org/3/search/:kind", () => {
      asked++;
      return new HttpResponse(null, { status: 503 });
    }),
    http.get(
      "https://api.themoviedb.org/3/movie/:id",
      () => new HttpResponse(null, { status: 503 }),
    ),
  );
  const s = await setup("jellyfin", {
    rowan: [
      film("1", 2, { tmdb: undefined }),
      film("2", 2, { tmdb: undefined, name: "Southbound" }),
      film("3", 2, { tmdb: 424242 }),
    ],
  });
  await s.linkRowan();
  await s.media().library.fill();
  // The batch stops at the first failure.
  expect(asked).toBe(1);
  const tried = () =>
    count(
      s,
      "SELECT count(*) AS n FROM media_index_items WHERE matched_at IS NOT NULL OR facts_at IS NOT NULL",
    );
  expect(tried()).toBe(0);
  server.resetHandlers();
  server.use(
    http.get(
      "https://api.themoviedb.org/3/movie/:id",
      () => new HttpResponse(null, { status: 404 }),
    ),
  );
  s.t.tick(11 * MIN);
  await s.media().library.fill();
  expect(count(s, "SELECT count(*) AS n FROM media_index_items WHERE matched_at IS NOT NULL")).toBe(
    2,
  );
  expect(
    count(s, "SELECT count(*) AS n FROM media_index_items WHERE facts_at IS NOT NULL"),
  ).toBeGreaterThan(0);
  await s.t.core.stop();
});

test("a title only the library has is refreshed monthly and not hurried by changes", async () => {
  const s = await setup("jellyfin", { rowan: [show("2", 3)] });
  await s.linkRowan();
  await s.media().library.fill();
  const refreshIn = () => (s.t.core.catalog.stored("tv:9001")?.refreshAt ?? 0) - s.t.now();
  expect(refreshIn()).toBe(30 * DAY);
  s.t.core.catalog.markChanged("tv", [9001]);
  expect(refreshIn()).toBe(30 * DAY);
  // Tracked, it is like any other.
  await s.t.me.post("/events", {
    events: [
      {
        id: uuidv7(),
        titleKey: "tv:9001",
        episodeId: 900_101,
        watchedAt: null,
        precision: "unknown",
      },
    ],
  });
  s.t.core.catalog.markChanged("tv", [9001]);
  expect(refreshIn()).toBeLessThanOrEqual(0);
  await s.t.core.stop();
});

describe.each<Kind>(["jellyfin", "plex"])("a list from %s with an item twice", (kind) => {
  test("is not the whole list: nothing is removed", async () => {
    const s = await setup(kind, { rowan: [film("1", 2), film("2", 3, { tmdb: 7002 })] });
    await s.linkRowan();
    s.fake.state.repeat = true;
    await s.nextMorning();
    expect(s.keys()).toEqual(["movie:7001", "movie:7002"]);
    expect(s.status()?.error).toMatch(/early/);
    await s.t.core.stop();
  });
});

describe("a series that was on the server before anyone tracked it", () => {
  const ready = async () => {
    const s = await setup("jellyfin", { rowan: [show("2", 3)] });
    await s.linkRowan();
    await s.media().library.fill();
    s.t.tick(5 * DAY);
    setSeasonTwoEpisodes(4);
    return s;
  };
  const known = (s: Awaited<ReturnType<typeof ready>>) =>
    (
      s.t.core.dbs.catalog
        .prepare("SELECT count(*) AS n FROM episodes WHERE title_key = 'tv:9001' AND season = 2")
        .get() as { n: number }
    ).n;

  test("keeps the slow pace until then, and is refreshed within the hour after", async () => {
    const s = await ready();
    await s.t.core.catalog.refreshDue();
    expect(known(s)).toBe(2);
    await s.t.me.patch("/library/titles/tv:9001", { status: "want" });
    await s.t.core.catalog.refreshDue();
    expect(known(s)).toBe(4);
    await s.t.core.stop();
  });

  test("is fetched again once a day at most when an episode is not known", async () => {
    const s = await ready();
    expect(await s.t.core.catalog.renew("tv:9001")).toBe(true);
    expect(known(s)).toBe(4);
    expect(await s.t.core.catalog.renew("tv:9001")).toBe(false);
    await s.t.core.stop();
  });
});

test("what no one can see any more goes with the next look", async () => {
  const s = await setup("jellyfin", { rowan: [film("1", 2)] });
  await s.linkRowan();
  // As when an account is erased: the link goes by cascade.
  s.t.core.dbs.app.exec("DELETE FROM media_links");
  expect(count(s, "SELECT count(*) AS n FROM media_index_items")).toBe(1);
  await s.media().look();
  expect(count(s, "SELECT count(*) AS n FROM media_index_items")).toBe(0);
  await s.t.core.stop();
});

test("a server that ignores the page size is not taken at its word", async () => {
  const s = await setup("jellyfin", { rowan: [film("1", 2)] });
  await s.linkRowan();
  s.fake.lists.rowan.push(
    ...Array.from({ length: 3000 }, (_, i) => film(`n${i}`, 3, { tmdb: 10_000 + i })),
  );
  s.fake.state.ignoreLimit = true;
  await s.nextMorning();
  expect(count(s, "SELECT count(*) AS n FROM media_index_items")).toBeLessThanOrEqual(2001);
  expect(s.keys()).toContain("movie:7001");
  expect(s.status()?.error).toMatch(/early/);
  await s.t.core.stop();
});

test("5,000 items take ten requests and not long", { timeout: 60_000 }, async () => {
  const many = Array.from({ length: 5000 }, (_, i) =>
    film(String(i + 1), 2, { name: `Film ${i}`, tmdb: 10_000 + i }),
  );
  const s = await setup("jellyfin", { rowan: many });
  const before = Date.now();
  await s.linkRowan();
  expect(Date.now() - before).toBeLessThan(30_000);
  expect(s.keys()).toHaveLength(5000);
  expect(s.fake.calls.filter((c) => c.includes("includeItemTypes=Movie%2CSeries"))).toHaveLength(
    10,
  );
  await s.t.core.stop();
});
