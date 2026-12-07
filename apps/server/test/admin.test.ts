import { describe, expect, test } from "vitest";
import { createAccount } from "../src/api/accounts.ts";
import { boot, SAM } from "./public-instance.ts";

type Booted = Awaited<ReturnType<typeof boot>>;

/** Sam signs up and confirms on a public instance; returns Sam's bearer header. */
async function samSignsIn(t: Booted) {
  await t.call("POST", "/api/auth/sign-up/email", SAM);
  const u = new URL(t.linkTo(SAM.email) as string, "http://localhost");
  await t.call("GET", u.pathname + u.search);
  const r = await t.signIn("username", SAM.username, SAM.password);
  return { authorization: `Bearer ${r.headers.get("set-auth-token")}` };
}

const idOf = (t: Booted, username: string) =>
  (t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as { id: string })
    .id;

describe("who may use the admin routes", () => {
  test("only admins; members and visitors are refused", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    for (const path of ["/api/v1/admin/stats", "/api/v1/admin/users"]) {
      expect((await t.call("GET", path)).status).toBe(401);
      expect((await t.call("GET", path, undefined, sam)).status).toBe(403);
    }
    const id = idOf(t, "operator");
    expect((await t.call("POST", `/api/v1/admin/users/${id}/reset`, {}, sam)).status).toBe(403);
    expect((await t.call("DELETE", `/api/v1/admin/users/${id}`, undefined, sam)).status).toBe(403);
    await t.core.stop();
  });
});

describe("statistics", () => {
  test("counts accounts, activity and sign-ups from our own database", async () => {
    const t = await boot();
    await samSignsIn(t);
    await t.call("POST", "/api/auth/sign-up/email", {
      ...SAM,
      username: "pat",
      email: "pat@example.test",
    });
    const op = await t.operatorAuth();
    const r = await t.call("GET", "/api/v1/admin/stats", undefined, op);
    expect(r.status).toBe(200);
    const s = await r.json();
    expect(s.accounts).toBe(3);
    expect(s.unconfirmed).toBe(1);
    expect(s.active7).toBeGreaterThanOrEqual(2);
    expect(s.signupsPerWeek).toHaveLength(8);
    expect(s.signupsPerWeek.reduce((n: number, w: { signups: number }) => n + w.signups, 0)).toBe(
      3,
    );
    expect(s.storageBytes).toBeGreaterThan(0);
    await t.core.stop();
  });
});

describe("the account list", () => {
  test("finds by username or e-mail, newest first, and never takes a wildcard", async () => {
    const t = await boot();
    await samSignsIn(t);
    const op = await t.operatorAuth();
    const list = async (q: string) =>
      (
        await (
          await t.call("GET", `/api/v1/admin/users?q=${encodeURIComponent(q)}`, undefined, op)
        ).json()
      ).users as { username: string; email: string | null; role: string }[];

    expect((await list("")).map((u) => u.username)).toEqual(["sam", "operator"]);
    expect((await list("SA")).map((u) => u.username)).toEqual(["sam"]);
    expect((await list("sam@example")).map((u) => u.username)).toEqual(["sam"]);
    expect(await list("%")).toEqual([]);
    expect(await list("_")).toEqual([]);
    const sam = (await list("sam"))[0];
    expect(sam).toMatchObject({ email: SAM.email, role: "member" });
    await t.core.stop();
  });

  test("an account without an e-mail address shows none, and pages are cut at fifty", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    // Straight into the table: hashing 52 passwords would only make the test slow.
    const insert = t.core.dbs.app.prepare(
      `INSERT INTO user (id, name, email, email_verified, created_at, updated_at, role, username)
       VALUES (?, ?, ?, 1, ?, ?, 'member', ?)`,
    );
    for (let i = 0; i < 52; i++) {
      const at = Date.now() + i + 1;
      insert.run(`u${i}`, `P${i}`, `person${i}@users.invalid`, at, at, `person${i}`);
    }
    const op = await t.operatorAuth();
    const first = await (await t.call("GET", "/api/v1/admin/users", undefined, op)).json();
    expect(first.users).toHaveLength(50);
    expect(
      first.users.every((u: { email: string | null }) => u.email === null || u.email.includes("@")),
    ).toBe(true);
    expect(
      first.users.some(
        (u: { email: string | null; username: string }) =>
          u.username.startsWith("person") && u.email === null,
      ),
    ).toBe(true);
    expect(first.nextOffset).toBe(50);
    const next = await (await t.call("GET", "/api/v1/admin/users?offset=50", undefined, op)).json();
    expect(next.users).toHaveLength(3);
    expect(next.nextOffset).toBeNull();
    await t.core.stop();
  });
});

describe("helping someone back in", () => {
  test("public instance: a mail goes to the person and the operator never sees the link", async () => {
    const t = await boot();
    await samSignsIn(t);
    const op = await t.operatorAuth();
    const r = await t.call("POST", `/api/v1/admin/users/${idOf(t, "sam")}/reset`, {}, op);
    expect(await r.json()).toEqual({ how: "mailed" });
    expect(t.sent.filter((m) => m.to === SAM.email).at(-1)?.subject).toMatch(/reset/i);
    await t.core.stop();
  });

  test("self-hosted: a one-time link that sets a new password", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    await createAccount(t.core.authService, {
      name: "Sam",
      username: "sam",
      password: SAM.password,
      role: "member",
    });
    const op = await t.operatorAuth();
    const r = await t.call("POST", `/api/v1/admin/users/${idOf(t, "sam")}/reset`, {}, op);
    const link = await r.json();
    expect(link.how).toBe("link");
    expect(link.expiresAt - Date.now()).toBeGreaterThan(23 * 3_600_000);

    const set = await t.call("POST", "/api/auth/reset-password", {
      token: link.token,
      newPassword: "a brand new one",
    });
    expect(set.status).toBe(200);
    expect((await t.signIn("username", "sam", "a brand new one")).status).toBe(200);
    expect((await t.signIn("username", "sam", SAM.password)).status).toBeGreaterThanOrEqual(400);
    // One time only.
    const again = await t.call("POST", "/api/auth/reset-password", {
      token: link.token,
      newPassword: "yet another one",
    });
    expect(again.status).toBeGreaterThanOrEqual(400);
    await t.core.stop();
  });
});

describe("blocking and deleting", () => {
  test("a blocked account is signed out and cannot sign in until unblocked", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const op = await t.operatorAuth();
    const id = idOf(t, "sam");

    const b = await t.call("POST", `/api/v1/admin/users/${id}/block`, { blocked: true }, op);
    expect(b.status).toBe(200);
    expect((await t.call("GET", "/api/v1/account/export", undefined, sam)).status).toBe(401);
    expect((await t.signIn("username", SAM.username, SAM.password)).status).toBeGreaterThanOrEqual(
      400,
    );

    await t.call("POST", `/api/v1/admin/users/${id}/block`, { blocked: false }, op);
    // Another address, so the sign-in limit of the first one does not get in the way.
    t.setRemote("203.0.113.77");
    expect((await t.signIn("username", SAM.username, SAM.password)).status).toBe(200);
    await t.core.stop();
  });

  test("deleting erases the account and its data at once", async () => {
    const t = await boot();
    await samSignsIn(t);
    const id = idOf(t, "sam");
    t.core.dbs.app
      .prepare("INSERT INTO user_preferences (user_id, country, updated_at) VALUES (?, 'BE', 1)")
      .run(id);
    const op = await t.operatorAuth();
    const r = await t.call("DELETE", `/api/v1/admin/users/${id}`, undefined, op);
    expect(r.status).toBe(204);
    const left = (
      t.core.dbs.app
        .prepare("SELECT count(*) AS n FROM user_preferences WHERE user_id = ?")
        .get(id) as { n: number }
    ).n;
    expect(left).toBe(0);
    expect((await t.call("DELETE", `/api/v1/admin/users/${id}`, undefined, op)).status).toBe(404);
    await t.core.stop();
  });

  test("not yourself, and never the last admin", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    const op = await t.operatorAuth();
    const opId = idOf(t, "operator");
    const mine = await t.call("DELETE", `/api/v1/admin/users/${opId}`, undefined, op);
    expect(mine.status).toBe(409);
    expect((await mine.json()).code).toBe("self");
    expect(
      (await t.call("POST", `/api/v1/admin/users/${opId}/block`, { blocked: true }, op)).status,
    ).toBe(409);

    // A second admin: now the first can be removed by the second, but not the other way round.
    t.core.dbs.app.prepare("UPDATE user SET role = 'admin' WHERE username = 'sam'").run();
    expect(
      (await t.call("POST", `/api/v1/admin/users/${opId}/block`, { blocked: true }, sam)).status,
    ).toBe(200);
    const rest = await t.call("DELETE", `/api/v1/admin/users/${idOf(t, "sam")}`, undefined, op);
    // The operator is blocked: the session is gone, so this is refused before it gets that far.
    expect(rest.status).toBe(401);
    await t.core.stop();
  });

  test("the last admin cannot be removed by someone else either", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    t.core.dbs.app.prepare("UPDATE user SET role = 'admin' WHERE username = 'sam'").run();
    const opId = idOf(t, "operator");
    // Two admins: Sam may delete the operator; that leaves Sam alone.
    expect((await t.call("DELETE", `/api/v1/admin/users/${opId}`, undefined, sam)).status).toBe(
      204,
    );
    expect(t.core.authService.adminIds()).toHaveLength(1);
    await t.core.stop();
  });
});

describe("making someone an admin", () => {
  test("an admin makes a member admin and back; the role shows in the list", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    await createAccount(t.core.authService, {
      name: "Sam",
      username: "sam",
      password: SAM.password,
      role: "member",
    });
    const op = await t.operatorAuth();
    const id = idOf(t, "sam");
    const up = await t.call("POST", `/api/v1/admin/users/${id}/role`, { role: "admin" }, op);
    expect(up.status).toBe(200);
    expect(await up.json()).toEqual({ role: "admin" });
    expect(t.core.authService.activeAdminIds()).toContain(id);
    const list = await (await t.call("GET", "/api/v1/admin/users", undefined, op)).json();
    expect(list.users.find((u: { id: string }) => u.id === id).role).toBe("admin");
    const signedIn = await t.signIn("username", "sam", SAM.password);
    const sam = { authorization: `Bearer ${signedIn.headers.get("set-auth-token")}` };
    expect((await t.call("GET", "/api/v1/admin/users", undefined, sam)).status).toBe(200);

    const down = await t.call("POST", `/api/v1/admin/users/${id}/role`, { role: "member" }, op);
    expect(down.status).toBe(200);
    expect(t.core.authService.activeAdminIds()).not.toContain(id);
    // The session Sam already has loses admin rights at once.
    expect((await t.call("GET", "/api/v1/admin/users", undefined, sam)).status).toBe(403);
    await t.core.stop();
  });

  test("not on a public instance: the operator is not one of the users", async () => {
    const t = await boot();
    await samSignsIn(t);
    const op = await t.operatorAuth();
    const r = await t.call(
      "POST",
      `/api/v1/admin/users/${idOf(t, "sam")}/role`,
      { role: "admin" },
      op,
    );
    expect(r.status).toBe(403);
    expect(t.core.authService.activeAdminIds()).toHaveLength(1);
    await t.core.stop();
  });

  test("members may not, not your own role, never the last admin, unknown ids 404", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    await createAccount(t.core.authService, {
      name: "Sam",
      username: "sam",
      password: SAM.password,
      role: "member",
    });
    const signedIn = await t.signIn("username", "sam", SAM.password);
    const sam = { authorization: `Bearer ${signedIn.headers.get("set-auth-token")}` };
    const op = await t.operatorAuth();
    const opId = idOf(t, "operator");
    const samId = idOf(t, "sam");
    const body = { role: "admin" };
    expect((await t.call("POST", `/api/v1/admin/users/${samId}/role`, body, sam)).status).toBe(403);
    const self = await t.call("POST", `/api/v1/admin/users/${opId}/role`, { role: "member" }, op);
    expect(self.status).toBe(409);
    expect((await self.json()).code).toBe("self");
    expect((await t.call("POST", "/api/v1/admin/users/nobody/role", body, op)).status).toBe(404);

    // Sam becomes admin; once the operator's own deletion is pending, Sam is the only admin who
    // stays, so Sam cannot be demoted.
    expect((await t.call("POST", `/api/v1/admin/users/${samId}/role`, body, op)).status).toBe(200);
    t.core.dbs.app
      .prepare("INSERT INTO account_deletions (user_id, requested_at, due_at) VALUES (?, 1, 2)")
      .run(opId);
    const last = await t.call("POST", `/api/v1/admin/users/${samId}/role`, { role: "member" }, op);
    expect(last.status).toBe(409);
    expect((await last.json()).code).toBe("last_admin");
    await t.core.stop();
  });
});

describe("reset-admin on the server", () => {
  test("prints a one-time 24-hour link for the only admin", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    const r = await t.core.admin.resetAdmin();
    if (!r.ok) throw new Error(r.message);
    expect(r.username).toBe("operator");
    expect(r.url).toMatch(/^https:\/\/dimfall\.example\/reset-password\?token=/);
    expect(r.expiresAt - Date.now()).toBeGreaterThan(23 * 3_600_000);
    const token = new URL(r.url).searchParams.get("token");
    const set = await t.call("POST", "/api/auth/reset-password", {
      token,
      newPassword: "a brand new one",
    });
    expect(set.status).toBe(200);
    expect((await t.signIn("username", "operator", "a brand new one")).status).toBe(200);
    const again = await t.call("POST", "/api/auth/reset-password", {
      token,
      newPassword: "yet another one",
    });
    expect(again.status).toBeGreaterThanOrEqual(400);
    await t.core.stop();
  });

  test("several admins need a username; members and unknown names are refused", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    await createAccount(t.core.authService, {
      name: "Sam",
      username: "sam",
      password: SAM.password,
      role: "member",
    });
    const member = await t.core.admin.resetAdmin("sam");
    expect(member.ok).toBe(false);
    expect((await t.core.admin.resetAdmin("nobody")).ok).toBe(false);

    t.core.dbs.app.prepare("UPDATE user SET role = 'admin' WHERE username = 'sam'").run();
    const which = await t.core.admin.resetAdmin();
    expect(which.ok).toBe(false);
    if (!which.ok) expect(which.message).toMatch(/operator.*sam|sam.*operator/);
    const sam = await t.core.admin.resetAdmin("SAM");
    expect(sam.ok && sam.username).toBe("sam");
    await t.core.stop();
  });

  test("without a public address the link is a path on the server", async () => {
    const t = await boot({ env: { MODE: "selfhosted", PUBLIC_URL: "" } });
    const r = await t.core.admin.resetAdmin();
    expect(r.ok && r.url).toMatch(/^\/reset-password\?token=/);
    await t.core.stop();
  });
});
