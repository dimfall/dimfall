import { uuidv7 } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { MAX_PENDING_TOGETHER, MAX_TOGETHER_PER_HOUR } from "../src/social/social.ts";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const idOf = (t: Awaited<ReturnType<typeof boot>>, username: string) =>
  (
    t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as {
      id: string;
    }
  ).id;

const requests = (t: Awaited<ReturnType<typeof boot>>) =>
  t.core.dbs.app
    .prepare("SELECT title_key AS titleKey, episode_id AS episodeId FROM together_requests")
    .all() as { titleKey: string; episodeId: number | null }[];

test("a resent event ID shares what is stored, not what the request now claims", async () => {
  const t = await boot();
  await t.addFriend("sam");
  const sam = idOf(t, "sam");
  const id = uuidv7(t.now());
  const at = new Date(t.now()).toISOString();
  const event = { id, titleKey: "tv:9001", episodeId: E(1, 1), watchedAt: at, precision: "exact" };
  await t.me.post("/events", { events: [event] });
  // Same ID again, now claiming another title, with a friend to ask.
  const res = await t.me.post("/events", {
    events: [{ ...event, titleKey: "movie:7001", episodeId: null }],
    with: [sam],
  });
  expect(res.body.existing).toEqual([id]);
  expect(requests(t)).toEqual([{ titleKey: "tv:9001", episodeId: E(1, 1) }]);
  await t.core.stop();
});

test("watched-together requests stop at the caps; the viewing is saved anyway", async () => {
  const t = await boot();
  await t.addFriend("sam");
  const sam = idOf(t, "sam");
  const now = t.now();
  const insert = t.core.dbs.app.prepare(
    "INSERT INTO together_requests (id, from_user, to_user, source_event_id, title_key, episode_id, watched_at, precision, status, created_at) VALUES (?, ?, ?, ?, 'tv:1', 1, NULL, 'unknown', 'pending', ?)",
  );
  const me = idOf(t, "rowan");
  for (let i = 0; i < MAX_PENDING_TOGETHER; i++) {
    insert.run(`r${i}`, me, sam, `s${i}`, now - 7_200_000);
  }
  const id = uuidv7(now);
  const res = await t.me.post("/events", {
    events: [
      {
        id,
        titleKey: "tv:9001",
        episodeId: E(1, 1),
        watchedAt: new Date(now).toISOString(),
        precision: "exact",
      },
    ],
    with: [sam],
  });
  expect(res.body.created).toEqual([id]);
  expect(requests(t)).toHaveLength(MAX_PENDING_TOGETHER);

  // Answered requests free the pending cap, but the hourly one counts what was made.
  t.core.dbs.app.exec("UPDATE together_requests SET status = 'declined'");
  for (let i = 0; i < MAX_TOGETHER_PER_HOUR; i++) {
    insert.run(`h${i}`, me, sam, `hs${i}`, now - 60_000);
  }
  t.core.dbs.app.exec("UPDATE together_requests SET status = 'declined'");
  const id2 = uuidv7(now + 1);
  const res2 = await t.me.post("/events", {
    events: [
      {
        id: id2,
        titleKey: "tv:9001",
        episodeId: E(1, 2),
        watchedAt: new Date(now).toISOString(),
        precision: "exact",
      },
    ],
    with: [sam],
  });
  expect(res2.body.created).toEqual([id2]);
  expect(requests(t)).toHaveLength(MAX_PENDING_TOGETHER + MAX_TOGETHER_PER_HOUR);
  await t.core.stop();
});

test("comments of people I cannot see do not crowd mine out of the first 500", async () => {
  const t = await boot();
  const kim = await t.addFriend("kim");
  await t.me.patch("/friends/settings", { everyoneConnected: false });
  const target = "episode:5001";
  const insert = t.core.dbs.app.prepare(
    "INSERT INTO comments (id, user_id, scope, title_key, target, text, contains_spoilers, created_at) VALUES (?, ?, 'friends', 'tv:9001', ?, ?, 0, ?)",
  );
  for (let i = 0; i < 600; i++) insert.run(`k${i}`, idOf(t, "kim"), target, `Kim ${i}`, 1000 + i);
  await t.me.post("/comments", { titleKey: "tv:9001", target, text: "Rowan here" });
  const mine = (await t.me.get(`/comments/${target}`)).body.items as { text: string | null }[];
  expect(mine.map((i) => i.text)).toEqual(["Rowan here"]);
  expect(((await kim.get(`/comments/${target}`)).body.items as unknown[]).length).toBe(500);
  await t.core.stop();
});
