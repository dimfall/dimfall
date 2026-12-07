import { describe, expect, test } from "vitest";
import { boot, OPERATOR, SAM } from "./public-instance.ts";

const pathOf = (link: string) => {
  const u = new URL(link, "http://localhost");
  return u.pathname + u.search;
};

describe("signing up on a public instance", () => {
  test("sign up, get a verification mail, and only after the link can I sign in", async () => {
    const t = await boot();
    const up = await t.call("POST", "/api/auth/sign-up/email", {
      ...SAM,
      callbackURL: "/verified",
    });
    expect(up.status).toBe(200);
    const link = t.linkTo(SAM.email);
    expect(link).toMatch(/verify-email\?token=/);
    expect(t.sent.at(-1)?.subject).toMatch(/confirm/i);

    expect((await t.signIn("email", SAM.email, SAM.password)).status).toBe(403);
    // Signing in by username is held back too.
    expect((await t.signIn("username", SAM.username, SAM.password)).status).toBe(403);

    const verified = await t.call("GET", pathOf(link as string));
    expect([200, 302]).toContain(verified.status);
    expect((await t.signIn("email", SAM.email, SAM.password)).status).toBe(200);
    expect((await t.signIn("username", SAM.username, SAM.password)).status).toBe(200);
    await t.core.stop();
  });

  test("signing up with an address that has an account looks the same as a new one", async () => {
    const t = await boot();
    const first = await t.call("POST", "/api/auth/sign-up/email", SAM);
    const again = await t.call("POST", "/api/auth/sign-up/email", {
      ...SAM,
      username: "samagain",
    });
    expect(again.status).toBe(first.status);
    await t.core.stop();
  });

  test("an account on a public instance needs an e-mail address", async () => {
    const t = await boot();
    const { email, ...noMail } = SAM;
    expect((await t.call("POST", "/api/auth/sign-up/email", noMail)).status).toBeGreaterThanOrEqual(
      400,
    );
    void email;
    await t.core.stop();
  });

  test("without a mail server the public instance does not take sign-ups", async () => {
    const t = await boot({ mail: false });
    const r = await t.call("POST", "/api/auth/sign-up/email", SAM);
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe("email_unavailable");
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({
      open: false,
      reason: "unavailable",
    });
    await t.core.stop();
  });
});

describe("the account cap and the switch", () => {
  test("at the cap, sign-up says it is full; the operator does not count", async () => {
    const t = await boot({ env: { MAX_ACCOUNTS: "1" } });
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({
      open: true,
      reason: null,
    });
    expect((await t.call("POST", "/api/auth/sign-up/email", SAM)).status).toBe(200);
    const second = await t.call("POST", "/api/auth/sign-up/email", {
      ...SAM,
      username: "kim",
      email: "kim@example.test",
    });
    expect(second.status).toBe(403);
    expect((await second.json()).code).toBe("signup_full");
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({
      open: false,
      reason: "full",
    });
    await t.core.stop();
  });

  test("the operator closes and reopens sign-up, and raises the cap; members cannot", async () => {
    const t = await boot({ env: { MAX_ACCOUNTS: "1" } });
    const op = await t.operatorAuth();
    expect((await t.call("PATCH", "/api/v1/signup", { open: false }, op)).status).toBe(200);
    const closed = await t.call("POST", "/api/auth/sign-up/email", SAM);
    expect((await closed.json()).code).toBe("signup_closed");
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({
      open: false,
      reason: "closed",
    });
    const settings = await t.call("PATCH", "/api/v1/signup", { open: true, maxAccounts: 5 }, op);
    expect(await settings.json()).toMatchObject({ open: true, maxAccounts: 5, accounts: 0 });
    expect((await t.call("POST", "/api/auth/sign-up/email", SAM)).status).toBe(200);
    expect((await t.call("PATCH", "/api/v1/signup", { open: false })).status).toBe(401);
    await t.core.stop();
  });

  test("a self-hosted instance takes no sign-ups at all", async () => {
    const t = await boot({ env: { MODE: "selfhosted" } });
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({
      open: false,
      reason: "invite",
    });
    expect((await t.call("POST", "/api/auth/sign-up/email", SAM)).status).toBeGreaterThanOrEqual(
      400,
    );
    await t.core.stop();
  });
});

describe("forgot password", () => {
  test("a reset link by mail; the same answer whether or not the address exists", async () => {
    const t = await boot();
    await t.call("POST", "/api/auth/sign-up/email", SAM);
    await t.call("GET", pathOf(t.linkTo(SAM.email) as string));
    const known = await t.call("POST", "/api/auth/request-password-reset", {
      email: SAM.email,
      redirectTo: "/reset-password",
    });
    const unknown = await t.call("POST", "/api/auth/request-password-reset", {
      email: "nobody@example.test",
      redirectTo: "/reset-password",
    });
    expect(known.status).toBe(unknown.status);
    expect(await known.json()).toEqual(await unknown.json());
    expect(t.sent.some((m) => m.to === "nobody@example.test")).toBe(false);

    const link = t.linkTo(SAM.email) as string;
    expect(link).toMatch(/reset-password/);
    // The link leads to our page with a token; the page sends the new password with it.
    const hop = await t.call("GET", pathOf(link));
    const token = new URL(hop.headers.get("location") ?? "", "http://localhost").searchParams.get(
      "token",
    );
    expect(token).toBeTruthy();
    const reset = await t.call("POST", "/api/auth/reset-password", {
      token,
      newPassword: "a brand new one",
    });
    expect(reset.status).toBe(200);
    expect((await t.signIn("email", SAM.email, SAM.password)).status).toBe(401);
    expect((await t.signIn("email", SAM.email, "a brand new one")).status).toBe(200);
    await t.core.stop();
  });
});

describe("limits per address", () => {
  test("sign-ups from one address are slowed down", async () => {
    const t = await boot();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await t.call("POST", "/api/auth/sign-up/email", {
        name: `U${i}`,
        username: `user${i}`,
        email: `u${i}@example.test`,
        password: "another long one",
      });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
    expect(statuses[5]).toBe(429);
    // Another address is not affected.
    t.setRemote("198.51.100.250");
    expect(
      (
        await t.call("POST", "/api/auth/sign-up/email", {
          name: "Other",
          username: "other",
          email: "other@example.test",
          password: "another long one",
        })
      ).status,
    ).toBe(200);
    await t.core.stop();
  });
});

describe("review fixes", () => {
  test("mailed links always use the public address, whatever Host the request names", async () => {
    const t = await boot();
    await t.app.request("http://evil.example/api/auth/request-password-reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: OPERATOR.email, redirectTo: "/reset-password" }),
    });
    const link = t.linkTo(OPERATOR.email);
    expect(link).toMatch(/^https:\/\/dimfall\.example\//);
    await t.core.stop();
  });

  test("without a public address the public instance sends no mail and takes no sign-ups", async () => {
    const t = await boot({ env: { PUBLIC_URL: "" } });
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({
      open: false,
      reason: "unavailable",
      mail: false,
    });
    await t.core.stop();
  });

  test("parallel sign-ups cannot go past the cap", async () => {
    const t = await boot({ env: { MAX_ACCOUNTS: "2" } });
    const tries = Array.from({ length: 8 }, (_, i) =>
      t.app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-peer": String(i) },
        body: JSON.stringify({
          name: `P${i}`,
          username: `par${i}`,
          email: `par${i}@example.test`,
          password: "another long one",
        }),
      }),
    );
    const statuses = (await Promise.all(tries)).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    const members = t.core.dbs.app
      .prepare("SELECT count(*) AS n FROM user WHERE role = 'member'")
      .get();
    expect(members).toEqual({ n: 2 });
    await t.core.stop();
  });

  test("a wrong password on an unconfirmed account is just a wrong password", async () => {
    const t = await boot();
    await t.call("POST", "/api/auth/sign-up/email", SAM);
    expect((await t.signIn("username", SAM.username, "not the password")).status).toBe(401);
    expect((await t.signIn("username", "nobodyhere", "not the password")).status).toBe(401);
    await t.core.stop();
  });

  test("the open username lookup is not available", async () => {
    const t = await boot();
    const r = await t.call("POST", "/api/auth/is-username-available", { username: "sam" });
    expect(r.status).toBe(404);
    await t.core.stop();
  });

  test("removing the cap works", async () => {
    const t = await boot({ env: { MAX_ACCOUNTS: "1" } });
    const op = await t.operatorAuth();
    const r = await t.call("PATCH", "/api/v1/signup", { maxAccounts: null }, op);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ maxAccounts: null });
    await t.core.stop();
  });

  test("one address gets at most one confirmation mail per ten minutes", async () => {
    const t = await boot();
    await t.call("POST", "/api/auth/sign-up/email", SAM);
    for (let i = 0; i < 5; i++) await t.signIn("email", SAM.email, SAM.password);
    expect(t.sent.filter((m) => m.to === SAM.email)).toHaveLength(1);
    await t.core.stop();
  });

  test("invitation links are a self-hosted thing", async () => {
    const t = await boot();
    const op = await t.operatorAuth();
    const r = await t.call("POST", "/api/v1/invites", {}, op);
    expect(r.status).toBe(403);
    expect((await r.json()).code).toBe("not_on_public");
    await t.core.stop();
  });

  test("unconfirmed accounts older than two days stop counting against the cap, and are removed after a week", async () => {
    const t = await boot({ env: { MAX_ACCOUNTS: "1" } });
    await t.call("POST", "/api/auth/sign-up/email", SAM);
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({ reason: "full" });
    t.core.dbs.app
      .prepare("UPDATE user SET created_at = ? WHERE username = 'sam'")
      .run(Date.now() - 3 * 86_400_000);
    expect(await (await t.call("GET", "/api/v1/signup")).json()).toMatchObject({ open: true });
    t.core.dbs.app
      .prepare("UPDATE user SET created_at = ? WHERE username = 'sam'")
      .run(Date.now() - 8 * 86_400_000);
    expect(t.core.authService.purgeUnconfirmed()).toBe(1);
    expect(
      t.core.dbs.app.prepare("SELECT count(*) AS n FROM user WHERE username = 'sam'").get(),
    ).toEqual({ n: 0 });
    await t.core.stop();
  });
});
