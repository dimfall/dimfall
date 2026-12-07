import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type T = Awaited<ReturnType<typeof boot>>;
const EP = "episode:5001";
const write = (api: T["me"], text: string, extra: Record<string, unknown> = {}) =>
  api.post("/comments", { titleKey: "tv:9001", target: EP, text, ...extra });
const texts = async (api: T["me"], target = EP) =>
  ((await api.get(`/comments/${target}`)).body.items as { text: string | null }[]).map(
    (i) => i.text,
  );
const userId = (t: T, username: string) =>
  (t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as { id: string })
    .id;

describe("comments among friends", () => {
  test("I see mine and my friends'; someone who is not my friend stays out of it", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const kim = await t.addFriend("kim");
    // Connected by default: all three see each other. Then only Rowan and Sam are friends.
    await t.me.patch("/friends/settings", { everyoneConnected: false });
    await sam.post("/friends/requests", { username: "rowan" });
    await t.me.post(`/friends/${userId(t, "sam")}/accept`, {});

    await write(t.me, "Rowan on it");
    await write(sam, "Sam on it");
    await write(kim, "Kim on it");
    expect(await texts(t.me)).toEqual(["Rowan on it", "Sam on it"]);
    expect(await texts(sam)).toEqual(["Rowan on it", "Sam on it"]);
    expect(await texts(kim)).toEqual(["Kim on it"]);
    // Other targets are separate threads.
    expect(await texts(t.me, "episode:5002")).toEqual([]);

    // Sam answers Kim (Sam's friend, not mine): I see Sam's answer under an empty place.
    await kim.post("/friends/requests", { username: "sam" });
    await sam.post(`/friends/${userId(t, "kim")}/accept`, {});
    const kims = (
      (await kim.get(`/comments/${EP}`)).body.items as { id: string; text: string }[]
    ).find((i) => i.text === "Kim on it");
    await write(sam, "Sam to Kim", { parentId: kims?.id });
    const mine = (await t.me.get(`/comments/${EP}`)).body.items as {
      id: string;
      text: string | null;
      person: unknown;
      parentId: string | null;
    }[];
    const place = mine.find((i) => i.id === kims?.id);
    expect(place).toMatchObject({ text: null, person: null });
    expect(mine.find((i) => i.text === "Sam to Kim")?.parentId).toBe(kims?.id);
    await t.core.stop();
  });

  test("replies go one level deep, on the same thing, to a comment I may see", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const root = (await write(t.me, "First")).body.id as string;
    const reply = await write(sam, "Agreed", { parentId: root });
    expect(reply.status).toBe(201);
    const items = (await t.me.get(`/comments/${EP}`)).body.items;
    expect(items.find((i: { text: string }) => i.text === "Agreed").parentId).toBe(root);
    // A reply to a reply, another thread, and an unknown comment are all refused.
    expect((await write(t.me, "Deeper", { parentId: reply.body.id })).status).toBe(400);
    expect(
      (
        await t.me.post("/comments", {
          titleKey: "tv:9001",
          target: "episode:5002",
          text: "Elsewhere",
          parentId: root,
        })
      ).status,
    ).toBe(400);
    expect((await write(t.me, "Lost", { parentId: "nope" })).status).toBe(400);
    await t.core.stop();
  });

  test("only things that can be commented on, with text, and not too many an hour", async () => {
    const t = await boot();
    expect((await write(t.me, "   ")).status).toBe(422);
    expect(
      (await t.me.post("/comments", { titleKey: "movie:603", target: EP, text: "x" })).status,
    ).toBe(400);
    expect(
      (await t.me.post("/comments", { titleKey: "tv:9001", target: "tv:1", text: "x" })).status,
    ).toBe(400);
    expect(
      (await t.me.post("/comments", { titleKey: "movie:603", target: "movie:603", text: "A film" }))
        .status,
    ).toBe(201);
    for (let i = 0; i < 29; i++) expect((await write(t.me, `c${i}`)).status).toBe(201);
    expect((await write(t.me, "one too many")).status).toBe(429);
    t.tick(3_600_001);
    expect((await write(t.me, "an hour later")).status).toBe(201);
    await t.core.stop();
  });
});

describe("erasing comments", () => {
  test("gone without replies; an empty place with them; the last reply takes it along", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const alone = (await write(t.me, "Alone")).body.id as string;
    const root = (await write(t.me, "Root")).body.id as string;
    const reply = (await write(sam, "Reply", { parentId: root })).body.id as string;

    // Only my own can be erased.
    expect((await sam.del(`/comments/${root}`, undefined)).status).toBe(404);
    expect((await t.me.del(`/comments/${alone}`, undefined)).status).toBe(204);
    expect(await texts(t.me)).toEqual(["Root", "Reply"]);

    expect((await t.me.del(`/comments/${root}`, undefined)).status).toBe(204);
    const items = (await sam.get(`/comments/${EP}`)).body.items;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ removed: true, text: null, person: null, mine: false });
    expect(items[1]).toMatchObject({ text: "Reply", parentId: items[0].id });
    // The text and the author are really gone from the database, not just hidden.
    expect(
      t.core.dbs.app.prepare("SELECT user_id, text FROM comments WHERE id = ?").get(root) as {
        user_id: string | null;
        text: string;
      },
    ).toEqual({ user_id: null, text: "" });

    expect((await sam.del(`/comments/${reply}`, undefined)).status).toBe(204);
    expect(await texts(t.me)).toEqual([]);
    expect(t.core.dbs.app.prepare("SELECT count(*) AS n FROM comments").get()).toEqual({ n: 0 });
    await t.core.stop();
  });

  test("deleting an account erases its comments, and keeps empty places for replies", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = userId(t, "sam");
    const root = (await write(sam, "Sam's thought")).body.id as string;
    await write(t.me, "Rowan answers", { parentId: root });
    await write(sam, "Sam alone");

    t.core.accounts.eraseNow(samId);
    expect(await texts(t.me)).toEqual([null, "Rowan answers"]);
    const rows = t.core.dbs.app
      .prepare("SELECT user_id, text, removed_at FROM comments ORDER BY created_at")
      .all() as { user_id: string | null; text: string; removed_at: number | null }[];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ user_id: null, text: "" });
    expect(rows[0]?.removed_at).not.toBeNull();
    expect(rows.some((r) => r.text.includes("Sam"))).toBe(false);
    await t.core.stop();
  });

  test("the export holds my comments and nobody else's", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    await write(t.me, "Mine");
    await write(sam, "Theirs");
    const doc = t.core.accounts.exportFor(userId(t, "rowan")) as { comments: { text: string }[] };
    expect(doc.comments.map((c) => c.text)).toEqual(["Mine"]);
    await t.core.stop();
  });
});
