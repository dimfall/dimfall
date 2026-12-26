import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseStamp, pluginId, uuidv7 } from "@dimfall/core";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  installedPlugins,
  PLAYBACK_PLUGIN_ID,
  playbackAnswer,
  playbackQuery,
} from "../src/integrations/mediaservers.ts";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { LIBRARY } from "./real/make-library.ts";
import { type Kind, type Remote, remote } from "./real/remote.ts";
import { boot } from "./tracking-app.ts";

/**
 * Spike S1 on a real server: Dimfall against a real Jellyfin or Emby in a container, with the
 * library from real/make-library.ts and the server set up by real/setup-server.ts (CI job
 * `media-servers`). It walks the steps of docs/real-server-check.md that need no plugin: connect,
 * link, history import, unmatched queue, resume points and Now playing, the delta poll, write back
 * and undo, a person's own sign-in, and nothing secret in the log. With REAL_PLAYBACK_REPORTING set
 * (Jellyfin, the plugin put in its plugins folder by CI), it also reads a real Playback Reporting
 * log the way the history import does. TMDB is still the fake.
 *
 *   REAL_SERVER_JSON=<the file setup-server.ts wrote> pnpm --filter @dimfall/server test:real
 */
const file = process.env.REAL_SERVER_JSON;
type Setup = { kind: Kind; url: string; version: string; name: string; apiKey: string };
const PASSWORDS = { robin: "robin-real-server-test", sam: "sam-real-server-test" };

const mock = setupServer(
  ...tmdbHandlers,
  ...browseHandlers,
  // Everything else TMDB or TVmaze is asked for does not exist; the real server is let through.
  http.get("https://api.themoviedb.org/*", () =>
    HttpResponse.json({ results: [], total_pages: 1, total_results: 0 }),
  ),
  http.get("https://api.tvmaze.com/*", () => new HttpResponse(null, { status: 404 })),
);

describe.runIf(Boolean(file))("a real media server", { timeout: 60_000 }, () => {
  const setup = JSON.parse(file ? readFileSync(file, "utf8") : "{}") as Setup;
  let t: Awaited<ReturnType<typeof boot>>;
  let server: Remote;
  let robin: { client: Remote; userId: string };
  let id = "";
  let stopped = false;
  // Its own data folder: tempDir() is emptied after each test, and this instance lives for all.
  const dataDir = mkdtempSync(join(tmpdir(), "dimfall-real-"));
  let rowan = "";
  /** The server's items by what the test calls them. */
  const item: Record<string, string> = {};

  const viewings = () =>
    t.core.dbs.app
      .prepare(
        "SELECT user_id AS u, title_key AS k, episode_id AS e, watched_at AS at FROM watch_events WHERE source = ? AND deleted_at IS NULL ORDER BY title_key, episode_id, watched_at",
      )
      .all(setup.kind) as { u: string; k: string; e: number | null; at: number | null }[];
  const media = () => {
    if (!t.core.media) throw new Error("No media servers here");
    return t.core.media;
  };
  /** Write back waits a few seconds, so a mark and its quick undo are one write. */
  const runJobs = async () => {
    const jobs = () =>
      (
        t.core.dbs.catalog
          .prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'media.writeback'")
          .get() as { n: number }
      ).n;
    t.tick(10_000);
    for (let i = 0; i < 40 && jobs() > 0; i++) await t.core.queue.runOne();
  };
  /** The history comes in in the background after linking. */
  const imported = async () => {
    for (let i = 0; i < 300; i++) {
      const s = (await t.me.get("/media-servers")).body.servers[0];
      if (s?.links?.[0]?.importedAt) return s;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("The history never came in");
  };

  beforeAll(async () => {
    mock.listen({ onUnhandledFrame: "bypass" });
    server = remote(setup.kind, setup.url);
    robin = await server.signIn("robin", PASSWORDS.robin);
    const items = await robin.client.items(robin.userId);
    const find = (what: string, p: (i: (typeof items)[number]) => boolean) => {
      const i = items.find(p);
      if (!i) throw new Error(`${what} is not on the server`);
      return i.Id;
    };
    item.film = find("the film", (i) => i.Type === "Movie" && i.Name === LIBRARY.film.title);
    item.unknown = find("the unknown film", (i) => i.Name === LIBRARY.unknownFilm.title);
    const series = find("the series", (i) => i.Type === "Series");
    for (const [s, n] of LIBRARY.episodes) {
      item[`s${s}e${n}`] = find(
        `S${s}E${n}`,
        (i) =>
          i.Type === "Episode" &&
          i.SeriesId === series &&
          i.ParentIndexNumber === s &&
          i.IndexNumber === n,
      );
    }

    // Robin's history there: two films and two episodes watched, one episode stopped part-way.
    for (const k of ["film", "unknown", "s1e1", "s1e9"]) {
      await robin.client.played(robin.userId, item[k] as string);
    }
    await robin.client.playing.start(item.s1e2 as string, 0);
    await robin.client.playing.progress(item.s1e2 as string, 240);
    await robin.client.playing.stop(item.s1e2 as string, 240);
    // Sam's: one episode.
    const sam = await server.signIn("sam", PASSWORDS.sam);
    await sam.client.played(sam.userId, item.s1e1 as string);

    t = await boot(Date.now(), { env: { ALLOW_LOOPBACK_URLS: "true", DATA_DIR: dataDir } });
    const admin = t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'rowan'").get() as
      | { id: string }
      | undefined;
    if (!admin) throw new Error(`The instance has no admin:\n${t.lines.join("\n")}`);
    rowan = admin.id;
  }, 120_000);

  afterAll(async () => {
    if (t && !stopped) await t.core.stop();
    mock.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("connect: a wrong key is refused, the right one shows the server; the key is never shown", async () => {
    const body = { kind: setup.kind, url: setup.url, apiKey: setup.apiKey };
    expect((await t.me.post("/media-servers", { ...body, apiKey: "0".repeat(32) })).status).toBe(
      422,
    );
    const r = await t.me.post("/media-servers", body);
    expect(r.status).toBe(200);
    expect(r.body.servers).toEqual([
      expect.objectContaining({ kind: setup.kind, version: setup.version, name: setup.name }),
    ]);
    expect(JSON.stringify(r.body)).not.toContain(setup.apiKey);
    id = r.body.servers[0].id;
    const users = (await t.me.get(`/media-servers/${id}/users`)).body.users;
    expect(users.map((u: { name: string }) => u.name).sort()).toEqual(["robin", "sam"]);
  });

  test("linking brings robin's history in, matched by the IDs; the rest waits in the queue", async () => {
    const users = (await t.me.get(`/media-servers/${id}/users`)).body.users as {
      id: string;
      name: string;
    }[];
    const remoteUserId = users.find((u) => u.name === "robin")?.id;
    await t.me.put(`/media-servers/${id}/links/${rowan}`, { remoteUserId });
    const s = await imported();
    expect(s.links[0]).toMatchObject({ remoteName: "robin" });
    expect(s.links[0].error ?? null).toBeNull();

    const mine = viewings().map(({ k, e }) => ({ k, e }));
    expect(mine).toEqual([
      { k: "movie:7001", e: null },
      { k: "tv:9001", e: 900_101 },
    ]);
    // The seed marks four items played within seconds: a bulk mark, which dates no viewing
    // (ADR 0007, bulk marks).
    for (const v of viewings()) expect(v.at).toBeNull();
    const queue = (await t.me.get("/media-servers/unmatched")).body.items as {
      label: string;
      reason: string;
    }[];
    expect(queue.map((q) => q.reason).sort()).toEqual(["episode", "title"]);
    expect(queue.map((q) => q.label).join(" ")).toContain(LIBRARY.unknownFilm.title);
    expect(queue.map((q) => q.label).join(" ")).toContain("S1E9");
  });

  test("the listing: the films and series robin can see, with seasons and dates", async () => {
    await media().lookNow(id, rowan);
    expect(media().library.status(rowan)).toEqual([
      expect.objectContaining({ supported: true, completeAt: expect.any(Number), error: null }),
    ]);
    const titles = media()
      .library.titles(rowan)
      .sort((a, b) => a.titleKey.localeCompare(b.titleKey));
    expect(titles.map((x) => [x.titleKey, x.seasons])).toEqual([
      ["movie:7001", []],
      ["tv:9001", [1, 2]],
    ]);
    for (const x of titles) expect(x.addedAt).toBeGreaterThan(0);
    // The short look asks for what was added since, and takes nothing away.
    t.tick(31 * 60_000);
    await media().look();
    expect(media().library.status(rowan)[0]?.error).toBeNull();
    expect(media().library.titles(rowan)).toHaveLength(2);
  });

  test("Up Next: the episode stopped part-way to pick up, and what plays now", async () => {
    const before = (await t.me.get("/me/now-watching")).body.items;
    expect(before).toEqual([
      expect.objectContaining({
        titleKey: "tv:9001",
        episodeId: 900_102,
        playing: false,
        server: setup.name,
      }),
    ]);
    expect(before[0].progress).toBeGreaterThan(0.3);
    expect(before[0].progress).toBeLessThan(0.5);

    await robin.client.playing.start(item.film as string, 60);
    await robin.client.playing.progress(item.film as string, 120);
    // What Up Next asked for is kept a minute.
    t.tick(2 * 60_000);
    const now = (await t.me.get("/me/now-watching")).body.items;
    expect(now).toContainEqual(
      expect.objectContaining({ titleKey: "movie:7001", playing: true, server: setup.name }),
    );
    await robin.client.playing.stop(item.film as string, 120);
  });

  test("the poll brings in a new viewing once", async () => {
    await robin.client.played(robin.userId, item.s2e1 as string);
    t.tick(5 * 60_000);
    await media().poll();
    expect(viewings().filter((v) => v.e === 900_201)).toHaveLength(1);
    t.tick(5 * 60_000);
    await media().poll();
    expect(viewings().filter((v) => v.e === 900_201)).toHaveLength(1);
  });

  test("write back: my mark is played there with my date, undo unplays it, nothing echoes", async () => {
    await t.me.put(`/me/media-servers/${id}/write-back`, { on: true });
    const before = (await robin.client.userData(robin.userId, item.s1e3 as string)).Played;
    expect(before).toBe(false);
    const when = Date.now() - 3 * 60 * 60_000;
    const eventId = uuidv7();
    await t.me.post("/events", {
      events: [
        {
          id: eventId,
          titleKey: "tv:9001",
          episodeId: 900_103,
          watchedAt: new Date(when).toISOString(),
          precision: "exact",
        },
      ],
    });
    await runJobs();
    const there = await robin.client.userData(robin.userId, item.s1e3 as string);
    // On a failure, the log says which step missed (the lookup, the job, the mark).
    expect(there.Played, t.lines.slice(-10).join("\n")).toBe(true);
    // Jellyfin takes the date given; Emby may keep its own.
    if (setup.kind === "jellyfin") {
      expect(Math.abs(Date.parse(there.LastPlayedDate as string) - when)).toBeLessThan(60_000);
    }
    t.tick(5 * 60_000);
    await media().poll();
    expect(viewings().filter((v) => v.e === 900_103)).toEqual([]);

    await t.me.del("/events", { ids: [eventId] });
    await runJobs();
    expect((await robin.client.userData(robin.userId, item.s1e3 as string)).Played).toBe(false);
  });

  test("a person links themselves by signing in; the session is closed and nothing is kept", async () => {
    const sam = await t.addFriend("sam");
    const wrong = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "sam",
      password: "not it",
    });
    const unknown = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "nobody",
      password: "not it",
    });
    expect(wrong.status, JSON.stringify(wrong.body)).toBe(403);
    expect(unknown.body).toEqual(wrong.body);

    const r = await sam.post(`/me/media-servers/${id}/sign-in`, {
      username: "sam",
      password: PASSWORDS.sam,
    });
    expect(r.status).toBe(200);
    expect(r.body.servers[0].link).toMatchObject({ remoteName: "sam" });
    for (let i = 0; i < 300; i++) {
      const s = (await sam.get("/me/media-servers")).body.servers[0];
      if (s?.link?.importedAt) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const samId = (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as { id: string }
    ).id;
    expect(viewings().filter((v) => v.u === samId)).toEqual([
      expect.objectContaining({ k: "tv:9001", e: 900_101 }),
    ]);
    // Sam may open the shows only (setup-server.ts): the film is in neither list nor label.
    await media().lookNow(id, samId);
    expect(media().library.status(samId)[0]?.error).toBeNull();
    expect(
      media()
        .library.titles(samId)
        .map((x) => x.titleKey),
    ).toEqual(["tv:9001"]);
    const labels = await sam.get("/server/labels?keys=movie:7001,tv:9001");
    expect(labels.body.labels).toEqual({ "tv:9001": "available" });
    // Dimfall's sign-in left no session behind (ADR 0007).
    const sessions = await robin.client.api<{ Client?: string; DeviceName?: string }[]>(
      "GET",
      "/Sessions",
    );
    expect(sessions.filter((s) => s.DeviceName === "Dimfall server")).toEqual([]);
  });

  // The plugin writes a session 20 seconds after it starts, if it is still playing, and its length
  // when it stops (its EventMonitorEntryPoint). Too short to count as a viewing: this checks the
  // shape of the log, which only the plugin's source told until now (ADR 0007, S1).
  test.runIf(setup.kind === "jellyfin" && Boolean(process.env.REAL_PLAYBACK_REPORTING))(
    "Playback Reporting: the plugin is found, and its log reads as the import reads it",
    { timeout: 120_000 },
    async () => {
      const admin = remote(setup.kind, setup.url, setup.apiKey);
      const plugins = installedPlugins.parse(await admin.api("GET", "/Plugins"));
      expect(
        plugins.find((p) => p.Id.replace(/-/g, "").toLowerCase() === PLAYBACK_PLUGIN_ID),
      ).toMatchObject({ Status: "Active" });

      const sam = await server.signIn("sam", PASSWORDS.sam);
      const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
      // An episode: sam may open the shows only (setup-server.ts).
      const watched = item.s1e2 as string;
      const started = Date.now();
      await sam.client.playing.start(watched, 0);
      for (const at of [8, 16, 24]) {
        await wait(8);
        await sam.client.playing.progress(watched, at);
      }
      await wait(4);
      await sam.client.playing.stop(watched, 28);
      const stopped = Date.now();

      const user = pluginId(sam.userId) as string;
      // Right after the stop the plugin may still be saving: its SQLite then answers "database is
      // locked" (a 500), and the import asks again (busyRetry); so does this.
      const ask = () =>
        admin.api("POST", "/user_usage_stats/submit_custom_query", {
          CustomQueryString: playbackQuery(user, 0),
          ReplaceUserId: false,
        });
      let raw: unknown;
      for (let attempt = 0; raw === undefined; attempt++) {
        try {
          raw = await ask();
        } catch (e) {
          if (attempt >= 2) throw e;
          await wait(1);
        }
      }
      const answer = playbackAnswer.parse(raw);
      const columns = answer.colums.map((c) => c.toLowerCase());
      expect(columns).toEqual(["rowid", "datecreated", "itemid", "playduration"]);
      expect(answer.results).toHaveLength(1);
      const [rowId, stamp, itemId, seconds] = answer.results[0] as (string | number | null)[];
      // What the import accepts either way, recorded so the docs can say which it is.
      console.log(
        `Playback Reporting row: ${JSON.stringify(answer.results[0])} (cells: ${(answer.results[0] ?? []).map((c) => typeof c).join(", ")})`,
      );
      expect(Number(rowId)).toBeGreaterThan(0);
      expect(pluginId(String(itemId))).toBe(pluginId(watched));
      // The official image runs in UTC, so the plugin's local time is UTC here.
      const at = parseStamp(String(stamp), "UTC");
      expect(at).not.toBeNull();
      expect(at as number).toBeGreaterThanOrEqual(started - 5_000);
      expect(at as number).toBeLessThanOrEqual(stopped + 5_000);
      // The import tells the plugin's clock from the server's own LastPlayedDate (UTC), which
      // must be saved when playback stops even if the item is not played to the end.
      const data = await sam.client.userData(sam.userId, watched);
      console.log(`After the stop: ${JSON.stringify(data)}`);
      expect(data.LastPlayedDate).toBeTruthy();
      const last = Date.parse(data.LastPlayedDate as string);
      expect(last).toBeGreaterThanOrEqual(started - 5_000);
      expect(last).toBeLessThanOrEqual(stopped + 5_000);
      // Its length in whole seconds, measured by the server's clock from start to stop.
      expect(Number(seconds)).toBeGreaterThanOrEqual(20);
      expect(Number(seconds)).toBeLessThanOrEqual(60);
    },
  );

  test("nothing secret in the log or the data files", async () => {
    await t.core.stop();
    stopped = true;
    const everyFile = (dir: string): string =>
      readdirSync(dir, { withFileTypes: true })
        .map((e) =>
          e.isDirectory()
            ? everyFile(join(dir, e.name))
            : readFileSync(join(dir, e.name)).toString("latin1"),
        )
        .join("\n");
    const log = t.lines.join("\n");
    for (const secret of [PASSWORDS.robin, PASSWORDS.sam, setup.apiKey]) {
      expect(log).not.toContain(secret);
    }
    const files = everyFile(t.dataDir);
    expect(files).not.toContain(PASSWORDS.sam);
    expect(files).not.toContain(PASSWORDS.robin);
  });
});
