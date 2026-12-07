import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type T = Awaited<ReturnType<typeof boot>>;
/** A visitor without an account. */
const visit = async (t: T, path: string) => {
  const r = await t.app.request(`/api/v1${path}`);
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
};

describe("public links", () => {
  test("a list by link: anyone can read it, until it is taken back", async () => {
    const t = await boot();
    const list = (await t.me.post("/lists", { name: "Movie night" })).body;
    await t.me.post(`/lists/${list.id}/items`, { titleKey: "movie:7001" });
    const link = (await t.me.post("/links", { kind: "list", target: list.id })).body;
    expect(link.id).toHaveLength(22);
    // Asking again gives the same link.
    expect((await t.me.post("/links", { kind: "list", target: list.id })).body.id).toBe(link.id);

    const seen = await visit(t, `/public/${link.id}`);
    expect(seen.status).toBe(200);
    expect(seen.headers.get("x-robots-tag")).toContain("noindex");
    expect(seen.body).toMatchObject({
      kind: "list",
      by: { name: "Rowan" },
      list: { name: "Movie night", items: [{ key: "movie:7001", title: "Northbound" }] },
    });

    await t.me.del(`/links/${link.id}`, undefined);
    expect((await visit(t, `/public/${link.id}`)).status).toBe(404);
    expect((await visit(t, "/public/not-a-real-link-at-all")).status).toBe(404);
    await t.core.stop();
  });

  test("only my own lists and reviews can be shared, and only I can take a link back", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const list = (await t.me.post("/lists", { name: "Mine" })).body;
    expect((await sam.post("/links", { kind: "list", target: list.id })).status).toBe(404);
    expect((await sam.post("/links", { kind: "review", target: "tv:9001" })).status).toBe(422);
    const link = (await t.me.post("/links", { kind: "list", target: list.id })).body;
    expect((await sam.del(`/links/${link.id}`, undefined)).status).toBe(404);
    expect((await visit(t, `/public/${link.id}`)).status).toBe(200);
    await t.core.stop();
  });

  test("a review by link; made private again, the link stops working", async () => {
    const t = await boot();
    await t.me.patch("/opinions/tv:9001", {
      titleKey: "tv:9001",
      at: new Date().toISOString(),
      rating: 4.5,
      review: { text: "Wonderful", containsSpoilers: false },
    });
    const link = (await t.me.post("/links", { kind: "review", target: "tv:9001" })).body;
    expect((await visit(t, `/public/${link.id}`)).body).toMatchObject({
      kind: "review",
      review: { title: "The Lantern Keepers", rating: 4.5, text: "Wonderful" },
    });
    await t.me.patch("/opinions/tv:9001", {
      titleKey: "tv:9001",
      at: new Date(Date.now() + 1000).toISOString(),
      review: { text: "Wonderful", containsSpoilers: false, visibility: "private" },
    });
    expect((await visit(t, `/public/${link.id}`)).status).toBe(404);
    expect((await t.me.get("/links?kind=review")).body.items).toEqual([]);

    // Taking a link back never shows a review to more people than before: it goes private, and
    // other devices hear of it.
    const again = (await t.me.post("/links", { kind: "review", target: "tv:9001" })).body;
    const row = () =>
      t.core.dbs.app
        .prepare("SELECT review_visibility AS v, seq FROM opinions WHERE target = 'tv:9001'")
        .get() as { v: string; seq: number };
    const before = row().seq;
    expect((await t.me.del(`/links/${again.id}`, undefined)).status).toBeLessThan(300);
    expect(row().v).toBe("private");
    expect(row().seq).toBeGreaterThan(before);
    await t.core.stop();
  });

  test("a profile by link: this year in numbers and what is shared, never the history", async () => {
    const t = await boot();
    await mark(t.me, [{ episodeId: E(1, 1) }, { episodeId: E(1, 2) }], t.now());
    const link = (await t.me.post("/links", { kind: "profile" })).body;
    const v = (await visit(t, `/public/${link.id}`)).body;
    expect(v.kind).toBe("profile");
    expect(v.profile.totals.episodes).toBe(2);
    expect(v.profile.topTitles[0]).toMatchObject({ key: "tv:9001" });
    expect(JSON.stringify(v)).not.toContain("watchedAt");
    await t.core.stop();
  });
});
