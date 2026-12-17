import { importId, uuidv7 } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const at = (m: number, d: number, h = 20) => Date.UTC(2026, m - 1, d, h);

/** Two episodes in September, a film in October, one episode with an unknown date. */
async function seeded() {
  const t = await boot();
  await mark(t.me, [{ episodeId: E(1, 1), at: at(9, 5) }], t.now());
  await mark(t.me, [{ episodeId: E(1, 2), at: at(9, 12) }], t.now());
  await mark(t.me, [{ episodeId: null, key: "movie:7001", at: at(10, 1) }], t.now());
  await mark(t.me, [{ episodeId: E(1, 3), at: null }], t.now());
  return t;
}

describe("imported viewings", () => {
  test("keep their source, and an import ID makes a second import add nothing", async () => {
    const { me, core } = await boot();
    const when = at(9, 5);
    // The same ID an importer would make from a Trakt history entry.
    const id = importId("trakt", "4242", when);
    const event = {
      id,
      titleKey: "tv:9001",
      episodeId: E(1, 1),
      watchedAt: new Date(when).toISOString(),
      precision: "exact",
      source: "import:trakt",
    };
    const first = await me.post("/events", { events: [event] });
    expect(first.body.created).toEqual([id]);
    const again = await me.post("/events", { events: [event] });
    expect(again.body).toMatchObject({ created: [], existing: [id] });

    const diary = (await me.get("/diary")).body;
    expect(diary.items).toHaveLength(1);
    expect(diary.items[0]).toMatchObject({ source: "import:trakt" });
    expect(diary.sources).toEqual(["import:trakt"]);
    expect((await me.get("/diary?source=manual")).body.items).toHaveLength(0);
    await core.stop();
  });

  test("a made-up source is refused", async () => {
    const { me, core } = await boot();
    const r = await me.post("/events", {
      events: [
        {
          id: uuidv7(),
          titleKey: "tv:9001",
          episodeId: E(1, 1),
          watchedAt: null,
          precision: "unknown",
          source: "Totally Legit!",
        },
      ],
    });
    expect(r.status).toBe(422);
    await core.stop();
  });
});

describe("the diary", () => {
  test("every viewing, newest first, unknown dates last, with what the screen needs", async () => {
    const { me, core } = await seeded();
    const r = (await me.get("/diary")).body;
    expect(
      r.items.map((x: { titleKey: string; number?: number }) => [x.titleKey, x.number]),
    ).toEqual([
      ["movie:7001", null],
      ["tv:9001", 2],
      ["tv:9001", 1],
      ["tv:9001", 3],
    ]);
    expect(r.items[0]).toMatchObject({
      kind: "movie",
      title: "Northbound",
      watchedAt: "2026-10-01T20:00:00.000Z",
      precision: "exact",
      source: "manual",
      rating: null,
      reaction: null,
    });
    expect(r.items[1]).toMatchObject({
      kind: "tv",
      title: "The Lantern Keepers",
      season: 1,
      number: 2,
    });
    expect(r.items[3]).toMatchObject({ watchedAt: null, precision: "unknown" });
    await core.stop();
  });

  test("a summary per month, and the viewings without a date counted apart", async () => {
    const { me, core } = await seeded();
    const r = (await me.get("/diary")).body;
    expect(r.months).toEqual([
      { month: "2026-10", episodes: 0, films: 1 },
      { month: "2026-09", episodes: 2, films: 0 },
    ]);
    expect(r.unknownDate).toEqual({ episodes: 1, films: 0 });
    await core.stop();
  });

  test("months follow my time zone", async () => {
    const { me, now, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1), at: Date.UTC(2026, 8, 30, 23, 30) }], now());
    await me.patch("/me/preferences", { timezone: "Europe/Brussels" });
    expect((await me.get("/diary")).body.months).toEqual([
      { month: "2026-10", episodes: 1, films: 0 },
    ]);
    await core.stop();
  });

  test("filtered by kind and by source; the summary follows the filter", async () => {
    const { me, core } = await seeded();
    const films = (await me.get("/diary?kind=movie")).body;
    expect(films.items.map((x: { kind: string }) => x.kind)).toEqual(["movie"]);
    expect(films.months).toEqual([{ month: "2026-10", episodes: 0, films: 1 }]);
    expect((await me.get("/diary?source=jellyfin")).body.items).toEqual([]);
    expect((await me.get("/diary?source=manual")).body.items).toHaveLength(4);
    expect((await me.get("/diary")).body.sources).toEqual(["manual"]);
    await core.stop();
  });

  test("a rating or reaction I gave shows on its row", async () => {
    const { me, now, core } = await seeded();
    const iso = new Date(now()).toISOString();
    await me.patch(`/opinions/episode:${E(1, 1)}`, {
      titleKey: "tv:9001",
      at: iso,
      rating: 4.5,
      reaction: "loved",
    });
    const row = (await me.get("/diary")).body.items.find(
      (x: { number?: number }) => x.number === 1,
    );
    expect(row).toMatchObject({ rating: 4.5, reaction: "loved" });
    await core.stop();
  });

  test("paged: a page, then the rest by the cursor", async () => {
    const { me, core } = await seeded();
    const first = (await me.get("/diary?limit=3")).body;
    expect(first.items).toHaveLength(3);
    expect(first.nextCursor).toBeTruthy();
    const rest = (await me.get(`/diary?limit=3&cursor=${first.nextCursor}`)).body;
    expect(rest.items).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    expect((await me.get("/diary?cursor=junk")).status).toBe(422);
    await core.stop();
  });

  test("a rewatch is its own row, and two marks within six hours are one", async () => {
    const { me, now, core } = await boot();
    await mark(me, [{ episodeId: E(1, 1), at: at(9, 5) }], now());
    await mark(me, [{ episodeId: E(1, 1), at: at(9, 5, 22) }], now());
    await mark(me, [{ episodeId: E(1, 1), at: at(9, 20) }], now());
    const items = (await me.get("/diary")).body.items;
    expect(items).toHaveLength(2);
    expect(items[1].eventIds).toHaveLength(2);
    await core.stop();
  });

  test("only mine", async () => {
    const { me, addFriend, core } = await seeded();
    const sam = await addFriend("sam");
    expect((await sam.get("/diary")).body).toMatchObject({ items: [], months: [], sources: [] });
    expect((await me.get("/diary")).body.items.length).toBeGreaterThan(0);
    await core.stop();
  });
});

describe("changing the date of viewings", () => {
  test("a new day for several viewings at once; the diary and the title follow", async () => {
    const { me, core } = await seeded();
    const items = (await me.get("/diary")).body.items;
    const ids = [items[1], items[2]].flatMap((x: { eventIds: string[] }) => x.eventIds);
    const r = await me.patch("/events", {
      ids,
      watchedAt: "2026-08-15T12:00:00.000Z",
      precision: "day",
    });
    expect(r.status).toBe(200);
    expect(r.body.updated.sort()).toEqual([...ids].sort());
    const after = (await me.get("/diary")).body;
    expect(after.months.map((m: { month: string }) => m.month)).toEqual(["2026-10", "2026-08"]);
    expect(after.items.find((x: { number?: number }) => x.number === 1)).toMatchObject({
      watchedAt: "2026-08-15T12:00:00.000Z",
      precision: "day",
    });
    expect((await me.get("/library/titles/tv:9001")).body.lastViewingAt).toBe(
      "2026-08-15T12:00:00.000Z",
    );
    await core.stop();
  });

  test("I do not remember: the date goes away but the viewing stays", async () => {
    const { me, core } = await seeded();
    const row = (await me.get("/diary")).body.items[1];
    await me.patch("/events", { ids: row.eventIds, watchedAt: null, precision: "unknown" });
    const after = (await me.get("/diary")).body;
    expect(
      after.items.filter((x: { watchedAt: string | null }) => x.watchedAt === null),
    ).toHaveLength(2);
    expect(after.unknownDate.episodes).toBe(2);
    await core.stop();
  });

  test("changes sync like any other edit", async () => {
    const { me, core } = await seeded();
    const first = (await me.get("/sync")).body;
    const row = (await me.get("/diary")).body.items[1];
    await me.patch("/events", {
      ids: row.eventIds,
      watchedAt: "2026-08-15T12:00:00.000Z",
      precision: "day",
    });
    const later = (await me.get(`/sync?cursor=${first.nextCursor}`)).body;
    expect(later.events.map((e: { id: string }) => e.id)).toEqual(row.eventIds);
    expect(later.events[0]).toMatchObject({
      watchedAt: "2026-08-15T12:00:00.000Z",
      precision: "day",
    });
    await core.stop();
  });

  test("the head cursor holds no rows and sees only what changes after it", async () => {
    const { me, core } = await seeded();
    const head = (await me.get("/sync?head=true")).body;
    expect(head).toMatchObject({ events: [], titles: [], opinions: [], more: false });
    expect((await me.get(`/sync?cursor=${head.nextCursor}`)).body.events).toEqual([]);
    const row = (await me.get("/diary")).body.items[1];
    await me.patch("/events", { ids: row.eventIds, watchedAt: null, precision: "unknown" });
    const later = (await me.get(`/sync?cursor=${head.nextCursor}`)).body;
    expect(later.events.map((e: { id: string }) => e.id)).toEqual(row.eventIds);
    await core.stop();
  });

  test("not someone else's, not the future, not a wrong pair of fields", async () => {
    const { me, addFriend, core } = await seeded();
    const sam = await addFriend("sam");
    const row = (await me.get("/diary")).body.items[1];
    const theirs = await sam.patch("/events", {
      ids: row.eventIds,
      watchedAt: "2026-08-15T12:00:00.000Z",
      precision: "day",
    });
    expect(theirs.body.updated).toEqual([]);
    expect((await me.get("/diary")).body.items[1].watchedAt).toBe("2026-09-12T20:00:00.000Z");
    const future = await me.patch("/events", {
      ids: row.eventIds,
      watchedAt: "2027-12-01T12:00:00.000Z",
      precision: "day",
    });
    expect(future.status).toBe(422);
    const wrong = await me.patch("/events", {
      ids: row.eventIds,
      watchedAt: null,
      precision: "day",
    });
    expect(wrong.status).toBe(422);
    const wrong2 = await me.patch("/events", {
      ids: row.eventIds,
      watchedAt: "2026-08-15T12:00:00.000Z",
      precision: "unknown",
    });
    expect(wrong2.status).toBe(422);
    await core.stop();
  });
});
