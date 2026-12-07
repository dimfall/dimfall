import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const at = (ms: number) => new Date(ms).toISOString();

describe("ratings, reactions and reviews", () => {
  test("rate a season and react to an episode; the title state carries them", async () => {
    const { me, now, core } = await boot();
    const season = await me.patch("/opinions/season:9001:1", {
      titleKey: "tv:9001",
      at: at(now()),
      rating: 4.5,
    });
    expect(season.status).toBe(200);
    expect(season.body).toMatchObject({ target: "season:9001:1", rating: 4.5, reaction: null });
    await me.patch(`/opinions/episode:${E(1, 2)}`, {
      titleKey: "tv:9001",
      at: at(now()),
      reaction: "shocked",
    });
    const state = (await me.get("/library/titles/tv:9001")).body;
    expect(state.opinions["season:9001:1"]).toMatchObject({ rating: 4.5 });
    expect(state.opinions[`episode:${E(1, 2)}`]).toMatchObject({ reaction: "shocked" });
    await core.stop();
  });

  test("a film takes a rating, a reaction and a private review in one go", async () => {
    const { me, now, core } = await boot();
    const r = await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now()),
      rating: 3,
      reaction: "loved",
      review: { text: "  Long, and worth it.  ", containsSpoilers: false },
    });
    expect(r.body).toMatchObject({
      rating: 3,
      reaction: "loved",
      review: { text: "Long, and worth it.", containsSpoilers: false, visibility: "private" },
    });
    await core.stop();
  });

  test("null clears a field and leaves the others", async () => {
    const { me, now, tick, core } = await boot();
    await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now()),
      rating: 3,
      reaction: "funny",
    });
    tick(1000);
    const r = await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now()),
      rating: null,
    });
    expect(r.body).toMatchObject({ rating: null, reaction: "funny" });
    await core.stop();
  });

  test("an older change that arrives late (offline) does not overwrite a newer one", async () => {
    const { me, now, tick, core } = await boot();
    const early = now();
    tick(60_000);
    await me.patch("/opinions/movie:7001", { titleKey: "movie:7001", at: at(now()), rating: 5 });
    const late = await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(early),
      rating: 1,
      reaction: "boring",
    });
    // The rating keeps the newer 5; the reaction had no newer change, so it applies.
    expect(late.body).toMatchObject({ rating: 5, reaction: "boring" });
    await core.stop();
  });

  test("what does not fit is refused", async () => {
    const { me, now, core } = await boot();
    const t = at(now());
    const cases: [string, Record<string, unknown>, number, string?][] = [
      ["tv:9001", { titleKey: "tv:9001", at: t, reaction: "sad" }, 422, "field_not_allowed"],
      ["season:9001:1", { titleKey: "tv:9001", at: t, reaction: "sad" }, 422, "field_not_allowed"],
      ["movie:7001", { titleKey: "movie:7001", at: t, rating: 4.25 }, 422],
      ["movie:7001", { titleKey: "movie:7001", at: t, reaction: "meh" }, 422],
      [
        "movie:7001",
        { titleKey: "movie:7001", at: t, review: { text: " ", containsSpoilers: false } },
        422,
      ],
      ["movie:7001", { titleKey: "tv:9001", at: t, rating: 3 }, 422, "target_mismatch"],
      ["season:9001:9", { titleKey: "tv:9001", at: t, rating: 3 }, 404, "target_not_found"],
      [`episode:${E(1, 1)}`, { titleKey: "movie:7001", at: t, rating: 3 }, 422, "target_mismatch"],
      ["episode:123", { titleKey: "tv:9001", at: t, rating: 3 }, 404, "target_not_found"],
      ["movie:7001", { titleKey: "movie:7001", at: t }, 422],
    ];
    for (const [target, body, status, code] of cases) {
      const r = await me.patch(`/opinions/${target}`, body);
      expect(r.status, `${target} ${JSON.stringify(body)}`).toBe(status);
      if (code) expect(r.body.code).toBe(code);
    }
    await core.stop();
  });

  test("they sync as one stream, clears included, and stay with their owner", async () => {
    const { me, now, tick, addFriend, core } = await boot();
    const sam = await addFriend("sam");
    await me.patch("/opinions/movie:7001", { titleKey: "movie:7001", at: at(now()), rating: 4 });
    const first = (await me.get("/sync")).body;
    expect(first.opinions).toMatchObject([
      { target: "movie:7001", titleKey: "movie:7001", rating: 4 },
    ]);
    const quiet = (await me.get(`/sync?cursor=${first.nextCursor}`)).body;
    expect(quiet.opinions).toEqual([]);
    tick(1000);
    await me.patch("/opinions/movie:7001", { titleKey: "movie:7001", at: at(now()), rating: null });
    const later = (await me.get(`/sync?cursor=${quiet.nextCursor}`)).body;
    expect(later.opinions).toMatchObject([{ target: "movie:7001", rating: null }]);

    expect((await sam.get("/sync")).body.opinions).toEqual([]);
    expect((await sam.get("/library/titles/movie:7001")).body.opinions).toEqual({});
    await core.stop();
  });

  test("a sync cursor from before opinions existed still works", async () => {
    const { me, core } = await boot();
    const { encodeCursor } = await import("@dimfall/core");
    const old = encodeCursor({ e: 0, u: 0, p: 0 });
    expect((await me.get(`/sync?cursor=${old}`)).status).toBe(200);
    await core.stop();
  });

  test("a device clock that runs hours ahead cannot hold a field: its offset is taken out", async () => {
    const { me, now, tick, core } = await boot();
    const h = 3_600_000;
    // A phone ten hours fast rates the film, and sends it right away.
    await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now() + 10 * h),
      sentAt: at(now() + 10 * h),
      rating: 2,
    });
    tick(60_000);
    // A minute later a correct device changes it, and wins.
    const r = await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now()),
      sentAt: at(now()),
      rating: 4,
    });
    expect(r.body.rating).toBe(4);
    // Without a send time the server still never stores a time after its own now.
    tick(60_000);
    await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now() + 5 * h),
      rating: 1,
    });
    tick(60_000);
    const fixed = await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now()),
      rating: 3,
    });
    expect(fixed.body.rating).toBe(3);
    await core.stop();
  });

  test("an episode opinion keeps the numbers the episode had", async () => {
    const { me, now, core } = await boot();
    await me.patch(`/opinions/episode:${E(1, 2)}`, {
      titleKey: "tv:9001",
      at: at(now()),
      reaction: "sad",
    });
    const row = core.dbs.appDb.$client
      .prepare("select season, episode_number from opinions where target = ?")
      .get(`episode:${E(1, 2)}`);
    expect(row).toEqual({ season: 1, episode_number: 2 });
    await core.stop();
  });

  test("an old sync cursor gets the opinions it has not seen", async () => {
    const { me, now, core } = await boot();
    const { encodeCursor } = await import("@dimfall/core");
    await me.patch("/opinions/movie:7001", { titleKey: "movie:7001", at: at(now()), rating: 4 });
    const full = (await me.get("/sync")).body;
    const { e, u, p } = JSON.parse(Buffer.from(full.nextCursor, "base64url").toString());
    const old = encodeCursor({ e, u, p });
    expect((await me.get(`/sync?cursor=${old}`)).body.opinions).toMatchObject([
      { target: "movie:7001" },
    ]);
    await core.stop();
  });
});

describe("character of the episode", () => {
  test("a vote names someone in the cast; the split shows once I voted, as counts only", async () => {
    const { me, addFriend, now, tick, core } = await boot();
    const robin = await addFriend("robin");
    const sam = await addFriend("sam");
    const ep = E(1, 2);
    const vote = (who: typeof me, character: number | null) =>
      who.patch(`/opinions/episode:${ep}`, { titleKey: "tv:9001", at: at(now()), character });

    // Someone not in the series' cast, and a vote on a film, are refused.
    expect((await vote(me, 999)).status).toBe(422);
    const film = await me.patch("/opinions/movie:7001", {
      titleKey: "movie:7001",
      at: at(now()),
      character: 1,
    });
    expect(film.status).toBe(422);

    expect((await vote(robin, 1)).body).toMatchObject({ character: 1, reaction: null });
    await vote(sam, 2);
    // Before I vote: how many voted, not for whom.
    const before = await me.get(`/episodes/${ep}/character-votes`);
    expect(before.body).toEqual({ mine: null, total: 2, votes: [] });

    await vote(me, 1);
    const after = await me.get(`/episodes/${ep}/character-votes`);
    expect(after.body).toEqual({
      mine: 1,
      total: 3,
      votes: [
        { personId: 1, votes: 2 },
        { personId: 2, votes: 1 },
      ],
    });
    // My vote is part of the title state, so the sheet and other devices know it.
    const state = (await me.get("/library/titles/tv:9001")).body;
    expect(state.opinions[`episode:${ep}`]).toMatchObject({ character: 1 });

    // Taking it back removes it from the count.
    tick(1000);
    await vote(me, null);
    expect((await me.get(`/episodes/${ep}/character-votes`)).body).toEqual({
      mine: null,
      total: 2,
      votes: [],
    });
    await core.stop();
  });
});
