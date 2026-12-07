import { describe, expect, test } from "vitest";
import { createAccount } from "../src/api/accounts.ts";
import { boot, OPERATOR, SAM } from "./public-instance.ts";

type Booted = Awaited<ReturnType<typeof boot>>;

/** Sam signs up, confirms the address and signs in; returns the bearer header. */
async function samSignsIn(t: Booted) {
  await t.call("POST", "/api/auth/sign-up/email", SAM);
  const link = t.linkTo(SAM.email) as string;
  const u = new URL(link, "http://localhost");
  await t.call("GET", u.pathname + u.search);
  const r = await t.signIn("username", SAM.username, SAM.password);
  return { authorization: `Bearer ${r.headers.get("set-auth-token")}` };
}

const idOf = (t: Booted, username: string) =>
  (t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as { id: string })
    .id;

/** One viewing, one opinion and one preference row for a person. */
function seed(t: Booted, userId: string, tag: string) {
  const db = t.core.dbs.app;
  db.prepare(
    `INSERT INTO watch_events (id, user_id, item_id, title_key, precision, source, runtime_minutes, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'day', 'manual', 100, 1, 1)`,
  ).run(`ev-${tag}`, userId, `movie:${tag}`, `movie:${tag}`);
  db.prepare(
    "INSERT INTO opinions (user_id, target, title_key, rating_halves, rating_at, updated_at) VALUES (?, ?, ?, 8, 1, 1)",
  ).run(userId, `movie:${tag}`, `movie:${tag}`);
  db.prepare("INSERT INTO user_preferences (user_id, country, updated_at) VALUES (?, 'BE', 1)").run(
    userId,
  );
}

/** Rows in every app.db table that has a user_id column, for one person. */
function rowsOf(t: Booted, userId: string): Record<string, number> {
  const db = t.core.dbs.app;
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%migrations%'")
    .all() as { name: string }[];
  const out: Record<string, number> = {};
  for (const { name } of tables) {
    const cols = db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[];
    const col = name === "user" ? "id" : cols.find((c) => c.name === "user_id")?.name;
    if (!col) continue;
    const row = db.prepare(`SELECT count(*) AS n FROM ${name} WHERE ${col} = ?`).get(userId) as {
      n: number;
    };
    if (row.n) out[name] = row.n;
  }
  return out;
}

describe("the export", () => {
  test("holds my data and nobody else's, and no credentials", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    seed(t, idOf(t, "sam"), "sam");
    seed(t, idOf(t, "operator"), "operator");
    t.core.dbs.app
      .prepare(
        "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at) VALUES ('p1', ?, 'https://push.example/x', 'KEY', 'SECRET', 'Phone', 1)",
      )
      .run(idOf(t, "sam"));

    const r = await t.call("GET", "/api/v1/account/export", undefined, sam);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toMatch(/attachment/);
    const text = await r.text();
    const doc = JSON.parse(text);
    expect(doc.format).toBe("dimfall-export");
    expect(doc.account).toMatchObject({ username: "sam", email: SAM.email });
    expect(doc.watchEvents.map((e: { id: string }) => e.id)).toEqual(["ev-sam"]);
    expect(doc.opinions.map((o: { target: string }) => o.target)).toEqual(["movie:sam"]);
    expect(doc.preferences).toMatchObject({ country: "BE" });
    expect(doc.pushDevices).toEqual([{ label: "Phone", createdAt: 1 }]);
    for (const secret of ["operator", "SECRET", "KEY", "push.example", SAM.password]) {
      expect(text).not.toContain(secret);
    }
    await t.core.stop();
  });

  test("needs a session", async () => {
    const t = await boot();
    expect((await t.call("GET", "/api/v1/account/export")).status).toBe(401);
    await t.core.stop();
  });
});

describe("deleting an account on a public instance", () => {
  test("a wrong password changes nothing; after five the door closes for a while", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    for (let i = 0; i < 5; i++) {
      const r = await t.call("POST", "/api/v1/account/delete", { password: "not it" }, sam);
      expect(r.status).toBe(403);
    }
    const locked = await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    expect(locked.status).toBe(429);
    expect(rowsOf(t, idOf(t, "sam")).user).toBe(1);
    await t.core.stop();
  });

  test("signs me out everywhere, keeps the data for 14 days and mails me", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const id = idOf(t, "sam");
    seed(t, id, "sam");
    const r = await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.outcome).toBe("scheduled");
    const days = (Date.parse(body.dueAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);

    expect((await t.call("GET", "/api/v1/account/export", undefined, sam)).status).toBe(401);
    expect(rowsOf(t, id).watch_events).toBe(1);
    const mail = t.sent.filter((m) => m.to === SAM.email).at(-1);
    expect(mail?.subject).toMatch(/will be deleted/);
    await t.core.stop();
  });

  test("signing in again within the 14 days cancels it", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const id = idOf(t, "sam");
    seed(t, id, "sam");
    await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    expect(rowsOf(t, id).account_deletions).toBe(1);

    expect((await t.signIn("username", SAM.username, SAM.password)).status).toBe(200);
    expect(rowsOf(t, id).account_deletions).toBeUndefined();
    expect(t.core.accounts.eraseDue()).toBe(0);
    expect(rowsOf(t, id).watch_events).toBe(1);
    await t.core.stop();
  });

  test("after the 14 days everything of mine is gone and other people keep theirs", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const id = idOf(t, "sam");
    const op = idOf(t, "operator");
    seed(t, id, "sam");
    seed(t, op, "operator");
    t.core.dbs.app
      .prepare(
        "INSERT INTO notifications (id, user_id, kind, dedupe_key, payload, created_at) VALUES ('n1', ?, 'x', 'k', '{}', 1)",
      )
      .run(id);
    await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    const before = rowsOf(t, op);

    t.core.dbs.app.prepare("UPDATE account_deletions SET due_at = 1").run();
    expect(t.core.accounts.eraseDue()).toBe(1);

    expect(rowsOf(t, id)).toEqual({});
    expect(rowsOf(t, op)).toEqual(before);
    // The address is free again.
    expect((await t.call("POST", "/api/auth/sign-up/email", SAM)).status).toBe(200);
    await t.core.stop();
  });

  test("parallel wrong passwords all count, so the limit holds", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const tries = Array.from({ length: 30 }, () =>
      t.call("POST", "/api/v1/account/delete", { password: "not it" }, sam),
    );
    const statuses = (await Promise.all(tries)).map((r) => r.status);
    expect(statuses.filter((s) => s === 403)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(25);
    await t.core.stop();
  });

  test("the password cannot be tested through Better Auth's own routes", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const r = await t.call("POST", "/api/auth/verify-password", { password: SAM.password }, sam);
    expect(r.status).toBe(404);
    // Changing the password is limited too.
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) {
      const c = await t.call(
        "POST",
        "/api/auth/change-password",
        { currentPassword: "wrong wrong", newPassword: "another new one" },
        sam,
      );
      codes.push(c.status);
    }
    expect(codes).toContain(429);
    await t.core.stop();
  });

  test("push and the calendar link stop at once, not after 14 days", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const id = idOf(t, "sam");
    t.core.dbs.app
      .prepare(
        "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES ('p1', ?, 'https://push.example/x', 'k', 'a', 1)",
      )
      .run(id);
    t.core.dbs.app
      .prepare("INSERT INTO calendar_feeds (user_id, token_hash, created_at) VALUES (?, 'h', 1)")
      .run(id);
    await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    const left = rowsOf(t, id);
    expect(left.push_subscriptions).toBeUndefined();
    expect(left.calendar_feeds).toBeUndefined();
    expect(left.user).toBe(1);
    await t.core.stop();
  });

  test("the mail names the exact moment in my own time zone", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    t.core.dbs.app
      .prepare(
        "INSERT INTO user_preferences (user_id, timezone, updated_at) VALUES (?, 'America/New_York', 1)",
      )
      .run(idOf(t, "sam"));
    await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    const mail = t.sent.filter((m) => m.to === SAM.email).at(-1);
    expect(mail?.text).toContain("(America/New_York)");
    await t.core.stop();
  });

  test("a password-reset link left over from before is erased with the account", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const id = idOf(t, "sam");
    await t.call("POST", "/api/auth/request-password-reset", {
      email: SAM.email,
      redirectTo: "/reset-password",
    });
    const count = () =>
      (
        t.core.dbs.app
          .prepare("SELECT count(*) AS n FROM verification WHERE value = ?")
          .get(id) as { n: number }
      ).n;
    expect(count()).toBe(1);
    await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    t.core.dbs.app.prepare("UPDATE account_deletions SET due_at = 1").run();
    expect(t.core.accounts.eraseDue()).toBe(1);
    expect(count()).toBe(0);
    await t.core.stop();
  });

  test("two admins cannot both delete themselves: one always stays", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    t.core.dbs.app.prepare("UPDATE user SET role = 'admin' WHERE username = 'sam'").run();
    const op = await t.operatorAuth();
    const first = await t.call(
      "POST",
      "/api/v1/account/delete",
      { password: OPERATOR.password },
      op,
    );
    expect(first.status).toBe(200);
    const second = await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    expect(second.status).toBe(409);
    t.core.dbs.app.prepare("UPDATE account_deletions SET due_at = 1").run();
    t.core.accounts.eraseDue();
    expect(t.core.authService.adminIds()).toHaveLength(1);
    await t.core.stop();
  });

  test("the only operator cannot delete themselves", async () => {
    const t = await boot();
    const op = await t.operatorAuth();
    const r = await t.call("POST", "/api/v1/account/delete", { password: OPERATOR.password }, op);
    expect(r.status).toBe(409);
    expect((await r.json()).code).toBe("last_admin");
    await t.core.stop();
  });
});

describe("deleting an account on a self-hosted server", () => {
  test("erases at once, after the password", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    await createAccount(t.core.authService, {
      name: "Sam",
      username: "sam",
      password: SAM.password,
      role: "member",
    });
    const r0 = await t.signIn("username", SAM.username, SAM.password);
    const sam = { authorization: `Bearer ${r0.headers.get("set-auth-token")}` };
    const id = idOf(t, "sam");
    seed(t, id, "sam");

    const wrong = await t.call("POST", "/api/v1/account/delete", { password: "wrong" }, sam);
    expect(wrong.status).toBe(403);
    expect(rowsOf(t, id).watch_events).toBe(1);

    const r = await t.call("POST", "/api/v1/account/delete", { password: SAM.password }, sam);
    expect(await r.json()).toEqual({ outcome: "erased" });
    expect(rowsOf(t, id)).toEqual({});
    const again = await t.signIn("username", SAM.username, SAM.password);
    expect(again.status).toBeGreaterThanOrEqual(400);
    await t.core.stop();
  });
});
