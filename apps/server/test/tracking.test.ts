import { uuidv7 } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { userTitles } from "../src/db/schema/app.ts";
import { resetFakeTmdb, setSeasonTwoEpisodes, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const DAY = 86_400_000;

describe("marking", () => {
  test("one episode: stored, the series is being watched, Up Next shows the next one", async () => {
    const { me, now, core } = await boot();
    const r = await mark(me, [{ episodeId: E(1, 1) }], now());
    expect(r.status).toBe(200);
    expect(r.body.created).toHaveLength(1);
    const state = await me.get("/library/titles/tv:9001");
    expect(state.body).toMatchObject({
      status: "watching",
      watchedCount: 1,
      airedCount: 5,
      nextEpisodeId: E(1, 2),
    });
    expect(state.body.items[`episode:${E(1, 1)}`].count).toBe(1);
    const up = await me.get("/up-next");
    expect(up.body.items).toHaveLength(1);
    expect(up.body.items[0]).toMatchObject({
      key: "tv:9001",
      title: "The Lantern Keepers",
      next: { id: E(1, 2), season: 1, number: 2, name: "Episode 2" },
    });
    await core.stop();
  });

  test("replaying the same IDs is harmless (offline retries)", async () => {
    const { me, now, core } = await boot();
    const id = uuidv7(now());
    await mark(me, [{ episodeId: E(1, 1), id }], now());
    const again = await mark(me, [{ episodeId: E(1, 1), id }], now());
    expect(again.body).toEqual({ created: [], existing: [id], rejected: [] });
    expect((await me.get("/library/titles/tv:9001")).body.watchedCount).toBe(1);
    await core.stop();
  });

  test("a whole season in one request, then undo restores the previous state", async () => {
    const { me, now, core } = await boot();
    const ids = [1, 2, 3].map(() => uuidv7(now()));
    await mark(
      me,
      ids.map((id, i) => ({ id, episodeId: E(1, i + 1) })),
      now(),
    );
    expect((await me.get("/library/titles/tv:9001")).body).toMatchObject({
      watchedCount: 3,
      nextEpisodeId: E(2, 1),
    });
    const undo = await me.del("/events", { ids });
    expect(undo.body.deleted.sort()).toEqual([...ids].sort());
    const after = (await me.get("/library/titles/tv:9001")).body;
    expect(after).toMatchObject({ watchedCount: 0, status: null });
    expect((await me.get("/up-next")).body.items).toEqual([]);
    await core.stop();
  });

  test("a removal can be undone: the same viewings come back, and sync sees them", async () => {
    const { me, now, tick, core } = await boot();
    const ids = [1, 2].map(() => uuidv7(now()));
    await mark(
      me,
      ids.map((id, i) => ({ id, episodeId: E(1, i + 1) })),
      now(),
    );
    await me.del("/events", { ids });
    const cursor = (await me.get("/sync")).body.nextCursor;
    tick(1000);
    const back = await me.post("/events/restore", { ids: [...ids, "not-mine"] });
    expect(back.body.restored.sort()).toEqual([...ids].sort());
    expect((await me.get("/library/titles/tv:9001")).body).toMatchObject({
      watchedCount: 2,
      nextEpisodeId: E(1, 3),
    });
    const later = (await me.get(`/sync?cursor=${cursor}`)).body;
    expect(later.events).toHaveLength(2);
    expect(later.events.every((e: { deleted: boolean }) => !e.deleted)).toBe(true);
    // A removal that arrived before its viewing (offline order) is undone too: the viewing is
    // accepted when it comes.
    const late = uuidv7(now());
    await me.del("/events", { ids: [late] });
    await me.post("/events/restore", { ids: [late] });
    const created = await mark(me, [{ id: late, episodeId: E(1, 3) }], now());
    expect(created.body.rejected ?? []).toEqual([]);
    // Restoring again changes nothing.
    expect((await me.post("/events/restore", { ids })).body.restored).toEqual([]);
    await core.stop();
  });

  test("rewatches count separately; two marks within six hours are one viewing", async () => {
    const { me, now, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1) }], now());
    await mark(me, [{ episodeId: E(1, 1), at: now() + 2 * 3_600_000 }], now());
    expect((await me.get("/library/titles/tv:9001")).body.items[`episode:${E(1, 1)}`].count).toBe(
      1,
    );
    await mark(me, [{ episodeId: E(1, 1), at: now() - 30 * DAY }], now());
    const s = (await me.get("/library/titles/tv:9001")).body;
    expect(s.items[`episode:${E(1, 1)}`].count).toBe(2);
    expect(s.items[`episode:${E(1, 1)}`].eventIds).toHaveLength(3);
    // Each viewing with its own date, oldest first.
    expect(s.items[`episode:${E(1, 1)}`].viewings).toMatchObject([
      { watchedAt: new Date(now() - 30 * DAY).toISOString(), precision: "exact" },
      { precision: "exact" },
    ]);
    await core.stop();
  });

  test("a film: watched, with its runtime on the event", async () => {
    const { me, now, core } = await boot();
    await mark(me, [{ key: "movie:7001", episodeId: null }], now());
    expect((await me.get("/library/titles/movie:7001")).body).toMatchObject({
      status: "watched",
      watchedCount: 1,
    });
    const runtime = core.dbs.app.prepare("SELECT runtime_minutes AS r FROM watch_events").get();
    expect(runtime).toEqual({ r: 112 });
    await core.stop();
  });

  test("bad input is refused per event, the rest is stored", async () => {
    const { me, now, core } = await boot();
    const ok = uuidv7(now());
    const r = await me.post("/events", {
      events: [
        {
          id: ok,
          titleKey: "tv:9001",
          episodeId: E(1, 1),
          watchedAt: new Date(now()).toISOString(),
          precision: "exact",
        },
        {
          id: uuidv7(now()),
          titleKey: "tv:9001",
          episodeId: 12345,
          watchedAt: null,
          precision: "unknown",
        },
        {
          id: uuidv7(now()),
          titleKey: "tv:9001",
          episodeId: null,
          watchedAt: null,
          precision: "unknown",
        },
        {
          id: uuidv7(now()),
          titleKey: "movie:7001",
          episodeId: E(1, 1),
          watchedAt: null,
          precision: "unknown",
        },
        {
          id: uuidv7(now()),
          titleKey: "tv:9001",
          episodeId: E(1, 2),
          watchedAt: new Date(now() + 3 * DAY).toISOString(),
          precision: "exact",
        },
        {
          id: uuidv7(now()),
          titleKey: "tv:9001",
          episodeId: E(1, 2),
          watchedAt: null,
          precision: "exact",
        },
        {
          id: uuidv7(now()),
          titleKey: "tv:404404",
          episodeId: 1,
          watchedAt: null,
          precision: "unknown",
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.created).toEqual([ok]);
    expect(r.body.rejected.map((x: { code: string }) => x.code).sort()).toEqual([
      "bad_date",
      "bad_date",
      "episode_for_film",
      "missing_episode",
      "unknown_episode",
      "unknown_title",
    ]);
    const malformed = await me.post("/events", {
      events: [
        {
          id: "not-a-uuid",
          titleKey: "tv:9001",
          episodeId: 1,
          watchedAt: null,
          precision: "unknown",
        },
      ],
    });
    expect(malformed.status).toBe(422);
    await core.stop();
  });
});

describe("statuses and the library", () => {
  test("want to watch, paused by hand, and a new viewing takes over again", async () => {
    const { me, now, tick, core } = await boot();
    expect((await me.patch("/library/titles/tv:9001", { status: "want" })).body.status).toBe(
      "want",
    );
    await mark(me, [{ episodeId: E(1, 1) }], now());
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("watching");
    tick(DAY);
    expect((await me.patch("/library/titles/tv:9001", { status: "paused" })).body.status).toBe(
      "paused",
    );
    expect((await me.get("/up-next")).body.items).toEqual([]);
    tick(DAY);
    await mark(me, [{ episodeId: E(1, 2) }], now());
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("watching");
    await core.stop();
  });

  test("a status that does not fit the kind is refused", async () => {
    const { me, core } = await boot();
    expect((await me.patch("/library/titles/movie:7001", { status: "paused" })).status).toBe(422);
    expect((await me.patch("/library/titles/movie:7001", { status: "nonsense" })).status).toBe(422);
    expect((await me.patch("/library/titles/tv:404404", { status: "want" })).status).toBe(404);
    await core.stop();
  });

  test("everything aired watched: up to date; new episodes from TMDB bring it back to Up Next", async () => {
    const { me, now, core } = await boot();
    await mark(
      me,
      [E(1, 1), E(1, 2), E(1, 3), E(2, 1), E(2, 2)].map((episodeId) => ({ episodeId })),
      now(),
    );
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("up_to_date");
    expect((await me.get("/up-next")).body.items).toEqual([]);
    setSeasonTwoEpisodes(3);
    await core.catalog.refresh("tv:9001");
    expect((await me.get("/library/titles/tv:9001")).body).toMatchObject({
      status: "watching",
      nextEpisodeId: E(2, 3),
    });
    expect((await me.get("/up-next")).body.items[0].next.id).toBe(E(2, 3));
    await core.stop();
  });

  test("specials count when switched on for the series", async () => {
    const { me, now, core } = await boot();
    await mark(me, [{ episodeId: E(0, 1) }], now());
    expect((await me.get("/library/titles/tv:9001")).body.watchedCount).toBe(0);
    const on = await me.patch("/library/titles/tv:9001", { includeSpecials: true });
    expect(on.body).toMatchObject({ includeSpecials: true, watchedCount: 1, airedCount: 6 });
    await core.stop();
  });

  test("watching turns into stopped after the set months without viewing", async () => {
    const { me, now, tick, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1) }], now());
    tick(200 * DAY);
    core.tracking.sweep();
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("stopped");
    expect(
      (await me.patch("/me/preferences", { stoppedAfterMonths: 0 })).body.stoppedAfterMonths,
    ).toBe(0);
    // The rebuild runs as a job, not inside the request.
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("stopped");
    await core.queue.runOne();
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("watching");
    await core.stop();
  });

  test("changing the time zone twice queues one rebuild job for me", async () => {
    const { me, core } = await boot();
    await me.patch("/me/preferences", { timezone: "Europe/Brussels" });
    await me.patch("/me/preferences", { timezone: "America/Los_Angeles" });
    const rows = () =>
      core.dbs.catalog
        .prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'tracking.rebuild'")
        .get() as {
        n: number;
      };
    expect(rows().n).toBe(1);
    await core.queue.runOne();
    expect(rows().n).toBe(0);
    await core.stop();
  });

  test("My titles: by kind and sorted by status, A to Z, recently added", async () => {
    const { me, now, tick, core } = await boot();
    await me.patch("/library/titles/movie:7001", { status: "want" });
    tick(1000);
    await mark(me, [{ episodeId: E(1, 1) }], now());
    const all = (await me.get("/library/titles")).body.items;
    expect(all.map((x: { key: string; status: string }) => `${x.key}:${x.status}`)).toEqual([
      "tv:9001:watching",
      "movie:7001:want",
    ]);
    expect(
      (await me.get("/library/titles?kind=movie")).body.items.map((x: { key: string }) => x.key),
    ).toEqual(["movie:7001"]);
    expect(
      (await me.get("/library/titles?sort=az")).body.items.map((x: { title: string }) => x.title),
    ).toEqual(["Northbound", "The Lantern Keepers"]);
    expect((await me.get("/library/titles?sort=added")).body.items[0].key).toBe("tv:9001");
    await me.patch("/library/titles/movie:7001", { status: null });
    expect((await me.get("/library/titles")).body.items.map((x: { key: string }) => x.key)).toEqual(
      ["tv:9001"],
    );
    await core.stop();
  });
});

describe("sync", () => {
  test("changes come once, in order, deletes included; an empty page keeps the cursor", async () => {
    const { me, now, tick, core } = await boot();
    const id = uuidv7(now());
    await mark(me, [{ id, episodeId: E(1, 1) }], now());
    const first = (await me.get("/sync")).body;
    expect(first.events.map((e: { id: string }) => e.id)).toEqual([id]);
    expect(first.titles[0]).toMatchObject({
      titleKey: "tv:9001",
      status: "watching",
      deleted: false,
    });
    const quiet = (await me.get(`/sync?cursor=${first.nextCursor}`)).body;
    expect(quiet.events).toEqual([]);
    expect(quiet.titles).toEqual([]);
    tick(1000);
    await me.del("/events", { ids: [id] });
    const later = (await me.get(`/sync?cursor=${quiet.nextCursor}`)).body;
    expect(later.events).toMatchObject([{ id, deleted: true }]);
    expect(later.titles[0]).toMatchObject({ titleKey: "tv:9001", deleted: true });
    expect((await me.get("/sync?cursor=junk")).status).toBe(422);
    await core.stop();
  });
});

describe("importing again", () => {
  test("an event imported before under its old ID counts once, and stays deleted once deleted", async () => {
    const { me, now, core } = await boot();
    const kept = uuidv7(now());
    const gone = uuidv7(now() + 1);
    await mark(
      me,
      [
        { id: kept, episodeId: E(1, 1) },
        { id: gone, episodeId: E(1, 2) },
      ],
      now(),
    );
    await me.del("/events", { ids: [gone] });
    const event = (id: string, legacyId: string, ep: number) => ({
      id,
      legacyId,
      titleKey: "tv:9001",
      episodeId: E(1, ep),
      watchedAt: new Date(now()).toISOString(),
      precision: "exact",
    });
    const a = uuidv7(now() + 2);
    const b = uuidv7(now() + 3);
    const r = (await me.post("/events", { events: [event(a, kept, 1), event(b, gone, 2)] })).body;
    expect(r.existing).toEqual([a]);
    expect(r.rejected).toEqual([{ id: b, code: "deleted" }]);
    expect((await me.get("/library/titles/tv:9001")).body.watchedCount).toBe(1);
    await core.stop();
  });
});

describe("isolation between users", () => {
  test("one person's marks, state and undo never touch another's", async () => {
    const { me, now, addFriend, core } = await boot();
    const sam = await addFriend("sam");
    const id = uuidv7(now());
    await mark(me, [{ id, episodeId: E(1, 1) }], now());
    expect((await sam.get("/library/titles/tv:9001")).body).toMatchObject({
      status: null,
      watchedCount: 0,
      items: {},
    });
    expect((await sam.get("/up-next")).body.items).toEqual([]);
    expect((await sam.del("/events", { ids: [id] })).body.deleted).toEqual([]);
    await me.del("/events", { ids: [id] });
    expect((await sam.post("/events/restore", { ids: [id] })).body.restored).toEqual([]);
    await me.post("/events/restore", { ids: [id] });
    expect((await sam.get("/sync")).body.events).toEqual([]);
    const reuse = await mark(sam, [{ id, episodeId: E(1, 2) }], now());
    expect(reuse.body.rejected).toEqual([{ id, code: "id_conflict" }]);
    expect((await me.get("/library/titles/tv:9001")).body.watchedCount).toBe(1);
    await core.stop();
  });
});

describe("preferences", () => {
  test("defaults, changes and validation", async () => {
    const { me, core } = await boot();
    expect((await me.get("/me/preferences")).body).toEqual({
      spoilerShield: true,
      country: null,
      timezone: null,
      stoppedAfterMonths: 6,
      services: [],
      onboarded: false,
      findableByEmail: false,
      shareActivity: false,
      hasSwitchPin: false,
      showcase: { movies: [], series: [] },
    });
    const r = await me.patch("/me/preferences", {
      spoilerShield: false,
      country: "BE",
      timezone: "Europe/Brussels",
    });
    expect(r.body).toMatchObject({
      spoilerShield: false,
      country: "BE",
      timezone: "Europe/Brussels",
    });
    expect((await me.patch("/me/preferences", { timezone: "Mars/Olympus" })).status).toBe(422);
    expect((await me.patch("/me/preferences", { country: "be" })).status).toBe(422);
    await core.stop();
  });

  test("my streaming services are kept, replaced as a whole and checked", async () => {
    const { me, core } = await boot();
    expect((await me.patch("/me/preferences", { services: [8, 337] })).body.services).toEqual([
      8, 337,
    ]);
    expect((await me.get("/me/preferences")).body.services).toEqual([8, 337]);
    expect((await me.patch("/me/preferences", { services: [337] })).body.services).toEqual([337]);
    // Other changes leave them alone.
    expect((await me.patch("/me/preferences", { spoilerShield: false })).body.services).toEqual([
      337,
    ]);
    expect((await me.patch("/me/preferences", { services: ["netflix"] })).status).toBe(422);
    expect((await me.patch("/me/preferences", { services: [-1] })).status).toBe(422);
    await core.stop();
  });

  test("the welcome step is remembered once done or skipped, and can be asked for again", async () => {
    const { me, core, tick } = await boot();
    expect((await me.patch("/me/preferences", { onboarded: true })).body.onboarded).toBe(true);
    tick(1000);
    // A second "done" keeps it done; other changes leave it alone.
    expect((await me.patch("/me/preferences", { onboarded: true })).body.onboarded).toBe(true);
    expect((await me.patch("/me/preferences", { spoilerShield: false })).body.onboarded).toBe(true);
    expect((await me.patch("/me/preferences", { onboarded: false })).body.onboarded).toBe(false);
    expect((await me.get("/me/preferences")).body.onboarded).toBe(false);
    await core.stop();
  });
});

describe("derived rows match a rebuild from events (ADR 0004 consistency)", () => {
  test("after a random series of marks, undos and status changes", async () => {
    const { me, now, tick, core } = await boot();
    let seed = 42;
    const rand = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const eps = [E(0, 1), E(1, 1), E(1, 2), E(1, 3), E(2, 1), E(2, 2)];
    const made: string[] = [];
    for (let i = 0; i < 60; i++) {
      tick(Math.floor(rand() * 3 * DAY));
      const roll = rand();
      if (roll < 0.55) {
        const id = uuidv7(now());
        made.push(id);
        const film = rand() < 0.2;
        await mark(
          me,
          [
            {
              id,
              key: film ? "movie:7001" : "tv:9001",
              episodeId: film ? null : (eps[Math.floor(rand() * eps.length)] as number),
              at: rand() < 0.1 ? null : now(),
            },
          ],
          now(),
        );
      } else if (roll < 0.75 && made.length) {
        await me.del("/events", { ids: [made[Math.floor(rand() * made.length)]] });
      } else if (roll < 0.9) {
        const statuses = ["want", "paused", "stopped", null];
        await me.patch("/library/titles/tv:9001", {
          status: statuses[Math.floor(rand() * statuses.length)],
        });
      } else {
        await me.patch("/library/titles/tv:9001", { includeSpecials: rand() < 0.5 });
      }
    }
    const strip = (rows: (typeof userTitles.$inferSelect)[]) =>
      rows
        .map(({ updatedAt: _u, addedAt: _a, seq: _s, ...rest }) => rest)
        .sort((a, b) => a.titleKey.localeCompare(b.titleKey));
    const incremental = strip(core.dbs.appDb.select().from(userTitles).all());
    core.dbs.app.exec(
      "UPDATE user_titles SET status = 'garbage', watched_count = -1, next_episode_id = NULL, viewing_count = -1",
    );
    core.tracking.rebuild();
    expect(strip(core.dbs.appDb.select().from(userTitles).all())).toEqual(incremental);
    await core.stop();
  });
});

describe("review fixes", () => {
  test("an undo that overtakes its own mark sticks: the late create is refused", async () => {
    const { me, now, core } = await boot();
    const id = uuidv7(now());
    expect((await me.del("/events", { ids: [id] })).body.deleted).toEqual([]);
    const late = await mark(me, [{ id, episodeId: E(1, 1) }], now());
    expect(late.body).toMatchObject({ created: [], rejected: [{ id, code: "deleted" }] });
    expect((await me.get("/library/titles/tv:9001")).body.watchedCount).toBe(0);
    await core.stop();
  });

  test("the same ID twice in one batch, even under two titles, is stored once", async () => {
    const { me, now, core } = await boot();
    const id = uuidv7(now());
    const r = await mark(
      me,
      [
        { id, episodeId: E(1, 1) },
        { id, key: "movie:7001", episodeId: null },
      ],
      now(),
    );
    expect(r.body.created).toEqual([id]);
    expect(core.dbs.app.prepare("SELECT count(*) AS n FROM watch_events").get()).toEqual({ n: 1 });
    expect((await me.get("/library/titles/movie:7001")).body.status).toBeNull();
    await core.stop();
  });

  test("sync follows the change order, not the clock: a write with an older time is not missed", async () => {
    const { me, now, tick, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1) }], now());
    const first = (await me.get("/sync")).body;
    // The server clock steps back (NTP correction) before the next write.
    tick(-10 * DAY);
    const id = uuidv7(now());
    await mark(me, [{ id, episodeId: E(1, 2) }], now());
    const next = (await me.get(`/sync?cursor=${first.nextCursor}`)).body;
    expect(next.events.map((e: { id: string }) => e.id)).toEqual([id]);
    await core.stop();
  });

  test("sync carries everything a client needs, preferences included when they change", async () => {
    const { me, now, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1) }], now());
    const first = (await me.get("/sync")).body;
    expect(first.titles[0]).toMatchObject({
      kind: "tv",
      manualStatus: null,
      includeSpecials: false,
      totalCount: 5,
    });
    expect(first.titles[0].lastViewingAt).toBeTruthy();
    expect(first.preferences).toBeNull();
    await me.patch("/me/preferences", { spoilerShield: false });
    const next = (await me.get(`/sync?cursor=${first.nextCursor}`)).body;
    expect(next.preferences).toMatchObject({ spoilerShield: false });
    const quiet = (await me.get(`/sync?cursor=${next.nextCursor}`)).body;
    expect(quiet.preferences).toBeNull();
    await core.stop();
  });

  test("saving unchanged preferences does not rebuild or bump the sync sequence", async () => {
    const { me, core } = await boot();
    await me.patch("/me/preferences", { timezone: "Europe/Brussels" });
    const before = core.dbs.app.prepare("SELECT seq FROM user_preferences").get();
    await me.patch("/me/preferences", { timezone: "Europe/Brussels" });
    expect(core.dbs.app.prepare("SELECT seq FROM user_preferences").get()).toEqual(before);
    await core.stop();
  });

  test("a paused series ends paused when a catch-up dated in the past is entered later", async () => {
    const { me, now, tick, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1) }], now());
    tick(DAY);
    await me.patch("/library/titles/tv:9001", { status: "paused" });
    tick(DAY);
    await mark(me, [{ episodeId: E(1, 2), at: now() - 400 * DAY }], now());
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("watching");
    await core.stop();
  });

  test("the sweep job is scheduled", async () => {
    const { core } = await boot();
    const kinds = core.dbs.catalog
      .prepare("SELECT kind FROM jobs ORDER BY kind")
      .all()
      .map((r) => r.kind);
    expect(kinds).toContain("tracking.sweep");
    await core.stop();
  });
});
