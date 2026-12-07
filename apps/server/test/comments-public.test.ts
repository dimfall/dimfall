import { describe, expect, test } from "vitest";
import {
  EP,
  fillLegal,
  idOf,
  KIM,
  list,
  older,
  post,
  ready,
  signsUp,
  watch,
} from "./comments-helpers.ts";
import { boot, SAM } from "./public-instance.ts";

describe("public episode threads: the switch", () => {
  test("off at launch; only the operator can switch it, and the app learns of it", async () => {
    const t = await boot();
    const op = await t.operatorAuth();
    const sam = await signsUp(t, SAM);
    const info = async () =>
      (await (await t.call("GET", "/api/v1/instance")).json()).publicComments;
    expect(await info()).toBe(false);
    expect(
      (await t.call("GET", `/api/v1/comments/${EP}?scope=public`, undefined, sam)).status,
    ).toBe(404);
    expect((await post(t, sam, "Hello")).status).toBe(404);
    expect(
      (await t.call("PATCH", "/api/v1/comments/settings", { enabled: true }, sam)).status,
    ).toBe(403);
    // The contact point and the terms come first.
    const early = await t.call("PATCH", "/api/v1/comments/settings", { enabled: true }, op);
    expect(early.status).toBe(409);
    expect((await early.json()).code).toBe("legal_incomplete");
    expect(await info()).toBe(false);
    await fillLegal(t, op);
    await t.call("PATCH", "/api/v1/comments/settings", { enabled: true }, op);
    expect(await info()).toBe(true);
    expect((await t.call("GET", "/api/v1/comments/settings", undefined, op)).status).toBe(200);
    await t.call("PATCH", "/api/v1/comments/settings", { enabled: false }, op);
    expect(await info()).toBe(false);
    await t.core.stop();
  });

  test("a self-hosted instance has no public threads at all", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    const op = await t.operatorAuth();
    expect((await t.call("PATCH", "/api/v1/comments/settings", { enabled: true }, op)).status).toBe(
      404,
    );
    expect((await post(t, op, "Hello")).status).toBe(404);
    expect((await (await t.call("GET", "/api/v1/instance")).json()).publicComments).toBe(false);
    await t.core.stop();
  });
});

describe("public episode threads: writing", () => {
  test("the account must be old enough, the episode watched, and there must be no link", async () => {
    const t = await boot();
    const op = await t.operatorAuth();
    const sam = await signsUp(t, SAM);
    await fillLegal(t, op);
    await t.call("PATCH", "/api/v1/comments/settings", { enabled: true }, op);

    expect((await post(t, sam, "Hello")).status).toBe(403); // too new
    older(t, "sam", 8);
    expect((await post(t, sam, "Hello")).status).toBe(403); // not watched
    watch(t, "sam");
    for (const text of ["see https://spam.example", "see www.spam.example"]) {
      const r = await post(t, sam, text);
      expect(r.status).toBe(400);
      expect((await r.json()).code).toBe("no_links");
    }
    expect((await post(t, sam, "Great episode")).status).toBe(201);
    await t.core.stop();
  });

  test("everyone sees it by username, never the display name; friends' threads stay separate", async () => {
    const { t, sam, kim } = await ready();
    await post(t, sam, "Public thought");
    await t.call(
      "POST",
      "/api/v1/comments",
      { titleKey: "tv:9001", target: EP, text: "Friends only" },
      sam,
    );

    const seen = await list(t, kim);
    expect(seen.items.map((i) => i.text)).toEqual(["Public thought"]);
    expect(seen.items[0]?.person).toMatchObject({ name: "sam", username: "sam" });
    expect(JSON.stringify(seen)).not.toContain('Sam"');
    expect((await list(t, kim, "friends")).items).toEqual([]);
    expect((await list(t, sam, "friends")).items.map((i) => i.text)).toEqual(["Friends only"]);
    await t.core.stop();
  });

  test("answers stay in their scope, one level deep, and anyone who watched may answer", async () => {
    const { t, sam, kim } = await ready();
    const root = (await (await post(t, sam, "First")).json()).id as string;
    expect((await post(t, kim, "Agreed", { parentId: root })).status).toBe(201);
    expect((await list(t, sam)).items.map((i) => i.parentId)).toEqual([null, root]);
    // A friends-only answer to a public comment, and the other way round, are refused.
    expect(
      (
        await t.call(
          "POST",
          "/api/v1/comments",
          { titleKey: "tv:9001", target: EP, text: "x", parentId: root },
          kim,
        )
      ).status,
    ).toBe(400);
    await t.core.stop();
  });

  test("ten an hour and three a minute", async () => {
    const { t, sam, kim } = await ready();
    for (let i = 0; i < 3; i++) expect((await post(t, sam, `c${i}`)).status).toBe(201);
    expect((await post(t, sam, "fourth")).status).toBe(429);

    // Kim already wrote ten, a while ago but inside the hour.
    const kimId = idOf(t, "kim");
    for (let i = 0; i < 10; i++) {
      t.core.dbs.app
        .prepare(
          "INSERT INTO comments (id, user_id, scope, title_key, target, text, contains_spoilers, created_at) VALUES (?, ?, 'public', 'tv:9001', ?, 'old', 0, ?)",
        )
        .run(`old-${i}`, kimId, EP, Date.now() - 120_000);
    }
    expect((await post(t, kim, "eleventh")).status).toBe(429);
    await t.core.stop();
  });

  test("erasing still works, and an account's public comments go with it", async () => {
    const { t, sam, kim } = await ready();
    const root = (await (await post(t, sam, "Mine")).json()).id as string;
    await post(t, kim, "Reply", { parentId: root });
    t.core.accounts.eraseNow(idOf(t, "sam"));
    const items = (await list(t, kim)).items;
    expect(items.map((i) => i.text)).toEqual([null, "Reply"]);
    expect(items[0]?.person).toBeNull();
    await t.core.stop();
  });
});

describe("public episode threads: reading", () => {
  test("a person who has not watched it can still read, the shield decides what they see", async () => {
    const { t, sam } = await ready();
    await post(t, sam, "Spoiler ahead");
    const lurker = { ...KIM, name: "Lee", username: "lee", email: "lee@example.test" };
    t.setRemote("203.0.113.77");
    const lee = await signsUp(t, lurker);
    expect((await list(t, lee)).items.map((i) => i.text)).toEqual(["Spoiler ahead"]);
    await t.core.stop();
  });
});
