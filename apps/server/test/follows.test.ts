import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { browseHandlers } from "./fixtures/tmdb-browse.ts";
import { boot, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers, ...browseHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const DAY = 86_400_000;

/** Ada Vos with one more film: an upcoming one, or one from long ago that TMDB added late. */
function adaWith(extra: { id: number; title: string; date: string; character?: string }[]) {
  return http.get("https://api.themoviedb.org/3/person/1", () =>
    HttpResponse.json({
      id: 1,
      name: "Ada Vos",
      profile_path: "/ada.jpg",
      combined_credits: {
        cast: [
          { id: 7001, media_type: "movie", title: "Northbound", release_date: "2019-05-01" },
          ...extra.map((e) => ({
            id: e.id,
            media_type: "movie",
            title: e.title,
            release_date: e.date,
            character: e.character ?? "Lead",
          })),
        ],
        crew: [],
      },
    }),
  );
}

describe("following people", () => {
  test("follow and unfollow; the list and the state on the person page", async () => {
    const t = await boot();
    expect((await t.me.get("/people/1/follow")).body).toEqual({ following: false });
    const r = await t.me.put("/people/1/follow", {});
    expect(r.body.people).toEqual([
      expect.objectContaining({ id: 1, name: "Ada Vos", profilePath: "/ada.jpg" }),
    ]);
    expect((await t.me.get("/people/1/follow")).body).toEqual({ following: true });
    expect((await t.me.get("/me/following")).body.people).toHaveLength(1);
    expect((await t.me.put("/people/404/follow", {})).status).toBe(404);
    expect((await t.me.del("/people/1/follow", undefined)).body.people).toEqual([]);
    await t.core.stop();
  });

  test("what they had is known; a new film is announced once, an old one or a talk show not", async () => {
    const t = await boot();
    await t.me.put("/people/1/follow", {});
    expect(await t.core.follows.check()).toBe(0);

    server.use(
      adaWith([
        { id: 7101, title: "Eastbound", date: "2027-03-01" },
        { id: 7102, title: "Old Find", date: "1999-01-01" },
        { id: 7103, title: "Awards Night", date: "2026-10-20", character: "Self" },
      ]),
    );
    // The person page is cached for a day.
    t.tick(DAY + 1);
    expect(await t.core.follows.check()).toBe(1);
    const list = (await t.me.get("/notifications")).body.items;
    expect(list).toEqual([
      expect.objectContaining({
        kind: "person_new",
        titleKey: "movie:7101",
        person: { id: 1, name: "Ada Vos" },
      }),
    ]);
    t.tick(DAY + 1);
    expect(await t.core.follows.check()).toBe(0);
    await t.core.stop();
  });
});

describe("the showcase", () => {
  test("four films and four series, in order, on my preferences and my public profile", async () => {
    const t = await boot();
    await mark(t.me, [{ episodeId: null, key: "movie:7001" }], t.now());
    await t.me.get("/titles/tv:9001");
    const r = await t.me.patch("/me/preferences", {
      showcase: { movies: ["movie:7001"], series: ["tv:9001"] },
    });
    expect(r.body.showcase).toEqual({ movies: ["movie:7001"], series: ["tv:9001"] });
    expect(
      (await t.me.patch("/me/preferences", { showcase: { movies: ["tv:9001"], series: [] } }))
        .status,
    ).toBe(422);
    expect(
      (
        await t.me.patch("/me/preferences", {
          showcase: { movies: ["movie:1", "movie:2", "movie:3", "movie:4", "movie:5"], series: [] },
        })
      ).status,
    ).toBe(422);
    const link = (await t.me.post("/links", { kind: "profile" })).body;
    const page = (await t.me.get(`/public/${link.id}`)).body;
    expect(page.profile.showcase.map((x: { key: string }) => x.key)).toEqual([
      "movie:7001",
      "tv:9001",
    ]);
    await t.core.stop();
  });
});
