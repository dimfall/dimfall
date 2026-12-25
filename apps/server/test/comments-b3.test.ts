import { describe, expect, test } from "vitest";
import { EP, idOf, list, older, post, ready, signsUp, type T, watch } from "./comments-helpers.ts";

type Auth = Record<string, string>;

/** Extra people who may report: signed up from their own address, and as old as asked. */
async function reporters(t: T, count: number, ageDays: number) {
  const out: Auth[] = [];
  for (let i = 0; i < count; i++) {
    t.setRemote(`203.0.113.${50 + i + ageDays}`);
    const who = {
      name: `Rep ${ageDays}-${i}`,
      username: `rep${ageDays}x${i}`,
      email: `rep${ageDays}x${i}@example.test`,
      password: "another long one",
    };
    out.push(await signsUp(t, who));
    older(t, who.username, ageDays);
  }
  return out;
}
const report = (t: T, h: Auth, id: string, reason = "spam") =>
  t.call("POST", `/api/v1/comments/${id}/report`, { reason }, h);
const idOfComment = async (t: T, h: Auth, text: string) =>
  (await list(t, h)).items.find((i) => i.text === text)?.id as string;
const act = (t: T, h: Auth, id: string, action: string, extra: Record<string, unknown> = {}) =>
  t.call("POST", `/api/v1/comments/reports/${id}/action`, { action, ...extra }, h);
const row = (t: T, id: string) =>
  t.core.dbs.app
    .prepare("SELECT state, hidden_by, hidden_reason FROM comments WHERE id = ?")
    .get(id) as {
    state: string;
    hidden_by: string | null;
    hidden_reason: string | null;
  };

describe("automatic hiding", () => {
  // Many password hashes: slow on a busy machine.
  test("three reporters whose accounts are a week old hide a comment; newer accounts do not count", {
    timeout: 20_000,
  }, async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Borderline");
    const id = await idOfComment(t, kim, "Borderline");
    const fresh = await reporters(t, 2, 1);
    const old = await reporters(t, 3, 9);

    // Two old and any number of new accounts: not enough.
    for (const h of [...fresh, old[0] as Auth, old[1] as Auth]) await report(t, h, id);
    expect(row(t, id).state).toBe("visible");
    // The third old account tips it.
    await report(t, old[2] as Auth, id);
    expect(row(t, id)).toEqual({ state: "hidden", hidden_by: "auto", hidden_reason: null });
    expect((await list(t, kim)).items).toEqual([]);
    const mine = (await list(t, sam)).items[0];
    expect(mine?.hidden).toEqual({ by: "auto", reason: null });
    // The log has it, with no actor.
    expect(
      t.core.dbs.app.prepare("SELECT actor_id, action, reason FROM moderation_actions").all(),
    ).toEqual([{ actor_id: null, action: "hide", reason: "auto" }]);

    // Dismissing the reports brings it back: nothing was wrong.
    expect((await act(t, op, id, "dismiss")).status).toBe(204);
    expect(row(t, id).state).toBe("visible");
    expect((await list(t, kim)).items.map((i) => i.text)).toEqual(["Borderline"]);
    await t.core.stop();
  });

  test("the operator can confirm an automatic hide, which then counts as theirs", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Rude");
    const id = await idOfComment(t, kim, "Rude");
    for (const h of await reporters(t, 3, 9)) await report(t, h, id, "abuse");
    expect(row(t, id).hidden_by).toBe("auto");
    await act(t, op, id, "hide", { reason: "abuse" });
    expect(row(t, id)).toEqual({ state: "hidden", hidden_by: "moderator", hidden_reason: "abuse" });
    await t.core.stop();
  });
});

describe("blocking someone", () => {
  test("I stop seeing their public comments and they are not told; unblocking brings them back", async () => {
    const { t, sam, kim } = await ready();
    await post(t, sam, "Loud");
    await post(t, kim, "Quiet");
    const samId = idOf(t, "sam");
    const block = (h: Auth, userId: string) =>
      t.call("POST", "/api/v1/comment-blocks", { userId }, h);

    expect((await block(kim, idOf(t, "kim"))).status).toBe(400); // not yourself
    expect((await block(kim, "nobody")).status).toBe(404);
    expect((await block(kim, samId)).status).toBe(204);
    expect((await block(kim, samId)).status).toBe(204); // again: nothing changes

    expect((await list(t, kim)).items.map((i) => i.text)).toEqual(["Quiet"]);
    // Sam sees everything as before, and there is nothing to tell Sam.
    expect((await list(t, sam)).items.map((i) => i.text)).toEqual(["Loud", "Quiet"]);
    const mine = (await (await t.call("GET", "/api/v1/comment-blocks", undefined, kim)).json()) as {
      items: { userId: string; username: string }[];
    };
    expect(mine.items).toEqual([{ userId: samId, username: "sam" }]);
    expect(
      (await (await t.call("GET", "/api/v1/comment-blocks", undefined, sam)).json()).items,
    ).toEqual([]);

    expect((await t.call("DELETE", `/api/v1/comment-blocks/${samId}`, undefined, kim)).status).toBe(
      204,
    );
    expect((await list(t, kim)).items.map((i) => i.text)).toEqual(["Loud", "Quiet"]);
    await t.core.stop();
  });

  test("a blocked person's comment with answers under it stays as an empty place, and cannot be answered", async () => {
    const { t, sam, kim } = await ready();
    const [lee] = await reporters(t, 1, 9);
    watch(t, "rep9x0");
    await post(t, sam, "Root");
    const root = await idOfComment(t, kim, "Root");
    await post(t, lee as Auth, "Lee answers", { parentId: root });
    await t.call("POST", "/api/v1/comment-blocks", { userId: idOf(t, "sam") }, kim);
    const items = (await list(t, kim)).items;
    expect(items.map((i) => i.text)).toEqual([null, "Lee answers"]);
    expect((await post(t, kim, "Hello", { parentId: root })).status).toBe(400);
    await t.core.stop();
  });

  test("blocks go with either account", async () => {
    const { t, kim } = await ready();
    await t.call("POST", "/api/v1/comment-blocks", { userId: idOf(t, "sam") }, kim);
    t.core.accounts.eraseNow(idOf(t, "sam"));
    expect(t.core.dbs.app.prepare("SELECT count(*) AS n FROM comment_blocks").get()).toEqual({
      n: 0,
    });
    await t.core.stop();
  });
});

describe("a ban from writing public comments", () => {
  test("for a number of days, or without end; friends comments are not affected; lifting restores it", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Bad one");
    const id = await idOfComment(t, kim, "Bad one");
    await t.call("POST", `/api/v1/comments/${id}/report`, { reason: "abuse" }, kim);

    expect((await act(t, op, id, "ban", { reason: "abuse" })).status).toBe(204);
    const refused = await post(t, sam, "Again");
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe("banned");
    // Writing to friends still works, and the old comment stays (hide it separately).
    expect(
      (
        await t.call(
          "POST",
          "/api/v1/comments",
          { titleKey: "tv:9001", target: EP, text: "Friends" },
          sam,
        )
      ).status,
    ).toBe(201);
    expect((await list(t, kim)).items.map((i) => i.text)).toEqual(["Bad one"]);

    const bans = (await (await t.call("GET", "/api/v1/comments/bans", undefined, op)).json()) as {
      items: { username: string; until: string | null; reason: string }[];
    };
    expect(bans.items).toEqual([
      { userId: idOf(t, "sam"), username: "sam", until: null, reason: "abuse" },
    ]);

    expect(
      (await t.call("POST", `/api/v1/comments/bans/${idOf(t, "sam")}/lift`, undefined, op)).status,
    ).toBe(204);
    expect((await post(t, sam, "Back")).status).toBe(201);
    expect(
      (await t.call("POST", `/api/v1/comments/bans/${idOf(t, "sam")}/lift`, undefined, op)).status,
    ).toBe(404);
    expect(
      t.core.dbs.app.prepare("SELECT action FROM moderation_actions ORDER BY at").all(),
    ).toEqual([{ action: "comment_ban" }, { action: "lift_ban" }]);
    await t.core.stop();
  });

  test("a ban with days ends by itself; the author is told, with the days", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Meh");
    const id = await idOfComment(t, kim, "Meh");
    await act(t, op, id, "ban", { reason: "spam", days: 7 });
    expect((await post(t, sam, "x")).status).toBe(403);
    const note = (
      (await (await t.call("GET", "/api/v1/notifications", undefined, sam)).json()) as {
        items: { kind: string; moderation: { action: string; days: number | null } | null }[];
      }
    ).items.find((n) => n.kind === "comment_moderated");
    expect(note?.moderation).toMatchObject({ action: "ban", days: 7 });
    // Time passes: the ban is over.
    t.core.dbs.app.prepare("UPDATE comment_bans SET until = ?").run(Date.now() - 1000);
    expect((await post(t, sam, "Back again")).status).toBe(201);
    expect(
      (
        (await (await t.call("GET", "/api/v1/comments/bans", undefined, op)).json()) as {
          items: unknown[];
        }
      ).items,
    ).toEqual([]);
    await t.core.stop();
  });

  test("only the operator bans or lifts, and a ban goes with the account", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "x");
    const id = await idOfComment(t, kim, "x");
    expect((await act(t, kim, id, "ban", { reason: "spam" })).status).toBe(403);
    expect((await act(t, op, id, "ban")).status).toBe(422); // a reason is needed
    await act(t, op, id, "ban", { reason: "spam" });
    expect(
      (await t.call("POST", `/api/v1/comments/bans/${idOf(t, "sam")}/lift`, undefined, kim)).status,
    ).toBe(403);
    t.core.accounts.eraseNow(idOf(t, "sam"));
    expect(t.core.dbs.app.prepare("SELECT count(*) AS n FROM comment_bans").get()).toEqual({
      n: 0,
    });
    await t.core.stop();
  });
});
