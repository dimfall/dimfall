import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

describe("a year in review by public link", () => {
  test("only what the cards show, for the period linked; a bad period is refused", async () => {
    const t = await boot();
    await mark(t.me, [{ episodeId: E(1, 1), at: Date.UTC(2026, 8, 5, 20) }], t.now());
    expect((await t.me.post("/links", { kind: "recap", target: "soon" })).status).toBe(422);
    const link = (await t.me.post("/links", { kind: "recap", target: "2026" })).body;
    expect(link).toMatchObject({ kind: "recap", target: "2026" });
    // The same period gives the same link.
    expect((await t.me.post("/links", { kind: "recap", target: "2026" })).body.id).toBe(link.id);

    const page = (await t.me.get(`/public/${link.id}`)).body;
    expect(page.kind).toBe("recap");
    expect(page.recap.period).toBe("2026");
    expect(page.recap.totals.episodes).toBe(1);
    expect(page.recap.topTitles[0].titleKey).toBe("tv:9001");
    // No day-by-day history on a public page.
    expect(page.recap.perDay).toBeUndefined();
    expect(page.recap.byHour).toBeUndefined();

    const month = (await t.me.post("/links", { kind: "recap", target: "2026-10" })).body;
    expect((await t.me.get(`/public/${month.id}`)).body.recap.totals.episodes).toBe(0);

    await t.me.del(`/links/${link.id}`, undefined);
    expect((await t.me.get(`/public/${link.id}`)).status).toBe(404);
    await t.core.stop();
  });
});

describe("the December reminder", () => {
  test("in December, once, for someone who watched something this year; not before", async () => {
    const t = await boot(Date.UTC(2026, 10, 30, 12));
    await mark(t.me, [{ episodeId: E(1, 1), at: Date.UTC(2026, 8, 5, 20) }], t.now());
    await t.core.notifications.announceYearReviews();
    expect((await t.me.get("/notifications")).body.items).toEqual([]);

    t.tick(2 * 86_400_000);
    await t.core.notifications.announceYearReviews();
    await t.core.notifications.announceYearReviews();
    const items = (await t.me.get("/notifications")).body.items;
    expect(items).toEqual([expect.objectContaining({ kind: "year_review", period: "2026" })]);
    await t.core.stop();
  });
});
