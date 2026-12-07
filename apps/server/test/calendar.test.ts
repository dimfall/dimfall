import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

/** The fake series airs S1E1 2021-01-01, E2 2021-02-01, E3 2021-03-01; S2E1 2022-01-01, E2 2022-02-01. */
const JAN_20_2021 = Date.UTC(2021, 0, 20, 12);
const range = "from=2021-01-25&to=2021-03-31";

async function watching() {
  const t = await boot(JAN_20_2021);
  await mark(t.me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], t.now());
  return t;
}

describe("the agenda", () => {
  test("upcoming episodes of the series I watch, with premiere and finale flags", async () => {
    const { me, core } = await watching();
    const r = await me.get(`/calendar?${range}&filter=all`);
    expect(r.status).toBe(200);
    expect(r.body.entries).toMatchObject([
      {
        kind: "episode",
        titleKey: "tv:9001",
        title: "The Lantern Keepers",
        season: 1,
        number: 2,
        airDate: "2021-02-01",
        premiere: null,
        finale: false,
        watched: false,
      },
      { kind: "episode", season: 1, number: 3, airDate: "2021-03-01", finale: true },
    ]);
    await core.stop();
  });

  test("an exact air time from TVmaze comes along", async () => {
    const { me, core } = await watching();
    core.dbs.catalogDb.$client
      .prepare("update episodes set airstamp = ? where id = ?")
      .run(Date.UTC(2021, 1, 1, 2), E(1, 2));
    const r = await me.get(`/calendar?${range}&filter=all`);
    expect(r.body.entries[0].airstamp).toBe("2021-02-01T02:00:00.000Z");
    expect(r.body.entries[1].airstamp).toBeNull();
    await core.stop();
  });

  test("the filter: watching, or the watchlist", async () => {
    const { me, core } = await boot(JAN_20_2021);
    await me.patch("/library/titles/tv:9001", { status: "want" });
    expect((await me.get(`/calendar?${range}&filter=watchlist`)).body.entries).toHaveLength(2);
    expect((await me.get(`/calendar?${range}&filter=watching`)).body.entries).toEqual([]);
    expect((await me.get(`/calendar?${range}&filter=all`)).body.entries).toHaveLength(2);
    await core.stop();
  });

  test("a film on my watchlist is on its release day", async () => {
    const { me, core } = await boot(Date.UTC(2019, 3, 20));
    await me.patch("/library/titles/movie:7001", { status: "want" });
    const r = await me.get("/calendar?from=2019-04-25&to=2019-05-31&filter=all");
    expect(r.body.entries).toMatchObject([
      { kind: "film", titleKey: "movie:7001", title: "Northbound", airDate: "2019-05-01" },
    ]);
    await core.stop();
  });

  test("only my titles, only the range, and a sane range", async () => {
    const { me, addFriend, core } = await watching();
    const sam = await addFriend("sam");
    expect((await sam.get(`/calendar?${range}&filter=all`)).body.entries).toEqual([]);
    expect(
      (await me.get("/calendar?from=2021-02-05&to=2021-02-20&filter=all")).body.entries,
    ).toEqual([]);
    expect((await me.get("/calendar?from=2021-03-31&to=2021-01-25")).status).toBe(422);
    expect((await me.get("/calendar?from=2021-01-01&to=2022-12-31")).status).toBe(422);
    expect((await me.get("/calendar?from=today&to=tomorrow")).status).toBe(422);
    expect((await me.get("/calendar?from=2021-02-30&to=2021-03-05")).status).toBe(422);
    await core.stop();
  });
});

describe("the calendar feed", () => {
  test("off until turned on; turning on gives a link once, renewing replaces it, off removes it", async () => {
    const { me, core } = await watching();
    expect((await me.get("/calendar/feed")).body).toEqual({ enabled: false, createdAt: null });
    const first = (await me.post("/calendar/feed", {})).body;
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await me.get("/calendar/feed")).body.enabled).toBe(true);
    const renewed = (await me.post("/calendar/feed", {})).body;
    expect(renewed.token).not.toBe(first.token);
    expect((await me.del("/calendar/feed", undefined)).status).toBe(200);
    expect((await me.get("/calendar/feed")).body.enabled).toBe(false);
    await core.stop();
  });

  test("only the hash of the token is stored", async () => {
    const { me, core } = await watching();
    const { token } = (await me.post("/calendar/feed", {})).body;
    const rows = core.dbs.appDb.$client.prepare("select * from calendar_feeds").all();
    expect(JSON.stringify(rows)).not.toContain(token);
    await core.stop();
  });

  test("the feed needs no sign-in, answers with calendar text and follows the spoiler shield", async () => {
    const { me, app, core } = await watching();
    const { token } = (await me.post("/calendar/feed", {})).body;
    const res = await app.request(`/ical/${token}.ics`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/calendar");
    expect(res.headers.get("cache-control")).toContain("private");
    const text = await res.text();
    expect(text.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(text).toContain("SUMMARY:The Lantern Keepers · S1E2\r\n");
    expect(text).not.toContain("Episode 2");
    await me.patch("/me/preferences", { spoilerShield: false });
    expect(await (await app.request(`/ical/${token}.ics`)).text()).toContain(
      "SUMMARY:The Lantern Keepers · S1E2 · Episode 2",
    );
    await core.stop();
  });

  test("the link of a blocked account stops working, and works again when unblocked", async () => {
    const { me, app, core } = await watching();
    const { token } = (await me.post("/calendar/feed", {})).body;
    expect((await app.request(`/ical/${token}.ics`)).status).toBe(200);
    core.dbs.app.exec("UPDATE user SET banned = 1");
    expect((await app.request(`/ical/${token}.ics`)).status).toBe(404);
    core.dbs.app.exec("UPDATE user SET banned = 0");
    expect((await app.request(`/ical/${token}.ics`)).status).toBe(200);
    await core.stop();
  });

  test("a wrong, old or switched-off link is a plain 404", async () => {
    const { me, app, core } = await watching();
    const a = (await me.post("/calendar/feed", {})).body.token;
    const b = (await me.post("/calendar/feed", {})).body.token;
    expect((await app.request(`/ical/${a}.ics`)).status).toBe(404);
    expect((await app.request("/ical/nonsense.ics")).status).toBe(404);
    expect((await app.request(`/ical/${b}`)).status).toBe(404);
    expect((await app.request(`/ical/${b}.ics`)).status).toBe(200);
    await me.del("/calendar/feed", undefined);
    expect((await app.request(`/ical/${b}.ics`)).status).toBe(404);
    await core.stop();
  });

  test("the feed holds the next 90 days only", async () => {
    const { me, app, core } = await boot(Date.UTC(2021, 0, 20, 12));
    await me.patch("/library/titles/tv:9001", { status: "want" });
    const { token } = (await me.post("/calendar/feed", {})).body;
    const text = await (await app.request(`/ical/${token}.ics`)).text();
    expect(text).toContain("UID:episode-900102@dimfall");
    expect(text).toContain("UID:episode-900103@dimfall");
    expect(text).not.toContain("UID:episode-900201@dimfall");
    await core.stop();
  });
});
