import { existsSync } from "node:fs";
import { join } from "node:path";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/api/app.ts";
import { nextRefresh } from "../src/catalog/catalog.ts";
import { setTmdbCredential, tmdbCredential } from "../src/catalog/credential.ts";
import { createImageCache, isValidImage } from "../src/catalog/images.ts";
import {
  createLimiter,
  createTmdb,
  isReadAccessToken,
  TmdbAuthError,
} from "../src/catalog/tmdb.ts";
import { loadConfig } from "../src/config.ts";
import {
  availability,
  episodes,
  episodeTexts,
  seasons,
  titles,
  titleTexts,
} from "../src/db/schema/catalog.ts";
import { start } from "../src/main.ts";
import { calls, resetFakeTmdb, setSeasonTwoEpisodes, tmdbHandlers } from "./fixtures/tmdb.ts";
import { tempDir } from "./helpers.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl";

async function boot(env: Record<string, string> = { TMDB_API_KEY: TOKEN }) {
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", ...env });
  const core = await start(config, { log: () => {} });
  return { config, core };
}

describe("TMDB client", () => {
  test("a Read Access Token goes in the Authorization header, a v3 key in the query", async () => {
    expect(isReadAccessToken(TOKEN)).toBe(true);
    expect(isReadAccessToken("0123456789abcdef0123456789abcdef")).toBe(false);
    const bearer = createTmdb({ credential: () => TOKEN });
    await bearer.get("/movie/7001", {}, (await import("zod")).z.unknown());
    expect(calls[0]?.auth).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.query.api_key).toBeUndefined();
    const key = createTmdb({ credential: () => "abc123" });
    await key.get("/movie/7001", {}, (await import("zod")).z.unknown());
    expect(calls[1]?.auth).toBeNull();
    expect(calls[1]?.query.api_key).toBe("abc123");
  });

  test("no key and a refused key are auth errors", async () => {
    const { z } = await import("zod");
    await expect(
      createTmdb({ credential: () => undefined }).get("/movie/7001", {}, z.unknown()),
    ).rejects.toBeInstanceOf(TmdbAuthError);
    server.use(
      http.get("https://api.themoviedb.org/3/movie/7001", () =>
        HttpResponse.json({}, { status: 401 }),
      ),
    );
    await expect(
      createTmdb({ credential: () => "bad" }).get("/movie/7001", {}, z.unknown()),
    ).rejects.toBeInstanceOf(TmdbAuthError);
  });

  test("a 429 waits for Retry-After and tries again", async () => {
    const { z } = await import("zod");
    let n = 0;
    server.use(
      http.get("https://api.themoviedb.org/3/movie/7001", () =>
        ++n === 1
          ? new HttpResponse(null, { status: 429, headers: { "retry-after": "2" } })
          : HttpResponse.json({ ok: true }),
      ),
    );
    const waits: number[] = [];
    const client = createTmdb({ credential: () => "k", sleep: async (ms) => void waits.push(ms) });
    expect(await client.get("/movie/7001", {}, z.object({ ok: z.boolean() }))).toEqual({
      ok: true,
    });
    expect(waits).toContain(2000);
  });

  test("the limiter spaces requests to the rate", async () => {
    let clock = 0;
    const waits: number[] = [];
    const take = createLimiter(
      2,
      () => clock,
      async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    );
    for (let i = 0; i < 4; i++) await take();
    // Two in the burst, then one every 500 ms.
    expect(waits).toEqual([500, 500]);
  });
});

describe("catalog", () => {
  test("a film is stored with texts, cast, providers and refresh time", async () => {
    const { core } = await boot();
    const row = await core.catalog.ensure("movie:7001");
    expect(row).toMatchObject({
      kind: "movie",
      imdbId: "tt7000001",
      runtime: 112,
      collectionId: 55,
    });
    expect(row?.cast[0]).toEqual({
      personId: 1,
      name: "Ada Vos",
      character: "Mira",
      profilePath: "/ada.jpg",
    });
    const db = core.dbs.catalogDb;
    expect(db.select().from(titleTexts).all()).toEqual([
      {
        titleKey: "movie:7001",
        lang: "en-US",
        name: "Northbound",
        overview: "A long drive north.",
        tagline: "Keep going.",
      },
    ]);
    expect(
      db
        .select()
        .from(availability)
        .all()
        .map((a) => `${a.country}:${a.providerName}:${a.type}`)
        .sort(),
    ).toEqual(["BE:Netflix:flatrate", "NL:Apple TV:rent"]);
    expect(row?.refreshAt).toBe(nextRefresh("movie", "released", row?.fetchedAt ?? 0));
    await core.stop();
  });

  test("a series is stored with seasons (specials too), episodes and runtime sources", async () => {
    const { core } = await boot();
    const row = await core.catalog.ensure("tv:9001");
    expect(row).toMatchObject({
      kind: "tv",
      imdbId: "tt9000001",
      tvdbId: 444,
      seasonCount: 2,
      runtime: 50,
    });
    const db = core.dbs.catalogDb;
    expect(
      db
        .select()
        .from(seasons)
        .all()
        .map((s) => s.number)
        .sort(),
    ).toEqual([0, 1, 2]);
    const eps = db.select().from(episodes).all();
    expect(eps).toHaveLength(1 + 3 + 2);
    const pilot = eps.find((e) => e.season === 1 && e.number === 1);
    expect(pilot).toMatchObject({ id: 900_101, runtime: 58, runtimeSource: "exact" });
    expect(eps.find((e) => e.season === 1 && e.number === 2)).toMatchObject({
      runtime: 50,
      runtimeSource: "series",
    });
    // One call for the details, one for all seasons (well under 20 appended requests).
    expect(calls.filter((c) => c.path === "/tv/9001")).toHaveLength(2);
    await core.stop();
  });

  test("every configured language gets its own texts", async () => {
    const { core } = await boot();
    core.dbs.app.exec(
      `INSERT INTO instance_settings (key, value, updated_at) VALUES ('metadataLanguages', '["nl-BE","en-US"]', 0)`,
    );
    await core.catalog.ensure("tv:9001");
    const db = core.dbs.catalogDb;
    const names = db
      .select()
      .from(titleTexts)
      .all()
      .map((x) => `${x.lang}:${x.name}`)
      .sort();
    expect(names).toEqual(["en-US:The Lantern Keepers", "nl-BE:De Lantaarnhoeders"]);
    const pilot = db
      .select()
      .from(episodeTexts)
      .all()
      .filter((x) => x.episodeId === 900_101);
    expect(pilot.map((x) => `${x.lang}:${x.name}:${x.overview}`).sort()).toEqual([
      "en-US:Episode 1:Something happens.",
      "nl-BE:Aflevering 1:null",
    ]);
    await core.stop();
  });

  test("a refresh drops episodes TMDB no longer lists and adds new ones", async () => {
    const { core } = await boot();
    await core.catalog.ensure("tv:9001");
    setSeasonTwoEpisodes(1);
    await core.catalog.refresh("tv:9001");
    const s2 = core.dbs.catalogDb
      .select()
      .from(episodes)
      .all()
      .filter((e) => e.season === 2);
    expect(s2.map((e) => e.number)).toEqual([1]);
    setSeasonTwoEpisodes(4);
    await core.catalog.refresh("tv:9001");
    expect(
      core.dbs.catalogDb
        .select()
        .from(episodes)
        .all()
        .filter((e) => e.season === 2),
    ).toHaveLength(4);
    await core.stop();
  });

  test("a season TMDB leaves out aborts the write and keeps the cached episodes", async () => {
    const { core } = await boot();
    await core.catalog.ensure("tv:9001");
    const before = core.dbs.catalogDb.select().from(episodes).all().length;
    server.use(
      http.get("https://api.themoviedb.org/3/tv/9001", ({ request }) => {
        const q = new URL(request.url).searchParams;
        const appends = (q.get("append_to_response") ?? "").split(",");
        // Season 2 comes back as garbage.
        return HttpResponse.json({
          id: 9001,
          name: "The Lantern Keepers",
          original_name: "The Lantern Keepers",
          status: "Returning Series",
          first_air_date: "2021-01-01",
          seasons: [{ season_number: 1 }, { season_number: 2 }],
          ...Object.fromEntries(
            appends
              .filter((a) => a.startsWith("season/"))
              .map((a) => [
                a,
                a === "season/2" ? { oops: true } : { season_number: 1, episodes: [] },
              ]),
          ),
        });
      }),
    );
    await expect(core.catalog.refresh("tv:9001")).rejects.toThrow(/season 2/);
    expect(core.dbs.catalogDb.select().from(episodes).all()).toHaveLength(before);
    await core.stop();
  });

  test("concurrent requests for one title share one fetch; a known title needs none", async () => {
    const { core } = await boot();
    await Promise.all([core.catalog.ensure("movie:7001"), core.catalog.ensure("movie:7001")]);
    expect(calls.filter((c) => c.path === "/movie/7001")).toHaveLength(1);
    await core.catalog.ensure("movie:7001");
    expect(calls.filter((c) => c.path === "/movie/7001")).toHaveLength(1);
    await core.stop();
  });

  test("an unknown title is an error and stores nothing", async () => {
    const { core } = await boot();
    await expect(core.catalog.ensure("tv:404404")).rejects.toThrow();
    expect(core.dbs.catalogDb.select().from(titles).all()).toEqual([]);
    await core.stop();
  });

  test("due titles are refreshed; changes from TMDB pull titles forward", async () => {
    let clock = Date.UTC(2026, 9, 16);
    const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", TMDB_API_KEY: TOKEN });
    const core = await start(config, { log: () => {}, now: () => clock });
    await core.catalog.ensure("tv:9001");
    expect(await core.catalog.refreshDue()).toBe(0);
    core.catalog.markChanged("tv", [9001, 1]);
    expect(await core.catalog.refreshDue()).toBe(1);
    clock += 2 * 86_400_000;
    expect(await core.catalog.refreshDue()).toBe(1);
    await core.stop();
  });

  test("a failed refresh keeps the cached title and retries in an hour", async () => {
    let clock = Date.UTC(2026, 9, 16);
    const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", TMDB_API_KEY: TOKEN });
    const core = await start(config, { log: () => {}, now: () => clock });
    await core.catalog.ensure("movie:7001");
    server.use(
      http.get(
        "https://api.themoviedb.org/3/movie/7001",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    clock += 31 * 86_400_000;
    await core.catalog.refreshDue();
    const row = core.catalog.stored("movie:7001");
    expect(row?.runtime).toBe(112);
    expect(row?.refreshAt).toBe(clock + 3_600_000);
    await core.stop();
  });

  test("the hourly and daily catalog jobs are scheduled once", async () => {
    const { core } = await boot();
    const kinds = core.dbs.catalog
      .prepare("SELECT kind FROM jobs ORDER BY kind")
      .all()
      .map((r) => r.kind);
    expect(kinds).toEqual([
      "accounts.erase-due",
      "accounts.purge-unconfirmed",
      "airtimes.refresh",
      "arr.available",
      "backup.nightly",
      "catalog.changes",
      "catalog.refresh",
      "comments.sweep",
      "media.catalog",
      "media.news",
      "media.poll",
      "notifications.run",
      "notifications.year-review",
      "people.follows",
      "ratings.refresh",
      "tracking.sweep",
      // Hourly, but it asks GitHub only when switched on and a day has passed (ADR 0011).
      "updates.check",
    ]);
    await core.stop();
  });
});

describe("TMDB credential", () => {
  test("admin key wins over the environment, and is stored encrypted", async () => {
    const { core, config } = await boot({ TMDB_API_KEY: "from-env" });
    expect(tmdbCredential(core.dbs.appDb, config, core.secretKey)).toEqual({
      value: "from-env",
      source: "environment",
    });
    setTmdbCredential(core.dbs.appDb, core.secretKey, "from-admin");
    expect(tmdbCredential(core.dbs.appDb, config, core.secretKey)).toEqual({
      value: "from-admin",
      source: "admin",
    });
    const raw = core.dbs.app
      .prepare("SELECT value FROM instance_settings WHERE key = 'tmdbCredential'")
      .get();
    expect(String(raw?.value)).not.toContain("from-admin");
    setTmdbCredential(core.dbs.appDb, core.secretKey, null);
    expect(tmdbCredential(core.dbs.appDb, config, core.secretKey).source).toBe("environment");
    await core.stop();
  });

  test("a stored key that secret.key cannot read is reported, and the others keep working", async () => {
    const { core, config } = await boot({ TMDB_API_KEY: "from-env" });
    setTmdbCredential(core.dbs.appDb, Buffer.alloc(32, 9), "sealed-with-another-key");
    expect(tmdbCredential(core.dbs.appDb, config, core.secretKey)).toEqual({
      value: "from-env",
      source: "admin-unreadable",
    });
    await core.stop();
  });
});

describe("images", () => {
  test("only known sizes and plain file names are served", () => {
    expect(isValidImage("w342", "lanternposter.jpg")).toBe(true);
    expect(isValidImage("w9999", "lanternposter.jpg")).toBe(false);
    expect(isValidImage("w342", "../etc/passwd")).toBe(false);
    expect(isValidImage("w342", "x.jpg")).toBe(false);
  });

  test("an image is fetched once, then served from disk; the cache stays under its limit", async () => {
    const { core } = await boot();
    const dir = tempDir();
    let fetched = 0;
    const cache = createImageCache({
      db: core.dbs.catalogDb,
      dir,
      maxBytes: 2500,
      fetch: (input, init) => {
        fetched++;
        return globalThis.fetch(input, init);
      },
    });
    await cache.get("w342", "aaaaaaaa.jpg");
    await cache.get("w342", "aaaaaaaa.jpg");
    expect(fetched).toBe(1);
    await cache.get("w342", "bbbbbbbb.jpg");
    await cache.get("w342", "cccccccc.jpg");
    // 3 × 1000 bytes > 2500: the least recently used one is gone.
    expect(existsSync(join(dir, "w342", "aaaaaaaa.jpg"))).toBe(false);
    expect(existsSync(join(dir, "w342", "cccccccc.jpg"))).toBe(true);
    await core.stop();
  });

  test("a redirect, something that is not an image and an oversized body are not cached", async () => {
    const { core } = await boot();
    const dir = tempDir();
    const answers: Record<string, () => Response | Promise<Response>> = {
      aaaaaaaa: () => {
        throw new TypeError("redirect mode is set to error");
      },
      bbbbbbbb: () => new Response("<html>", { headers: { "content-type": "text/html" } }),
      cccccccc: () =>
        new Response(new Uint8Array(5 * 1024 * 1024 + 1), {
          headers: { "content-type": "image/jpeg" },
        }),
      dddddddd: () =>
        new Response(new Uint8Array(10), { headers: { "content-type": "image/jpeg" } }),
    };
    let redirect: RequestRedirect | undefined;
    const cache = createImageCache({
      db: core.dbs.catalogDb,
      dir,
      maxBytes: 50_000_000,
      fetch: async (input, init) => {
        redirect = init?.redirect;
        return (
          answers[String(input).split("/").pop()?.slice(0, 8) ?? ""] ?? (() => Response.error())
        )();
      },
    });
    for (const f of ["aaaaaaaa", "bbbbbbbb", "cccccccc"]) {
      await expect(cache.get("w342", `${f}.jpg`)).rejects.toThrow();
      expect(existsSync(join(dir, "w342", `${f}.jpg`))).toBe(false);
    }
    expect(redirect).toBe("error");
    expect((await cache.get("w342", "dddddddd.jpg")).body).toHaveLength(10);
    await core.stop();
  });

  test("the image route needs a session, serves cached images and refuses anything else", async () => {
    const lines: string[] = [];
    const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", TMDB_API_KEY: TOKEN });
    const core = await start(config, { log: (l) => lines.push(l) });
    const { app } = createApp({
      config,
      dbs: core.dbs,
      authService: core.authService,
      images: core.images,
      remoteAddress: () => "198.51.100.77",
    });
    const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    await post("/api/v1/setup", {
      code,
      name: "R",
      username: "rowan",
      password: "correct horse 1",
    });
    const signIn = await post("/api/auth/sign-in/username", {
      username: "rowan",
      password: "correct horse 1",
    });
    const auth = { authorization: `Bearer ${signIn.headers.get("set-auth-token")}` };
    const get = (path: string, headers: Record<string, string> = auth) =>
      app.request(path, { headers });

    expect((await get("/api/images/w342/lanternposter.jpg", {})).status).toBe(401);
    const ok = await get("/api/images/w342/lanternposter.jpg");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("immutable");
    expect(ok.headers.get("cache-control")).toContain("private");
    expect((await get("/api/images/w342/missingposter.jpg")).status).toBe(404);
    expect((await get("/api/images/original/lanternposter.jpg")).status).toBe(404);
    expect((await get("/api/images/w342/..%2F..%2Fsecret.key")).status).toBe(404);
    await core.stop();
  });

  test("a path TMDB answered 404 to is not asked again for a while", async () => {
    const { core } = await boot();
    let fetched = 0;
    let clock = 1_000_000;
    const cache = createImageCache({
      db: core.dbs.catalogDb,
      dir: tempDir(),
      maxBytes: 1e6,
      now: () => clock,
      fetch: (input, init) => {
        fetched++;
        return globalThis.fetch(input, init);
      },
    });
    for (let i = 0; i < 3; i++) await expect(cache.get("w342", "missingone.jpg")).rejects.toThrow();
    expect(fetched).toBe(1);
    clock += 11 * 60_000;
    await expect(cache.get("w342", "missingone.jpg")).rejects.toThrow();
    expect(fetched).toBe(2);
    await core.stop();
  });
});
