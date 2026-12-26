import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fakeLibrary, type Thing } from "./fixtures/media-library.ts";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

interface Spec {
  id: number;
  kind?: "movie" | "tv";
  name: string;
  genres?: number[];
  minutes?: number | null;
  score?: number;
  votes?: number;
  day?: number;
}

const NORTH: Spec = {
  id: 100,
  name: "Northbound",
  genres: [35],
  minutes: 90,
  score: 7,
  votes: 900,
  day: 1,
};
const HALF: Spec = {
  id: 101,
  name: "Halfway",
  genres: [878],
  minutes: 130,
  score: 8.3,
  votes: 5000,
  day: 9,
};
const FEW: Spec = {
  id: 102,
  name: "Few Votes",
  genres: [27],
  minutes: null,
  score: 10,
  votes: 2,
  day: 3,
};
const NONE: Spec = { id: 103, name: "Unscored", genres: [], minutes: 80, day: 4 };
const KEEP: Spec = {
  id: 200,
  kind: "tv",
  name: "Keepers",
  genres: [18],
  minutes: 45,
  score: 8.6,
  votes: 2000,
  day: 5,
};
const SHELF = [NORTH, HALF, FEW, NONE, KEEP];

const key = (s: Spec) => `${s.kind ?? "movie"}:${s.id}`;
const thing = (s: Spec): Thing => ({
  id: String(s.id),
  type: s.kind === "tv" ? "show" : "movie",
  name: s.name,
  year: 2020,
  tmdb: s.id,
  added: Date.UTC(2026, 8, s.day ?? 1),
});

async function setup(rowan: Spec[], sam: Spec[] = []) {
  const fake = fakeLibrary("jellyfin", { rowan: rowan.map(thing), sam: sam.map(thing) });
  const t = await boot(Date.UTC(2026, 9, 16, 12), { channelSend: fake.send as never });
  const db = t.core.dbs.app;
  const insert = db.prepare(
    `INSERT OR REPLACE INTO catalog.titles (key, kind, tmdb_id, original_title, first_date, genre_ids,
       runtime, vote_average, vote_count, "cast", fetched_at, refresh_at)
     VALUES (?, ?, ?, ?, '2020-05-01', ?, ?, ?, ?, '[]', 0, 9999999999999)`,
  );
  for (const s of [...rowan, ...sam]) {
    insert.run(
      key(s),
      s.kind ?? "movie",
      s.id,
      s.name,
      JSON.stringify(s.genres ?? []),
      s.minutes ?? null,
      s.score ?? null,
      s.votes ?? 0,
    );
  }
  const idOf = (username: string) =>
    (db.prepare("SELECT id FROM user WHERE username = ?").get(username) as { id: string }).id;
  const serverId = (
    await t.me.post("/media-servers", { kind: "jellyfin", url: fake.url, apiKey: fake.key })
  ).body.servers[0].id as string;
  const link = async (username: "rowan" | "sam") => {
    await t.me.put(`/media-servers/${serverId}/links/${idOf(username)}`, {
      remoteUserId: fake.ids[username],
    });
    while (await t.core.queue.runOne()) {}
    const waiting = db.prepare("SELECT count(*) AS n FROM media_links WHERE imported_at IS NULL");
    for (let i = 0; i < 500 && (waiting.get() as { n: number }).n > 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  /** A derived tracking row, as the rules would leave it. */
  const track = (s: Spec, more: Record<string, string | number | null>, username = "rowan") => {
    const row = {
      user_id: idOf(username),
      title_key: key(s),
      kind: s.kind ?? "movie",
      added_at: t.now(),
      updated_at: t.now(),
      ...more,
    };
    db.prepare(
      `INSERT OR REPLACE INTO user_titles (${Object.keys(row).join(",")})
       VALUES (${Object.keys(row)
         .map(() => "?")
         .join(",")})`,
    ).run(...Object.values(row));
  };
  const rate = (s: Spec, halves: number) =>
    db
      .prepare(
        "INSERT INTO opinions (user_id, target, title_key, rating_halves, rating_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(idOf("rowan"), key(s), key(s), halves, t.now(), t.now());
  const get = async (query = "") => (await t.me.get(`/my-server${query}`)).body;
  const home = async (query = "") => (await t.me.get(`/my-server/home${query}`)).body;
  return { t, fake, db, idOf, serverId, link, track, rate, get, home };
}

const names = (list: { title: string }[]) => list.map((x) => x.title);

describe("states", () => {
  test("nothing linked, then ready; signed out is refused", async () => {
    const s = await setup(SHELF);
    expect(await s.get()).toEqual({
      state: "none",
      asOf: null,
      servers: [],
      count: 0,
      items: [],
      nextCursor: null,
    });
    expect(await s.home()).toMatchObject({ state: "none", suggestions: [], moods: [] });
    expect((await s.t.app.request("/api/v1/my-server")).status).toBe(401);
    await s.link("rowan");
    const got = await s.get();
    expect(got).toMatchObject({ state: "ready", count: 5, servers: [expect.any(String)] });
    expect(got.asOf).not.toBeNull();
    await s.t.core.stop();
  });

  test("building until the first look is done; down keeps the last known list", async () => {
    const s = await setup(SHELF);
    await s.link("rowan");
    s.db.exec("UPDATE media_index_state SET full_at = NULL, error = NULL");
    expect(await s.get()).toMatchObject({ state: "building", asOf: null });
    s.db.exec("UPDATE media_index_state SET full_at = 1000, error = 'fetch failed'");
    expect(await s.get()).toMatchObject({
      state: "down",
      count: 5,
      asOf: "1970-01-01T00:00:01.000Z",
    });
    // The server answered, so it is not away.
    s.db.exec("UPDATE media_index_state SET error = 'The server answered with an empty library'");
    expect((await s.get()).state).toBe("ready");
    await s.t.core.stop();
  });

  test("two people see their own libraries and their own marks", async () => {
    const s = await setup(SHELF, [NORTH]);
    await s.link("rowan");
    const sam = await s.t.addFriend("sam");
    await s.link("sam");
    s.track(NORTH, { status: "watched", viewing_count: 1 });
    expect(names((await s.get()).items)).not.toContain("Northbound");
    expect(names((await sam.get("/my-server")).body.items)).toEqual(["Northbound"]);
    await s.t.core.stop();
  });
});

describe("the list", () => {
  test("leaves out films seen and series with nothing left; keeps what is under way", async () => {
    const s = await setup(SHELF);
    await s.link("rowan");
    s.track(HALF, { status: "watched", viewing_count: 1 });
    for (const status of ["up_to_date", "completed", "stopped"]) {
      s.track(KEEP, { status, watched_count: 1 });
      expect(names((await s.get()).items)).not.toContain("Keepers");
    }
    await s.t.core.stop();
  });

  test("top rated counts votes, unknown last; other sorts; pages", async () => {
    const s = await setup(SHELF);
    await s.link("rowan");
    const top = (await s.get()).items;
    expect(names(top)).toEqual(["Keepers", "Halfway", "Few Votes", "Northbound", "Unscored"]);
    expect(top[2].score).toBe(10);
    expect(top[4].score).toBeNull();
    expect(names((await s.get("?sort=name")).items)[0]).toBe("Few Votes");
    expect(names((await s.get("?sort=new")).items)[0]).toBe("Halfway");
    expect(names((await s.get("?sort=shortest")).items)).toEqual([
      "Keepers",
      "Unscored",
      "Northbound",
      "Halfway",
      "Few Votes",
    ]);
    const first = await s.get("?limit=3");
    const rest = await s.get(`?limit=3&cursor=${first.nextCursor}`);
    expect([...names(first.items), ...names(rest.items)]).toEqual(names(top));
    expect(rest.nextCursor).toBeNull();
    expect((await s.t.me.get("/my-server?cursor=x")).status).toBe(422);
    await s.t.core.stop();
  });

  test("type, mood and length", async () => {
    const s = await setup(SHELF);
    await s.link("rowan");
    expect(names((await s.get("?type=tv")).items)).toEqual(["Keepers"]);
    expect(names((await s.get("?mood=funny")).items)).toEqual(["Northbound"]);
    // Unknown length is out only while a length is chosen; a series counts one episode.
    expect(names((await s.get("?maxMinutes=95&sort=name")).items)).toEqual([
      "Keepers",
      "Northbound",
      "Unscored",
    ]);
    const home = await s.home("?mood=funny&type=movie");
    expect(home.moods).toEqual(["funny", "scary", "otherWorlds"]);
    expect(home.count).toBe(1);
    await s.t.core.stop();
  });

  test("a started series says its progress and whether the next episode is there", async () => {
    const s = await setup([KEEP]);
    await s.link("rowan");
    s.db.exec(
      "INSERT INTO catalog.episodes (id, title_key, season, number, runtime_source) VALUES (5, 'tv:200', 2, 4, 'series')",
    );
    s.track(KEEP, { status: "watching", watched_count: 5, aired_count: 10, next_episode_id: 5 });
    expect((await s.get()).items[0]).toMatchObject({
      progress: 0.5,
      next: { episodeId: 5, season: 2, number: 4, onServer: false },
    });
    await s.t.core.stop();
  });
});

describe("the home", () => {
  test("rails and suggestions with their reasons, the same all day", async () => {
    const s = await setup(SHELF);
    await s.link("rowan");
    s.track(HALF, { status: "want", manual_status: "want", manual_status_at: 5000 });
    s.track(KEEP, { status: "watching", watched_count: 1, aired_count: 4 });
    s.db.prepare("UPDATE catalog.titles SET backdrop_path = '/b.jpg' WHERE key = ?").run(key(HALF));
    const home = await s.home();
    const backdrops = Object.fromEntries(
      home.suggestions.map((x: { item: { title: string }; backdropPath: string | null }) => [
        x.item.title,
        x.backdropPath,
      ]),
    );
    expect([backdrops.Halfway, backdrops.Keepers]).toEqual(["/b.jpg", null]);
    expect(names(home.rails.top)).toEqual(["Keepers", "Halfway", "Few Votes", "Northbound"]);
    expect(names(home.rails.watchlist)).toEqual(["Halfway"]);
    expect(names(home.rails.started)).toEqual(["Keepers"]);
    expect(names(home.rails.new)[0]).toBe("Halfway");
    const why = Object.fromEntries(
      home.suggestions.map((x: { item: { title: string }; reason: object }) => [
        x.item.title,
        x.reason,
      ]),
    );
    expect(Object.keys(why)).toHaveLength(home.suggestions.length);
    expect(why.Halfway).toEqual({
      code: "watchlist",
      because: null,
      since: "1970-01-01T00:00:05.000Z",
    });
    expect(why.Keepers).toMatchObject({ code: "started" });
    expect((await s.home()).suggestions).toEqual(home.suggestions);
    await s.t.core.stop();
  });

  test("because you liked: only what is on the server, and never waiting for TMDB", async () => {
    let asked = 0;
    server.use(
      http.get("https://api.themoviedb.org/3/movie/999/recommendations", () => {
        asked++;
        return HttpResponse.json({
          page: 1,
          total_pages: 1,
          total_results: 2,
          results: [
            { id: 101, title: "Halfway", release_date: "2020-01-01" },
            { id: 555, title: "Elsewhere", release_date: "2020-01-01" },
          ],
        });
      }),
    );
    const s = await setup(SHELF);
    await s.link("rowan");
    s.rate({ id: 999, name: "Moth" }, 9);
    expect((await s.home()).rails.because).toEqual([]);
    for (let i = 0; i < 100 && !s.t.core.browse.knownRecommendations("movie", 999); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const home = await s.home();
    expect(asked).toBe(1);
    expect(home.rails.because).toEqual([
      {
        because: { key: "movie:999", title: "movie:999", stars: 4.5 },
        items: [expect.objectContaining({ title: "Halfway" })],
      },
    ]);
    expect(home.suggestions[0]).toMatchObject({
      item: { title: "Halfway" },
      reason: { code: "liked" },
    });
    await s.t.core.stop();
  });

  test("5,000 titles answer quickly", async () => {
    const many = Array.from({ length: 5000 }, (_, n) => ({
      id: 10_000 + n,
      kind: n % 3 ? ("movie" as const) : ("tv" as const),
      name: `Title ${n}`,
      genres: [35],
      minutes: 90,
      score: 5 + (n % 50) / 10,
      votes: n,
      day: 1 + (n % 28),
    }));
    const s = await setup(many);
    await s.link("rowan");
    const timed = async (run: () => Promise<unknown>) => {
      const took: number[] = [];
      for (let i = 0; i < 5; i++) {
        const from = performance.now();
        await run();
        took.push(performance.now() - from);
      }
      return Math.min(...took);
    };
    const list = await timed(() => s.get());
    const home = await timed(() => s.home());
    expect((await s.get()).count).toBe(5000);
    console.log(`5,000 titles: list ${Math.round(list)} ms, home ${Math.round(home)} ms`);
    // Generous: a busy CI machine.
    expect(Math.max(list, home)).toBeLessThan(500);
    await s.t.core.stop();
  }, 60_000);
});
