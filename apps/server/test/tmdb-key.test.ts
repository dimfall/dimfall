import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot } from "./tracking-app.ts";

const GOOD = "a-good-v3-key-0123456789";
let tried: string[] = [];
const server = setupServer(
  ...tmdbHandlers,
  http.get("https://api.themoviedb.org/3/configuration", ({ request }) => {
    const key = new URL(request.url).searchParams.get("api_key") ?? "";
    tried.push(key);
    return key === GOOD
      ? HttpResponse.json({ images: {} })
      : HttpResponse.json({ status_code: 7 }, { status: 401 });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  tried = [];
});
afterAll(() => server.close());

describe("the TMDB key set in the app", () => {
  test("is tried against TMDB first, wins over the environment once kept, and can be removed", async () => {
    const t = await boot();
    // The test instance has TMDB_API_KEY set.
    expect((await t.me.get("/instance/tmdb")).body).toEqual({ source: "environment" });

    const wrong = await t.me.put("/instance/tmdb", { key: "a-mistyped-key-000000000" });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe("tmdb_key_rejected");
    // A key TMDB refuses never replaces the one that works.
    expect((await t.me.get("/instance/tmdb")).body).toEqual({ source: "environment" });

    expect((await t.me.put("/instance/tmdb", { key: GOOD })).body).toEqual({ source: "admin" });
    expect(tried).toEqual(["a-mistyped-key-000000000", GOOD]);
    // Never sent back, and stored encrypted.
    expect(JSON.stringify((await t.me.get("/instance/tmdb")).body)).not.toContain(GOOD);
    const stored = t.core.dbs.app
      .prepare("SELECT value FROM instance_settings WHERE key = 'tmdbCredential'")
      .get() as { value: string };
    expect(stored.value).not.toContain(GOOD);

    expect((await t.me.put("/instance/tmdb", { key: null })).body).toEqual({
      source: "environment",
    });
    await t.core.stop();
  });

  test("only an admin sees or changes it", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    expect((await sam.get("/instance/tmdb")).status).toBe(403);
    expect((await sam.put("/instance/tmdb", { key: GOOD })).status).toBe(403);
    await t.core.stop();
  });

  test("TMDB being down is not mistaken for a wrong key", async () => {
    server.use(
      http.get("https://api.themoviedb.org/3/configuration", () =>
        HttpResponse.json({}, { status: 503 }),
      ),
    );
    const t = await boot();
    const r = await t.me.put("/instance/tmdb", { key: GOOD });
    expect(r.status).toBe(503);
    expect(r.body.code).toBe("tmdb_unreachable");
    await t.core.stop();
  });
});
