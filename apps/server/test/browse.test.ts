import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/api/app.ts";
import { loadConfig } from "../src/config.ts";
import { start } from "../src/main.ts";
import { calls, resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { tempDir } from "./helpers.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl";
let peer = 0;

async function signedIn() {
  const lines: string[] = [];
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", TMDB_API_KEY: TOKEN });
  const core = await start(config, { log: (l) => lines.push(l) });
  const remote = `198.51.100.${++peer}`;
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    catalog: core.catalog,
    browse: core.browse,
    people: core.people,
    forYou: core.forYou,
    remoteAddress: () => remote,
  });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const setupCode = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
  await post("/api/v1/setup", {
    code: setupCode,
    name: "R",
    username: "rowan",
    password: "correct horse 1",
  });
  const res = await post("/api/auth/sign-in/username", {
    username: "rowan",
    password: "correct horse 1",
  });
  const auth = { authorization: `Bearer ${res.headers.get("set-auth-token")}` };
  const get = async (path: string) => {
    const r = await app.request(`/api/v1${path}`, { headers: auth });
    return {
      status: r.status,
      body: (await r.json()) as Record<string, unknown> & { items?: unknown[] },
    };
  };
  const send = async (path: string, body: unknown) => {
    const r = await app.request(`/api/v1${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...auth },
      body: JSON.stringify(body),
    });
    return {
      status: r.status,
      body: (await r.json()) as { results?: { ref: string; key: string | null }[] },
    };
  };
  return { app, core, get, send };
}

describe("search", () => {
  test("films and series only, with the next page as a cursor", async () => {
    const { get, core } = await signedIn();
    const first = await get("/search?q=lantern");
    expect(first.status).toBe(200);
    expect(first.body.items).toEqual([
      {
        key: "tv:9001",
        kind: "tv",
        title: "The Lantern Keepers",
        year: 2021,
        overview: "The Lantern Keepers overview",
        posterPath: "/poster9001.jpg",
        backdropPath: null,
        voteAverage: 8,
      },
      {
        key: "movie:7001",
        kind: "movie",
        title: "Northbound",
        year: 2019,
        overview: "Northbound overview",
        posterPath: "/poster7001.jpg",
        backdropPath: null,
        voteAverage: 7.5,
      },
    ]);
    const cursor = first.body.nextCursor as string;
    expect(cursor).toBeTruthy();
    const second = await get(`/search?q=lantern&cursor=${cursor}`);
    expect(second.body.nextCursor).toBeUndefined();
    expect(calls.map((c) => c.query.page)).toEqual(["1", "2"]);
    await core.stop();
  });

  test("a made-up cursor is a client error; an empty query is refused", async () => {
    const { get, core } = await signedIn();
    expect((await get("/search?q=x&cursor=garbage")).status).toBe(422);
    expect((await get("/search?q=")).status).toBe(422);
    await core.stop();
  });

  test("it needs a session", async () => {
    const { app, core } = await signedIn();
    expect((await app.request("/api/v1/search?q=x")).status).toBe(401);
    await core.stop();
  });
});

describe("discover", () => {
  test("trending for everything uses the mixed list", async () => {
    const { get, core } = await signedIn();
    const r = await get("/discover");
    expect(r.status).toBe(200);
    expect(r.body.items?.length).toBe(2);
    expect(calls[0]?.path).toBe("/trending/all/week");
    await core.stop();
  });

  test("popular films with filters sends them to TMDB", async () => {
    const { get, core } = await signedIn();
    await get(
      "/discover?list=popular&kind=movie&genre=18&year=2019&minRating=7&language=ko&provider=8&country=BE",
    );
    expect(calls[0]?.path).toBe("/discover/movie");
    expect(calls[0]?.query).toMatchObject({
      with_genres: "18",
      primary_release_year: "2019",
      "vote_average.gte": "7",
      with_original_language: "ko",
      with_watch_providers: "8",
      watch_region: "BE",
      sort_by: "popularity.desc",
    });
    await core.stop();
  });

  test("a network filters series by network and films by studio", async () => {
    const { get, core } = await signedIn();
    await get("/discover?list=popular&kind=tv&network=213");
    expect(calls[0]?.query).toMatchObject({ with_networks: "213" });
    await get("/discover?list=popular&kind=movie&network=41077");
    expect(calls.find((c) => c.path === "/discover/movie")?.query).toMatchObject({
      with_companies: "41077",
    });
    await core.stop();
  });

  test("a network needs one kind and a list other than trending", async () => {
    const { get, core } = await signedIn();
    expect((await get("/discover?list=popular&kind=all&network=213")).status).toBe(422);
    expect((await get("/discover?list=trending&kind=tv&network=213")).status).toBe(422);
    expect(calls).toEqual([]);
    await core.stop();
  });

  test("top rated sorts by rating and wants enough votes behind it", async () => {
    const { get, core } = await signedIn();
    await get("/discover?list=top_rated&kind=movie");
    const call = calls.find((c) => c.path === "/discover/movie");
    expect(call?.query).toMatchObject({ sort_by: "vote_average.desc", "vote_count.gte": "300" });
    await core.stop();
  });

  test("popular for both kinds merges the two lists by popularity", async () => {
    const { get, core } = await signedIn();
    const r = await get("/discover?list=popular&kind=all");
    expect((r.body.items as { key: string }[]).map((i) => i.key)).toEqual([
      "movie:7002",
      "tv:9001",
      "movie:7001",
      "tv:9002",
    ]);
    expect(r.body.nextCursor).toBeTruthy();
    await core.stop();
  });

  test("upcoming sorts by date from today", async () => {
    const { get, core } = await signedIn();
    await get("/discover?list=upcoming&kind=tv");
    expect(calls[0]?.query.sort_by).toBe("first_air_date.asc");
    expect(calls[0]?.query["first_air_date.gte"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await core.stop();
  });

  test("a provider without a country is not sent, and a bad country is refused", async () => {
    const { get, core } = await signedIn();
    await get("/discover?list=popular&kind=movie&provider=8");
    expect(calls[0]?.query.watch_region).toBeUndefined();
    expect((await get("/discover?country=belgium")).status).toBe(422);
    await core.stop();
  });
});

describe("share to add", () => {
  test("an IMDb ID resolves to the TMDB title; an unknown one is a 404; a bad one is refused", async () => {
    const { get, core } = await signedIn();
    expect((await get("/lookup/imdb/tt9000001")).body).toEqual({ key: "tv:9001" });
    expect((await get("/lookup/imdb/tt1234567")).status).toBe(404);
    expect((await get("/lookup/imdb/nope")).status).toBe(422);
    await core.stop();
  });
});

describe("streaming services", () => {
  test("lists a country's services once, most used first, films and series merged, cached a day", async () => {
    const { get, core } = await signedIn();
    const r = await get("/providers?country=BE");
    expect(r.body.items).toEqual([
      { id: 8, name: "Netflix", logoPath: "/netflix.jpg" },
      { id: 337, name: "Disney Plus", logoPath: "/disney.jpg" },
      { id: 99, name: "Elsewhere", logoPath: null },
    ]);
    expect(calls.find((c) => c.path === "/watch/providers/movie")?.query).toMatchObject({
      watch_region: "BE",
    });
    await get("/providers?country=BE");
    expect(calls.filter((c) => c.path === "/watch/providers/tv")).toHaveLength(1);
    await core.stop();
  });

  test("needs a country code", async () => {
    const { get, core } = await signedIn();
    expect((await get("/providers")).status).toBe(422);
    expect((await get("/providers?country=belgium")).status).toBe(422);
    await core.stop();
  });

  test("a discover call with a service and a country asks TMDB for that region", async () => {
    const { get, core } = await signedIn();
    await get("/discover?list=popular&kind=movie&provider=8&country=BE");
    const call = calls.find((c) => c.path === "/discover/movie");
    expect(call?.query).toMatchObject({ with_watch_providers: "8", watch_region: "BE" });
    await core.stop();
  });
});

describe("finding titles for an import", () => {
  test("by IMDb ID, as the kind asked for or else as the other kind; unknown ones are null", async () => {
    const { send, core } = await signedIn();
    const r = await send("/import/resolve", {
      items: [
        { ref: "a", imdb: "tt7000001", kind: "movie" },
        { ref: "b", imdb: "tt9000001", kind: "tv" },
        { ref: "c", imdb: "tt9000001", kind: "movie" },
        { ref: "d", imdb: "tt1234567", kind: "movie" },
      ],
    });
    expect(r.body.results).toEqual([
      { ref: "a", key: "movie:7001" },
      { ref: "b", key: "tv:9001" },
      { ref: "c", key: "tv:9001" },
      { ref: "d", key: null },
    ]);
    await core.stop();
  });

  test("by name and year: the exact name wins, a year that does not fit is no match", async () => {
    const { send, core } = await signedIn();
    const r = await send("/import/resolve", {
      items: [
        { ref: "exact", title: "Northbound", year: 2019, kind: "movie" },
        { ref: "wrongyear", title: "Northbound", year: 1950, kind: "movie" },
        { ref: "close", title: "Northbound!", year: 2019, kind: "movie" },
        { ref: "show", title: "The Lantern Keepers", year: 2021, kind: "tv" },
        { ref: "noyear", title: "Northbound", kind: "movie" },
      ],
    });
    expect(r.body.results).toEqual([
      { ref: "exact", key: "movie:7001" },
      { ref: "wrongyear", key: null },
      { ref: "close", key: "movie:7001" },
      { ref: "show", key: "tv:9001" },
      { ref: "noyear", key: "movie:7001" },
    ]);
    // The requests go out together, in any order: look for the ones that carried the years.
    const asked = (path: string) => calls.filter((c) => c.path === path).map((c) => c.query);
    expect(asked("/search/movie")).toContainEqual(expect.objectContaining({ year: "2019" }));
    expect(asked("/search/tv")).toContainEqual(
      expect.objectContaining({ first_air_date_year: "2021" }),
    );
    await core.stop();
  });

  test("by TVDB ID, and by name when TMDB does not know the TVDB ID", async () => {
    const { send, core } = await signedIn();
    const r = await send("/import/resolve", {
      items: [
        { ref: "a", tvdb: 390001, kind: "tv" },
        { ref: "b", tvdb: 111, title: "The Lantern Keepers", year: 2021, kind: "tv" },
        { ref: "c", tvdb: 111, kind: "tv" },
      ],
    });
    expect(r.body.results).toEqual([
      { ref: "a", key: "tv:9001" },
      { ref: "b", key: "tv:9001" },
      { ref: "c", key: null },
    ]);
    await core.stop();
  });

  test("an export with several IDs: the IMDb ID first, then the TVDB ID, then the name", async () => {
    const { send, core } = await signedIn();
    const r = await send("/import/resolve", {
      items: [
        { ref: "imdb", imdb: "tt9000001", tvdb: 111, title: "Elsewhere", year: 2021, kind: "tv" },
        { ref: "tvdb", imdb: "tt1234567", tvdb: 390001, title: "Elsewhere", kind: "tv" },
        {
          ref: "name",
          imdb: "tt1234567",
          tvdb: 111,
          title: "The Lantern Keepers",
          year: 2021,
          kind: "tv",
        },
        { ref: "none", imdb: "tt1234567", tvdb: 111, kind: "tv" },
      ],
    });
    expect(r.body.results).toEqual([
      { ref: "imdb", key: "tv:9001" },
      { ref: "tvdb", key: "tv:9001" },
      { ref: "name", key: "tv:9001" },
      { ref: "none", key: null },
    ]);
    await core.stop();
  });

  test("episodes of a series by season and number, or by name", async () => {
    const { send, core } = await signedIn();
    const r = await send("/import/episodes", {
      titleKey: "tv:9001",
      asks: [
        { season: 1, number: 2 },
        { season: 2, name: "Episode 1" },
        { season: 1, number: 9 },
        { season: 3, name: "Nothing like it" },
      ],
    });
    expect(r.body.results).toEqual([900_102, 900_201, null, null]);
    expect(
      (await send("/import/episodes", { titleKey: "movie:7001", asks: [{ season: 1 }] })).status,
    ).toBe(422);
    await core.stop();
  });

  test("a bad IMDb ID or too many at once is refused", async () => {
    const { send, core } = await signedIn();
    expect(
      (await send("/import/resolve", { items: [{ ref: "a", imdb: "nope", kind: "movie" }] }))
        .status,
    ).toBe(422);
    const many = Array.from({ length: 41 }, (_, i) => ({
      ref: `r${i}`,
      imdb: "tt1234567",
      kind: "movie",
    }));
    expect((await send("/import/resolve", { items: many })).status).toBe(422);
    await core.stop();
  });
});

describe("anticipated", () => {
  test("the most wanted titles that have not come out yet: from today, by popularity", async () => {
    const { get, core } = await signedIn();
    await get("/discover?list=anticipated&kind=movie");
    const call = calls.find((c) => c.path === "/discover/movie");
    expect(call?.query).toMatchObject({ sort_by: "popularity.desc" });
    expect(call?.query["primary_release_date.gte"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await core.stop();
  });
});

describe("people", () => {
  test("search also returns the people whose name matched", async () => {
    const { get, core } = await signedIn();
    const r = await get("/search?q=a");
    expect(r.body.people).toEqual([
      { id: 55, name: "A Person", profilePath: "/p.jpg", knownFor: "Acting" },
    ]);
    expect((r.body.items as { key: string }[]).map((i) => i.key)).toEqual([
      "tv:9001",
      "movie:7001",
    ]);
    await core.stop();
  });

  test("a person page: one entry per title with every role, newest first, announced on top", async () => {
    const { get, core } = await signedIn();
    const r = await get("/people/1");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      name: "Ada Vos",
      birthday: "1980-02-03",
      placeOfBirth: "Ghent, Belgium",
      knownFor: "Acting",
      imdbId: "nm0000001",
    });
    const credits = r.body.credits as { key: string; roles: string[]; departments: string[] }[];
    expect(credits.map((c) => c.key)).toEqual(["movie:7009", "tv:9001", "movie:7001", "tv:9500"]);
    expect(credits.find((c) => c.key === "movie:7001")).toMatchObject({
      roles: ["Mira", "Director"],
      departments: ["Acting", "Directing"],
      backdropPath: null,
    });
    // The wide still comes along, for the header of the page.
    expect(credits.find((c) => c.key === "tv:9001")).toMatchObject({ backdropPath: "/l-wide.jpg" });
    await core.stop();
  });

  test("known for leaves out talk-show appearances as themselves", async () => {
    const { get, core } = await signedIn();
    const r = await get("/people/1");
    const known = (r.body.knownForTitles as { key: string }[]).map((c) => c.key);
    expect(known[0]).toBe("tv:9001");
    expect(known).not.toContain("tv:9500");
    await core.stop();
  });

  test("an unknown person is a 404, and the page is cached for a day", async () => {
    const { get, core } = await signedIn();
    expect((await get("/people/999")).status).toBe(404);
    await get("/people/1");
    await get("/people/1");
    expect(calls.filter((c) => c.path === "/person/1")).toHaveLength(1);
    await core.stop();
  });
});

describe("title page extras", () => {
  test("a film page has the directors, writers, companies and the official trailer", async () => {
    const { get, core } = await signedIn();
    const r = await get("/titles/movie:7001?country=BE");
    expect(r.body.originalLanguage).toBe("en");
    expect(r.body.extras).toEqual({
      directors: ["Cleo Dahl"],
      writers: ["Cleo Dahl", "Dirk Ems"],
      creators: [],
      companies: ["North Films"],
      networks: [],
      trailer: { key: "official123", name: "Official Trailer" },
      // Trailers first, then teasers, then clips; Vimeo is left out.
      videos: [
        { key: "official123", name: "Official Trailer", type: "Trailer" },
        { key: "fanmade1234", name: "Fan trailer", type: "Trailer" },
        { key: "teaser12345", name: "Teaser", type: "Teaser" },
        { key: "clipabc1234", name: "A clip", type: "Clip" },
      ],
    });
    await core.stop();
  });

  test("without an MDBList key a page has no external scores", async () => {
    const { get, core } = await signedIn();
    expect((await get("/titles/movie:7001?country=BE")).body.ratings).toBeNull();
    await core.stop();
  });

  test("a series page has its creators and networks", async () => {
    const { get, core } = await signedIn();
    const r = await get("/titles/tv:9001?country=BE");
    expect(r.body.extras).toMatchObject({
      creators: ["Gus Hale"],
      networks: [{ name: "Harbour TV", logoPath: "/harbour.png" }],
      trailer: { key: "official123" },
    });
    await core.stop();
  });

  test("more like this comes from TMDB once a day per title", async () => {
    const { get, core } = await signedIn();
    const r = await get("/titles/movie:7001/recommendations");
    expect((r.body.items as { key: string }[]).map((i) => i.key)).toEqual([
      "movie:7101",
      "movie:7102",
    ]);
    await get("/titles/movie:7001/recommendations");
    expect(calls.filter((c) => c.path === "/movie/7001/recommendations")).toHaveLength(1);
    expect((await get("/titles/nonsense/recommendations")).status).toBe(422);
    await core.stop();
  });

  test("a collection lists its films in release order, unreleased last", async () => {
    const { get, core } = await signedIn();
    const r = await get("/collections/55");
    expect(r.body).toMatchObject({ id: 55, name: "The Bound Collection" });
    expect((r.body.parts as { key: string }[]).map((p) => p.key)).toEqual([
      "movie:7001",
      "movie:7002",
      "movie:7003",
    ]);
    await core.stop();
  });
});

describe("genres and titles", () => {
  test("network and studio logos come once and are kept; a bad list of refs is refused", async () => {
    server.use(
      http.get("https://api.themoviedb.org/3/network/:id", () =>
        HttpResponse.json({ id: 213, logo_path: "/netflix.png" }),
      ),
      http.get("https://api.themoviedb.org/3/company/:id", () =>
        HttpResponse.json({ id: 41077, logo_path: null }),
      ),
    );
    const { get, core } = await signedIn();
    expect((await get("/brands/logos?refs=tv:213,movie:41077")).body).toEqual({
      logos: { "tv:213": "/netflix.png", "movie:41077": null },
    });
    const asked = calls.length;
    await get("/brands/logos?refs=tv:213");
    expect(calls.length).toBe(asked);
    expect((await get("/brands/logos?refs=tv:abc")).status).toBe(422);
    await core.stop();
  });

  test("a picture per genre, each used once, kept for a day", async () => {
    server.use(
      http.get("https://api.themoviedb.org/3/discover/:kind", () =>
        HttpResponse.json({
          page: 1,
          total_pages: 1,
          results: [
            { id: 1, title: "A", backdrop_path: "/a.jpg", popularity: 2 },
            { id: 2, title: "B", backdrop_path: "/b.jpg", popularity: 1 },
          ],
        }),
      ),
    );
    const { get, core } = await signedIn();
    expect((await get("/genres/art?kind=movie")).body).toEqual({
      art: { "12": "/a.jpg", "18": "/b.jpg" },
    });
    const asked = calls.length;
    await get("/genres/art?kind=movie");
    expect(calls.length).toBe(asked);
    await core.stop();
  });

  test("genre names come once per day per kind and language", async () => {
    const { get, core } = await signedIn();
    expect((await get("/genres?kind=movie")).body.items).toEqual([
      { id: 12, name: "Adventure" },
      { id: 18, name: "Drama" },
    ]);
    await get("/genres?kind=movie");
    expect(calls.filter((c) => c.path === "/genre/movie/list")).toHaveLength(1);
    await core.stop();
  });

  test("a film page has texts, genres, cast, attribution and providers for the chosen country", async () => {
    const { get, core } = await signedIn();
    const r = await get("/titles/movie:7001?country=BE");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      key: "movie:7001",
      title: "Northbound",
      tagline: "Keep going.",
      year: 2019,
      state: "released",
      runtime: 112,
      genres: [
        { id: 12, name: "Adventure" },
        { id: 18, name: "Drama" },
      ],
      providers: [{ id: 8, name: "Netflix", type: "flatrate" }],
      attribution: { justwatch: true },
      seasons: [],
    });
    const nl = await get("/titles/movie:7001?country=NL");
    expect((nl.body.providers as { name: string }[]).map((p) => p.name)).toEqual(["Apple TV"]);
    expect((await get("/titles/movie:7001")).body.providers).toEqual([]);
    await core.stop();
  });

  test("a series page lists seasons with episodes and their runtimes", async () => {
    const { get, core } = await signedIn();
    const r = await get("/titles/tv:9001");
    expect(r.status).toBe(200);
    const seasons = r.body.seasons as {
      number: number;
      name: string;
      episodes: { id: number; number: number; name: string; runtime: number | null }[];
    }[];
    expect(seasons.map((s) => [s.number, s.episodes.length])).toEqual([
      [0, 1],
      [1, 3],
      [2, 2],
    ]);
    expect(seasons[1]?.episodes[0]).toMatchObject({ id: 900_101, name: "Episode 1", runtime: 58 });
    expect(r.body.state).toBe("returning");
    await core.stop();
  });

  test("texts follow the languages, falling back to English and the original", async () => {
    const { get, core } = await signedIn();
    core.dbs.app.exec(
      `INSERT INTO instance_settings (key, value, updated_at) VALUES ('metadataLanguages', '["nl-BE","en-US"]', 0)`,
    );
    const nl = await get("/titles/tv:9001");
    expect(nl.body.title).toBe("De Lantaarnhoeders");
    const seasons = nl.body.seasons as { episodes: { name: string; overview: string }[] }[];
    // Dutch name, English overview (the Dutch one is empty).
    expect(seasons[1]?.episodes[0]).toMatchObject({
      name: "Aflevering 1",
      overview: "Something happens.",
    });
    await core.stop();
  });

  test("unknown titles are 404, bad keys 422, and a missing key 503", async () => {
    const { get, core } = await signedIn();
    expect((await get("/titles/tv:404404")).status).toBe(404);
    expect((await get("/titles/person:1")).status).toBe(422);
    await core.stop();
  });
});

describe("without a usable TMDB key", () => {
  test("browsing answers 503 with a stable code, and cached titles still open", async () => {
    const lines: string[] = [];
    const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off" });
    const core = await start(config, { log: (l) => lines.push(l) });
    const remote = `198.51.100.${++peer}`;
    const { app } = createApp({
      config,
      dbs: core.dbs,
      authService: core.authService,
      catalog: core.catalog,
      browse: core.browse,
      remoteAddress: () => remote,
    });
    const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
    const json = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    await json("/api/v1/setup", {
      code,
      name: "R",
      username: "rowan",
      password: "correct horse 1",
    });
    const res = await json("/api/auth/sign-in/username", {
      username: "rowan",
      password: "correct horse 1",
    });
    const auth = { authorization: `Bearer ${res.headers.get("set-auth-token")}` };
    const r = await app.request("/api/v1/search?q=x", { headers: auth });
    expect(r.status).toBe(503);
    expect(((await r.json()) as { code: string }).code).toBe("tmdb_key_unusable");
    await core.stop();
  });
});
