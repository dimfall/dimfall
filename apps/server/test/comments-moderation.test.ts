import { describe, expect, test } from "vitest";
import { EP, idOf, list, post, ready, type T } from "./comments-helpers.ts";

type Auth = Record<string, string>;

const report = (t: T, h: Auth, id: string, reason = "spam", note?: string) =>
  t.call("POST", `/api/v1/comments/${id}/report`, { reason, ...(note ? { note } : {}) }, h);
const queue = async (t: T, h: Auth) =>
  (await (await t.call("GET", "/api/v1/comments/reports", undefined, h)).json()) as {
    open: number;
    items: {
      commentId: string;
      text: string;
      reports: number;
      reasons: { reason: string; count: number }[];
      notes: string[];
      author: { username: string } | null;
      context: { parent: { text: string | null } | null; replies: { text: string | null }[] };
    }[];
  };
const act = (t: T, h: Auth, id: string, action: string, reason?: string) =>
  t.call(
    "POST",
    `/api/v1/comments/reports/${id}/action`,
    { action, ...(reason ? { reason } : {}) },
    h,
  );
const notices = async (t: T, h: Auth) =>
  (
    (await (await t.call("GET", "/api/v1/notifications", undefined, h)).json()) as {
      items: { kind: string; moderation: { action: string; reason: string } | null }[];
    }
  ).items.filter((n) => n.kind === "comment_moderated");
const idOfComment = async (t: T, h: Auth, text: string) =>
  (await list(t, h)).items.find((i) => i.text === text)?.id as string;
const log = (t: T) =>
  t.core.dbs.app
    .prepare("SELECT action, reason, user_id FROM moderation_actions ORDER BY at")
    .all() as {
    action: string;
    reason: string | null;
    user_id: string | null;
  }[];

describe("reporting a public comment", () => {
  test("silent, once per person, never your own, and not at all while public comments are off", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Rude thing");
    const id = await idOfComment(t, kim, "Rude thing");

    expect((await report(t, kim, id, "abuse", "  Insulting  ")).status).toBe(204);
    // Again: the same answer, and still one report.
    expect((await report(t, kim, id, "spam")).status).toBe(204);
    expect((await report(t, sam, id)).status).toBe(404); // my own
    expect((await report(t, kim, "nope")).status).toBe(404);
    const q = await queue(t, op);
    expect(q.items[0]).toMatchObject({ reports: 1, notes: ["Insulting"] });
    expect(q.items[0]?.reasons).toEqual([{ reason: "abuse", count: 1 }]);

    await t.call("PATCH", "/api/v1/comments/settings", { enabled: false }, op);
    expect((await report(t, kim, id)).status).toBe(404);
    await t.core.stop();
  });

  test("friends comments cannot be reported, and a reply to a reported comment shows in the queue", async () => {
    const { t, op, sam, kim } = await ready();
    const friends = await t.call(
      "POST",
      "/api/v1/comments",
      { titleKey: "tv:9001", target: EP, text: "Private" },
      sam,
    );
    expect((await report(t, kim, (await friends.json()).id)).status).toBe(404);

    await post(t, sam, "Root");
    const root = await idOfComment(t, kim, "Root");
    await post(t, kim, "An answer", { parentId: root });
    await report(t, kim, root, "other");
    const item = (await queue(t, op)).items[0];
    expect(item?.context.replies.map((r) => r.text)).toEqual(["An answer"]);
    await t.core.stop();
  });

  test("the queue is for the operator only, oldest first", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "First");
    await post(t, sam, "Second");
    await report(t, kim, await idOfComment(t, kim, "Second"));
    t.core.dbs.app.prepare("UPDATE comment_reports SET created_at = created_at - 1000").run();
    await report(t, kim, await idOfComment(t, kim, "First"));
    expect((await t.call("GET", "/api/v1/comments/reports", undefined, kim)).status).toBe(403);
    expect((await queue(t, op)).items.map((i) => i.text)).toEqual(["Second", "First"]);
    await t.core.stop();
  });
});

describe("the operator's decisions", () => {
  test("hide: others no longer see it, its author does, with the reason and a notice; restore brings it back", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Borderline");
    const id = await idOfComment(t, kim, "Borderline");
    await report(t, kim, id, "abuse");

    expect((await act(t, op, id, "hide")).status).toBe(422); // a reason is needed
    expect((await act(t, op, id, "hide", "abuse")).status).toBe(204);
    expect((await list(t, kim)).items).toEqual([]);
    const mine = (await list(t, sam)).items[0] as {
      text: string;
      hidden: { by: string; reason: string };
    };
    expect(mine).toMatchObject({
      text: "Borderline",
      hidden: { by: "moderator", reason: "abuse" },
    });
    expect(await notices(t, sam)).toEqual([
      expect.objectContaining({ moderation: { action: "hide", reason: "abuse", days: null } }),
    ]);
    expect((await queue(t, op)).open).toBe(0);
    // A hidden comment cannot be answered.
    expect((await post(t, kim, "Hello?", { parentId: id })).status).toBe(400);

    await act(t, op, id, "restore");
    expect((await list(t, kim)).items.map((i) => i.text)).toEqual(["Borderline"]);
    expect((await list(t, sam)).items[0]?.hidden).toBeNull();
    await t.core.stop();
  });

  test("a hidden comment with answers stays for others as an empty place", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Root");
    const root = await idOfComment(t, kim, "Root");
    await post(t, kim, "Answer", { parentId: root });
    await act(t, op, root, "hide", "spam");
    const seen = (await list(t, kim)).items;
    expect(seen.map((i) => i.text)).toEqual([null, "Answer"]);
    expect(seen[0]).toMatchObject({ removed: true, person: null });
    await t.core.stop();
  });

  test("remove: the author is told first, the text is erased, and an empty place stays if answered", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Alone");
    await post(t, sam, "Answered");
    const alone = await idOfComment(t, kim, "Alone");
    const answered = await idOfComment(t, kim, "Answered");
    await post(t, kim, "Reply", { parentId: answered });

    await act(t, op, alone, "remove", "illegal");
    await act(t, op, answered, "remove", "other");
    expect(await notices(t, sam)).toHaveLength(2);
    expect((await list(t, kim)).items.map((i) => i.text)).toEqual([null, "Reply"]);
    const db = t.core.dbs.app;
    expect(db.prepare("SELECT count(*) AS n FROM comments WHERE text = 'Alone'").get()).toEqual({
      n: 0,
    });
    expect(db.prepare("SELECT user_id, text FROM comments WHERE id = ?").get(answered)).toEqual({
      user_id: null,
      text: "",
    });
    await t.core.stop();
  });

  test("the author also gets the reason by e-mail, with a way to object; nothing for dismiss or restore", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Dubious");
    const id = await idOfComment(t, kim, "Dubious");
    const before = t.sent.length;
    await act(t, op, id, "dismiss");
    await act(t, op, id, "hide", "spam");
    await act(t, op, id, "restore");
    const mails = t.sent.slice(before).filter((m) => m.to === "sam@example.test");
    expect(mails).toHaveLength(1);
    expect(mails[0]?.subject).toMatch(/About your comment/);
    expect(mails[0]?.text).toContain("hid your comment");
    expect(mails[0]?.text).toContain("Reason: spam");
    expect(mails[0]?.text).toContain("help@dimfall.example");
    expect(mails[0]?.text).not.toContain("Dubious");
    await t.core.stop();
  });

  test("warn tells the author and changes nothing; dismiss closes the reports", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Meh");
    const id = await idOfComment(t, kim, "Meh");
    await report(t, kim, id, "spoiler");
    await act(t, op, id, "warn", "spoiler");
    expect((await list(t, kim)).items.map((i) => i.text)).toEqual(["Meh"]);
    expect(await notices(t, sam)).toEqual([
      expect.objectContaining({ moderation: { action: "warn", reason: "spoiler", days: null } }),
    ]);
    expect((await queue(t, op)).open).toBe(0);

    await post(t, sam, "Fine");
    const fine = await idOfComment(t, kim, "Fine");
    await report(t, kim, fine);
    await act(t, op, fine, "dismiss");
    expect((await queue(t, op)).open).toBe(0);
    expect(await notices(t, sam)).toHaveLength(1);
    await t.core.stop();
  });

  test("every action is logged as codes: no comment text, and the author's ID goes with the account", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Secret words");
    const id = await idOfComment(t, kim, "Secret words");
    await act(t, op, id, "hide", "abuse");
    await act(t, op, id, "restore");
    expect(log(t).map((l) => [l.action, l.reason])).toEqual([
      ["hide", "abuse"],
      ["restore", null],
    ]);
    expect(JSON.stringify(log(t))).not.toContain("Secret");
    t.core.accounts.eraseNow(idOf(t, "sam"));
    expect(log(t).every((l) => l.user_id === null)).toBe(true);
    expect(log(t)).toHaveLength(2);
    await t.core.stop();
  });

  test("only the operator decides", async () => {
    const { t, sam, kim } = await ready();
    await post(t, sam, "x");
    const id = await idOfComment(t, kim, "x");
    expect((await act(t, kim, id, "dismiss")).status).toBe(403);
    await t.core.stop();
  });
});

describe("retention", () => {
  test("a moderator's hide is erased after 30 days, an automatic one never; reporters are forgotten after six months", async () => {
    const { t, op, sam, kim } = await ready();
    await post(t, sam, "Hidden by hand");
    await post(t, sam, "Under review");
    const hand = await idOfComment(t, kim, "Hidden by hand");
    const review = await idOfComment(t, kim, "Under review");
    await report(t, kim, hand);
    await act(t, op, hand, "hide", "spam");
    // The second was hidden by the report threshold (slice B3); set the state the way it will.
    t.core.dbs.app
      .prepare(
        "UPDATE comments SET state = 'hidden', hidden_by = 'auto', hidden_at = ? WHERE id = ?",
      )
      .run(Date.now() - 90 * 86_400_000, review);
    t.core.dbs.app
      .prepare("UPDATE comments SET hidden_at = ? WHERE id = ?")
      .run(Date.now() - 31 * 86_400_000, hand);
    t.core.dbs.app
      .prepare("UPDATE comment_reports SET handled_at = ? WHERE comment_id = ?")
      .run(Date.now() - 200 * 86_400_000, hand);

    t.core.comments.moderation.sweep();
    const rows = t.core.dbs.app.prepare("SELECT id FROM comments").all() as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual([review]);
    // The report went with the deleted comment; a handled report of a kept comment loses its reporter.
    await report(t, kim, review);
    t.core.dbs.app
      .prepare(
        "UPDATE comment_reports SET status = 'dismissed', handled_at = ? WHERE comment_id = ?",
      )
      .run(Date.now() - 200 * 86_400_000, review);
    t.core.comments.moderation.sweep();
    expect(
      t.core.dbs.app
        .prepare("SELECT reporter_id FROM comment_reports WHERE comment_id = ?")
        .get(review),
    ).toEqual({ reporter_id: null });
    await t.core.stop();
  });
});
