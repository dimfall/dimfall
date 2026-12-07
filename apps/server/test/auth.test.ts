import { problemSchema } from "@dimfall/core";
import { describe, expect, test } from "vitest";
import { createApp } from "../src/api/app.ts";
import { generateSetupCode, hashSetupCode, verifySetupCode } from "../src/auth/setup-code.ts";
import { loadConfig } from "../src/config.ts";
import { clientIp, isTrusted } from "../src/http/client-ip.ts";
import { start } from "../src/main.ts";
import { tempDir } from "./helpers.ts";

const ADMIN = {
  name: "Rowan",
  username: "rowan",
  email: "admin@example.test",
  password: "correct horse 1",
};

let peer = 0;

/** Each instance gets its own client address: Better Auth's rate limit counts per address. */
async function boot(env: Record<string, string> = {}, remote = `203.0.113.${++peer}`) {
  const lines: string[] = [];
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", ...env });
  const core = await start(config, { log: (l) => lines.push(l) });
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    remoteAddress: () => remote,
  });
  const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
  const json = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  /** Signs in and returns a bearer header (Better Auth's bearer plugin). */
  const signIn = async (username: string, password: string) => {
    const res = await json("POST", "/api/auth/sign-in/username", { username, password });
    expect(res.status).toBe(200);
    const token = res.headers.get("set-auth-token");
    expect(token).toBeTruthy();
    return { authorization: `Bearer ${token}` };
  };
  return { app, core, code, json, signIn, lines };
}

async function withAdmin() {
  const b = await boot();
  expect((await b.json("POST", "/api/v1/setup", { ...ADMIN, code: b.code })).status).toBe(201);
  return { ...b, admin: await b.signIn(ADMIN.username, ADMIN.password) };
}

describe("setup code", () => {
  test("format, normalisation and verification", () => {
    const code = generateSetupCode();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    const hash = hashSetupCode(code);
    expect(verifySetupCode(code.toLowerCase().replaceAll("-", " "), hash)).toBe(true);
    expect(verifySetupCode("AAAA-AAAA-AAAA", hash)).toBe(false);
  });
});

describe("setup wizard (self-hosted)", () => {
  test("a fresh instance prints a code and needs setup", async () => {
    const { json, code, core } = await boot();
    expect(code).toBeDefined();
    expect(await (await json("GET", "/api/v1/setup")).json()).toEqual({ required: true });
    await core.stop();
  });

  test("the wrong code is refused; the right one creates the admin, once", async () => {
    const { json, code, core, signIn } = await boot();
    const wrong = await json("POST", "/api/v1/setup", { ...ADMIN, code: "AAAA-AAAA-AAAA" });
    expect(wrong.status).toBe(403);
    expect(problemSchema.parse(await wrong.json()).code).toBe("setup_code_invalid");

    expect((await json("POST", "/api/v1/setup", { ...ADMIN, code })).status).toBe(201);
    expect(await (await json("GET", "/api/v1/setup")).json()).toEqual({ required: false });
    const again = await json("POST", "/api/v1/setup", {
      ...ADMIN,
      username: "other",
      email: "x@example.test",
      code,
    });
    expect(again.status).toBe(409);

    const auth = await signIn(ADMIN.username, ADMIN.password);
    expect((await json("GET", "/api/v1/instance/settings", undefined, auth)).status).toBe(200);
    await core.stop();
  });

  test("a restart before setup prints a new code and the old one stops working", async () => {
    const dir = tempDir();
    const lines: string[] = [];
    const config = loadConfig({ DATA_DIR: dir, WORKER: "off" });
    const first = await start(config, { log: (l) => lines.push(l) });
    await first.stop();
    const second = await start(config, { log: (l) => lines.push(l) });
    const [old, fresh] = lines.map((l) => /Setup code: (\S+)/.exec(l)?.[1] ?? "");
    expect(second.authService.checkSetupCode(old ?? "")).toBe(false);
    expect(second.authService.checkSetupCode(fresh ?? "")).toBe(true);
    await second.stop();
  });

  test("a short password is refused before any account is made", async () => {
    const { json, code, core } = await boot();
    const res = await json("POST", "/api/v1/setup", { ...ADMIN, password: "short", code });
    expect(res.status).toBe(422);
    expect(await (await json("GET", "/api/v1/setup")).json()).toEqual({ required: true });
    await core.stop();
  });

  test("public sign-up is closed on a self-hosted instance", async () => {
    const { json, core } = await boot();
    const res = await json("POST", "/api/auth/sign-up/email", ADMIN);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await (await json("GET", "/api/v1/setup")).json()).toEqual({ required: true });
    await core.stop();
  });

  test("a fresh public instance asks for its operator account first, with the setup code", async () => {
    const { json, code, core, lines } = await boot({ MODE: "public" });
    expect(code).toBeTruthy();
    expect(lines.join("\n")).toMatch(/operator account/);
    expect(await (await json("GET", "/api/v1/setup")).json()).toEqual({ required: true });
    await core.stop();
  });

  test("nobody can sign up on a public instance before the operator account exists", async () => {
    const { json, core } = await boot({ MODE: "public" });
    const res = await json("POST", "/api/auth/sign-up/email", { ...ADMIN, username: "early" });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("setup_required");
    await core.stop();
  });

  test("after the operator account, the operator is an admin; without e-mail, sign-up waits", async () => {
    const { json, code, core, signIn } = await boot({ MODE: "public" });
    const made = await json("POST", "/api/v1/setup", { ...ADMIN, code });
    expect(made.status).toBe(201);
    expect(await (await json("GET", "/api/v1/setup")).json()).toEqual({ required: false });
    const up = await json("POST", "/api/auth/sign-up/email", {
      name: "Sam",
      username: "sam",
      email: "sam@example.com",
      password: "another long one",
    });
    // Public sign-up needs e-mail (SMTP_URL); signup.test.ts covers it with a mail sink.
    expect(up.status).toBe(503);
    const roles = core.dbs.app.prepare("SELECT username, role FROM user ORDER BY username").all();
    expect(roles).toEqual([{ username: "rowan", role: "admin" }]);
    const operator = await signIn("rowan", ADMIN.password);
    expect((await json("GET", "/api/v1/instance/settings", undefined, operator)).status).toBe(200);
    await core.stop();
  });
});

describe("setup code check", () => {
  test("a right code passes, a wrong one is refused, repeated misses lock for a while", async () => {
    const { json, code, core } = await boot();
    expect((await json("POST", "/api/v1/setup/code", { code })).status).toBe(204);
    expect((await json("POST", "/api/v1/setup/code", { code: code?.toLowerCase() })).status).toBe(
      204,
    );
    for (let i = 0; i < 10; i++) {
      expect((await json("POST", "/api/v1/setup/code", { code: "AAAA-AAAA-AAAA" })).status).toBe(
        403,
      );
    }
    const locked = await json("POST", "/api/v1/setup/code", { code });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    await core.stop();
  });
});

describe("invites", () => {
  test("admin invites, the invitee joins as a member, the link works once", async () => {
    const { json, core, admin, signIn } = await withAdmin();
    const created = await json("POST", "/api/v1/invites", {}, admin);
    expect(created.status).toBe(201);
    const { token, invite } = (await created.json()) as { token: string; invite: { role: string } };
    expect(invite.role).toBe("member");

    expect((await json("GET", `/api/v1/invites/by-token/${token}`)).status).toBe(200);
    const member = {
      name: "Sam",
      username: "sam",
      email: "sam@example.test",
      password: "another long one",
    };
    const accepted = await json("POST", `/api/v1/invites/by-token/${token}/accept`, member);
    expect(accepted.status).toBe(201);
    const reuse = await json("POST", `/api/v1/invites/by-token/${token}/accept`, {
      ...member,
      username: "sam2",
      email: "sam2@example.test",
    });
    expect(reuse.status).toBe(404);

    // Members cannot invite or see instance settings.
    const sam = await signIn(member.username, member.password);
    expect((await json("POST", "/api/v1/invites", {}, sam)).status).toBe(403);
    expect((await json("GET", "/api/v1/instance/settings", undefined, sam)).status).toBe(403);
    expect((await json("GET", "/api/v1/invites")).status).toBe(401);
    await core.stop();
  });

  test("an invite for one address cannot be used with another", async () => {
    const { json, core, admin } = await withAdmin();
    const { token } = (await (
      await json("POST", "/api/v1/invites", { email: "kim@example.test" }, admin)
    ).json()) as { token: string };
    const res = await json("POST", `/api/v1/invites/by-token/${token}/accept`, {
      name: "Eve",
      username: "eve",
      email: "eve@example.test",
      password: "long enough pw",
    });
    expect(res.status).toBe(422);
    // A failed attempt does not burn the invite.
    expect((await json("GET", `/api/v1/invites/by-token/${token}`)).status).toBe(200);
    await core.stop();
  });

  test("an existing e-mail address is refused and the invite stays usable", async () => {
    const { json, core, admin } = await withAdmin();
    const { token } = (await (await json("POST", "/api/v1/invites", {}, admin)).json()) as {
      token: string;
    };
    const res = await json("POST", `/api/v1/invites/by-token/${token}/accept`, ADMIN);
    expect([409, 422]).toContain(res.status);
    expect((await json("GET", `/api/v1/invites/by-token/${token}`)).status).toBe(200);
    await core.stop();
  });

  test("revoked invites are gone", async () => {
    const { json, core, admin } = await withAdmin();
    const { token, invite } = (await (await json("POST", "/api/v1/invites", {}, admin)).json()) as {
      token: string;
      invite: { id: string };
    };
    expect((await json("DELETE", `/api/v1/invites/${invite.id}`, undefined, admin)).status).toBe(
      204,
    );
    expect((await json("GET", `/api/v1/invites/by-token/${token}`)).status).toBe(404);
    await core.stop();
  });
});

describe("instance settings", () => {
  test("admin sets the public URL and trusted proxies; env overrides are locked", async () => {
    const { json, core, admin } = await withAdmin();
    const res = await json(
      "PATCH",
      "/api/v1/instance/settings",
      { publicUrl: "https://tv.example.test/", trustedProxies: ["10.0.0.0/8"] },
      admin,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      publicUrl: { value: "https://tv.example.test", fromEnv: false },
      trustedProxies: { value: ["10.0.0.0/8"], fromEnv: false },
      memberLocalAddresses: false,
    });
    const bad = await json(
      "PATCH",
      "/api/v1/instance/settings",
      { trustedProxies: ["nope"] },
      admin,
    );
    expect(bad.status).toBe(422);
    await core.stop();
  });
});

describe("client address", () => {
  test("forwarded headers count only from a trusted proxy", () => {
    expect(clientIp("203.0.113.5", "1.2.3.4", [])).toBe("203.0.113.5");
    expect(clientIp("10.0.0.2", "1.2.3.4, 10.0.0.3", ["10.0.0.0/8"])).toBe("1.2.3.4");
    expect(clientIp("10.0.0.2", "6.6.6.6, 1.2.3.4", ["10.0.0.0/8"])).toBe("1.2.3.4");
    expect(clientIp("::ffff:10.0.0.2", "1.2.3.4", ["10.0.0.2"])).toBe("1.2.3.4");
    expect(isTrusted("192.168.1.9", ["192.168.1.0/24"])).toBe(true);
    expect(isTrusted("192.168.2.9", ["192.168.1.0/24"])).toBe(false);
  });

  test("a client cannot set its own address header", async () => {
    const { app, core } = await boot({}, "203.0.113.200");
    let seen: string | null = null;
    const original = core.authService.auth.api.getSession;
    core.authService.auth.api.getSession = (async (ctx: { headers: Headers }) => {
      seen = ctx.headers.get("x-dimfall-client-ip");
      return null;
    }) as typeof original;
    await app.request("/api/v1/instance", { headers: { "x-dimfall-client-ip": "9.9.9.9" } });
    expect(seen).toBe("203.0.113.200");
    await core.stop();
  });
});

describe("review hardening", () => {
  test("impersonation and reading other users' session tokens are not reachable", async () => {
    const { json, core, admin } = await withAdmin();
    for (const path of ["impersonate-user", "list-user-sessions", "stop-impersonating"]) {
      const res = await json("POST", `/api/auth/admin/${path}`, { userId: "x" }, admin);
      expect(res.status).toBe(404);
    }
    await core.stop();
  });

  test("a missing or malformed body is a client error, not a crash", async () => {
    const { app, core, admin } = await withAdmin();
    // Every field is optional, so an empty body is a valid invite with the defaults applied.
    const empty = await app.request("/api/v1/invites", { method: "POST", headers: admin });
    expect(empty.status).toBe(201);
    const { invite } = (await empty.json()) as { invite: { role: string; expiresAt: string } };
    expect(invite.role).toBe("member");
    expect(Number.isNaN(Date.parse(invite.expiresAt))).toBe(false);
    const noBody = await app.request("/api/v1/setup", { method: "POST" });
    expect(noBody.status).toBeGreaterThanOrEqual(400);
    expect(noBody.status).toBeLessThan(500);
    const broken = await app.request("/api/v1/invites", {
      method: "POST",
      headers: { ...admin, "content-type": "application/json" },
      body: "{nope",
    });
    expect(broken.status).toBe(400);
    expect(broken.headers.get("content-type")).toBe("application/problem+json");
    await core.stop();
  });

  test("cookie sessions need our own Origin for changes; bearer tokens do not", async () => {
    const b = await boot();
    await b.json("POST", "/api/v1/setup", { ...ADMIN, code: b.code });
    const signIn = await b.json("POST", "/api/auth/sign-in/username", {
      username: ADMIN.username,
      password: ADMIN.password,
    });
    const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const body = { trustedProxies: [] };
    const path = "/api/v1/instance/settings";
    expect((await b.json("PATCH", path, body, { cookie })).status).toBe(403);
    const evil = { cookie, origin: "https://evil.example" };
    expect((await b.json("PATCH", path, body, evil)).status).toBe(403);
    const own = { cookie, origin: "http://localhost" };
    expect((await b.json("PATCH", path, body, own)).status).toBe(200);
    expect((await b.json("GET", path, undefined, { cookie })).status).toBe(200);
    await b.core.stop();
  });

  test("with a public address set, signing in on the local address still works; another site does not", async () => {
    const b = await boot({ PUBLIC_URL: "https://tv.example.test" });
    await b.json("POST", "/api/v1/setup", { ...ADMIN, code: b.code });
    const signIn = (url: string, origin: string) =>
      b.app.request(url, {
        method: "POST",
        // A browser that was signed in before sends cookies; Better Auth checks the Origin then.
        headers: { "content-type": "application/json", origin, cookie: "dimfall.session=old" },
        body: JSON.stringify({ username: ADMIN.username, password: ADMIN.password }),
      });
    const local = "http://192.168.1.20:8080";
    expect((await signIn(`${local}/api/auth/sign-in/username`, local)).status).toBe(200);
    const pub = "https://tv.example.test";
    expect((await signIn(`${local}/api/auth/sign-in/username`, pub)).status).toBe(200);
    const evil = "https://evil.example";
    expect((await signIn(`${local}/api/auth/sign-in/username`, evil)).status).toBe(403);
    await b.core.stop();
  });

  test("Better Auth's admin endpoints are closed over HTTP", async () => {
    const { json, core, admin } = await withAdmin();
    const [id] = core.authService.adminIds();
    for (const path of ["set-role", "remove-user", "ban-user", "update-user", "list-users"]) {
      const res = await json("POST", `/api/auth/admin/${path}`, { userId: id }, admin);
      expect(res.status).toBe(404);
    }
    expect((await json("GET", "/api/auth/admin/list-users", undefined, admin)).status).toBe(404);
    expect(core.authService.adminIds()).toEqual([id]);
    await core.stop();
  });

  test("a profile photo cannot be set from an address", async () => {
    const { json, core, admin } = await withAdmin();
    const image = { image: "https://tracker.example/p.png" };
    expect((await json("POST", "/api/auth/update-user", image, admin)).status).toBe(422);
    await core.stop();
  });

  test("once setup is done, the wizard never reopens", async () => {
    const { json, core } = await withAdmin();
    core.dbs.app.exec("UPDATE user SET role = 'member'");
    expect(await (await json("GET", "/api/v1/setup")).json()).toEqual({ required: false });
    await core.stop();
  });

  test("admin,member role lists count as admin", async () => {
    const { json, core, admin } = await withAdmin();
    core.dbs.app.exec("UPDATE user SET role = 'admin,member'");
    expect((await json("GET", "/api/v1/instance/settings", undefined, admin)).status).toBe(200);
    await core.stop();
  });

  test("public sign-up answers the same for a new and a taken address", async () => {
    const { json, core, code } = await boot({ MODE: "public" });
    await json("POST", "/api/v1/setup", {
      ...ADMIN,
      username: "operator",
      email: "op@example.test",
      code,
    });
    const first = await json("POST", "/api/auth/sign-up/email", ADMIN);
    // Same e-mail, new username: usernames are public by design (friend discovery), e-mail is not.
    const second = await json("POST", "/api/auth/sign-up/email", { ...ADMIN, username: "second" });
    expect(second.status).toBe(first.status);
    const shape = (o: unknown) => Object.keys(o as object).sort();
    expect(shape(await second.json())).toEqual(shape(await first.json()));
    await core.stop();
  });
});

describe("usernames", () => {
  test("an account without an e-mail address signs in by username only", async () => {
    const { json, core, admin, signIn } = await withAdmin();
    const { token } = (await (await json("POST", "/api/v1/invites", {}, admin)).json()) as {
      token: string;
    };
    const res = await json("POST", `/api/v1/invites/by-token/${token}/accept`, {
      name: "No Mail",
      username: "Nomail",
      password: "long enough pw",
    });
    expect(res.status).toBe(201);
    await signIn("nomail", "long enough pw");
    await signIn("NOMAIL", "long enough pw");
    expect(core.dbs.app.prepare("SELECT email FROM user WHERE username = 'nomail'").get()).toEqual({
      email: "nomail@users.invalid",
    });
    await core.stop();
  });

  test("a taken username is refused and the invite stays usable", async () => {
    const { json, core, admin } = await withAdmin();
    const { token } = (await (await json("POST", "/api/v1/invites", {}, admin)).json()) as {
      token: string;
    };
    const res = await json("POST", `/api/v1/invites/by-token/${token}/accept`, {
      name: "Copy",
      username: "ROWAN",
      password: "long enough pw",
    });
    expect([409, 422]).toContain(res.status);
    expect((await json("GET", `/api/v1/invites/by-token/${token}`)).status).toBe(200);
    await core.stop();
  });
});
