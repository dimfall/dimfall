import { statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../src/api/app.ts";
import { runBackup } from "../src/backup/backup.ts";
import { loadConfig } from "../src/config.ts";
import { start } from "../src/main.ts";
import { tempDir } from "./helpers.ts";

async function boot(env: Record<string, string> = {}, remote = "203.0.113.50") {
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", ...env });
  const core = await start(config, { log: () => {} });
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    remoteAddress: () => remote,
  });
  return { app, core };
}

test("a request body over the limit is refused with a problem, also on the auth routes", async () => {
  const { app, core } = await boot();
  const big = JSON.stringify({ pad: "x".repeat(2 * 1024 * 1024 + 10) });
  for (const path of ["/api/v1/setup/code", "/api/auth/sign-in/username"]) {
    const res = await app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: big,
    });
    expect(res.status).toBe(413);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
  }
  await core.stop();
});

test("every answer carries the security headers", async () => {
  const { app, core } = await boot();
  for (const path of ["/api/health", "/api/v1/instance", "/api/nothing", "/ical/x.ics"]) {
    const res = await app.request(path);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  }
  await core.stop();
});

const ADMIN = { name: "Rowan", username: "rowan", password: "correct horse 1" };

/** An instance with an admin, where the test chooses the peer address of every request. */
async function withAdmin() {
  const lines: string[] = [];
  let remote = "203.0.113.60";
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off" });
  const core = await start(config, { log: (l) => lines.push(l) });
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    remoteAddress: () => remote,
  });
  const json = (method: string, path: string, body?: unknown, headers = {}) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
  expect((await json("POST", "/api/v1/setup", { ...ADMIN, code })).status).toBe(201);
  return {
    app,
    core,
    json,
    from: (ip: string) => {
      remote = ip;
    },
  };
}

// Many password hashes: slow on a busy machine.
test("ten wrong passwords lock a name from that address, known or not; others can still sign in", {
  timeout: 20_000,
}, async () => {
  const { core, json, from } = await withAdmin();
  const attempt = (username: string, password: string, ip: string) => {
    from(ip);
    return json("POST", "/api/auth/sign-in/username", { username, password });
  };
  for (const name of ["rowan", "ghost"]) {
    for (let i = 1; i <= 10; i++) {
      expect((await attempt(name, "wrong password!", "198.51.100.7")).status).toBe(401);
    }
  }
  const known = await attempt("rowan", ADMIN.password, "198.51.100.7");
  const unknown = await attempt("ghost", ADMIN.password, "198.51.100.7");
  expect(known.status).toBe(429);
  expect(unknown.status).toBe(429);
  expect(await known.json()).toEqual(await unknown.json());
  // The person themselves, elsewhere, is not locked out by a stranger.
  expect((await attempt("rowan", ADMIN.password, "203.0.113.9")).status).toBe(200);
  await core.stop();
});

test("a hundred wrong passwords in an hour lock a name from every address", async () => {
  const { core, json, from } = await withAdmin();
  for (let i = 0; i < 100; i++) {
    from(`198.51.${100 + Math.floor(i / 9)}.${i % 9}`);
    await json("POST", "/api/auth/sign-in/username", {
      username: "rowan",
      password: "nope nope 1",
    });
  }
  from("203.0.113.9");
  const locked = await json("POST", "/api/auth/sign-in/username", {
    username: "rowan",
    password: ADMIN.password,
  });
  expect(locked.status).toBe(429);
  await core.stop();
}, 120_000);

test("a success clears the count", async () => {
  const { core, json, from } = await withAdmin();
  for (let i = 1; i <= 9; i++) {
    from(`198.51.100.${i}`);
    await json("POST", "/api/auth/sign-in/username", {
      username: "rowan",
      password: "nope nope 1",
    });
  }
  from("198.51.100.20");
  expect(
    (
      await json("POST", "/api/auth/sign-in/username", {
        username: "rowan",
        password: ADMIN.password,
      })
    ).status,
  ).toBe(200);
  from("198.51.100.21");
  expect(
    (
      await json("POST", "/api/auth/sign-in/username", {
        username: "rowan",
        password: "nope nope 1",
      })
    ).status,
  ).toBe(401);
  await core.stop();
});

test("sign-in is limited per address too: thirty tries in 15 minutes", async () => {
  const { core, json, from } = await withAdmin();
  from("198.51.100.99");
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) {
    statuses.push(
      (
        await json("POST", "/api/auth/sign-in/username", {
          username: `user${i}`,
          password: "x".repeat(12),
        })
      ).status,
    );
  }
  expect(statuses.slice(0, 30).every((s) => s === 401)).toBe(true);
  expect(statuses[30]).toBe(429);
  await core.stop();
  // Thirty password hashes: slow on a loaded machine.
}, 60_000);

test("password changes count wrong current passwords per account", async () => {
  const { core, json, from } = await withAdmin();
  from("198.51.100.1");
  const res = await json("POST", "/api/auth/sign-in/username", ADMIN);
  const bearer = { authorization: `Bearer ${res.headers.get("set-auth-token")}` };
  for (let i = 1; i <= 10; i++) {
    from(`198.51.100.${10 + i}`);
    const r = await json(
      "POST",
      "/api/auth/change-password",
      { currentPassword: "wrong wrong 1", newPassword: "another long one" },
      bearer,
    );
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).not.toBe(429);
  }
  from("198.51.100.40");
  const locked = await json(
    "POST",
    "/api/auth/change-password",
    { currentPassword: ADMIN.password, newPassword: "another long one" },
    bearer,
  );
  expect(locked.status).toBe(429);
  await core.stop();
});

test("wrong setup codes are counted per address, with a higher cap for the whole instance", async () => {
  const lines: string[] = [];
  let remote = "203.0.113.70";
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off" });
  const core = await start(config, { log: (l) => lines.push(l) });
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    remoteAddress: () => remote,
  });
  const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
  const tryCode = (c: string | undefined) =>
    app.request("/api/v1/setup/code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: c }),
    });
  for (let i = 0; i < 10; i++) expect((await tryCode("AAAA-AAAA-AAAA")).status).toBe(403);
  expect((await tryCode(code)).status).toBe(429);
  // Someone else on another address is not locked out by that, and the owner gets in.
  remote = "203.0.113.71";
  expect((await tryCode(code)).status).toBe(204);
  // Many addresses, 10 wrong each: after 50 wrong in all, everyone waits, a right code too.
  for (let n = 0; n < 5; n++) {
    remote = `203.0.113.${80 + n}`;
    for (let i = 0; i < 10; i++) await tryCode("AAAA-AAAA-AAAA");
  }
  remote = "203.0.113.99";
  expect((await tryCode(code)).status).toBe(429);
  await core.stop();
});

async function withProxy(env: Record<string, string>, peer: string) {
  const lines: string[] = [];
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off", ...env });
  const core = await start(config, { log: (l) => lines.push(l) });
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    system: core.system,
    remoteAddress: () => peer,
  });
  const json = (method: string, path: string, body?: unknown, headers = {}) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
  await json("POST", "/api/v1/setup", { ...ADMIN, code });
  return { core, json };
}

test("cookies are Secure over HTTPS through a trusted proxy, even without a public address", async () => {
  const via = await withProxy({ TRUSTED_PROXIES: "10.0.0.1" }, "10.0.0.1");
  const signIn = (b: typeof via, headers: Record<string, string>) =>
    b.json("POST", "/api/auth/sign-in/username", ADMIN, headers);
  const https = await signIn(via, {
    "x-forwarded-proto": "https",
    "x-forwarded-for": "198.51.100.5",
  });
  expect(https.status).toBe(200);
  expect(https.headers.getSetCookie().every((c) => /;\s*Secure/i.test(c))).toBe(true);
  expect(https.headers.getSetCookie().length).toBeGreaterThan(0);
  const plain = await signIn(via, { "x-forwarded-for": "198.51.100.6" });
  expect(plain.headers.getSetCookie().some((c) => /;\s*Secure/i.test(c))).toBe(false);
  await via.core.stop();

  // The same header from a peer that is not trusted counts for nothing.
  const direct = await withProxy({}, "198.51.100.9");
  const spoofed = await signIn(direct, { "x-forwarded-proto": "https" });
  expect(spoofed.headers.getSetCookie().some((c) => /;\s*Secure/i.test(c))).toBe(false);
  await direct.core.stop();
});

test("the System page warns when forwarded headers come from a peer that is not trusted", async () => {
  const { core, json } = await withProxy({}, "172.18.0.2");
  const first = await json("POST", "/api/auth/sign-in/username", ADMIN);
  const admin = { authorization: `Bearer ${first.headers.get("set-auth-token")}` };
  const before = await json("GET", "/api/v1/instance/system", undefined, admin);
  expect(before.status).toBe(200);
  expect((await before.json()).proxy).toEqual({ untrustedPeer: null, seenAt: null });
  await json("GET", "/api/v1/instance", undefined, { "x-forwarded-for": "198.51.100.5" });
  const after = await (await json("GET", "/api/v1/instance/system", undefined, admin)).json();
  expect(after.proxy.untrustedPeer).toBe("172.18.0.2");
  await core.stop();
});

// Windows has no file modes to check.
test.skipIf(process.platform === "win32")(
  "the data folder, databases and backups are private to the server's user",
  async () => {
    const dir = join(tempDir(), "data");
    const config = loadConfig({ DATA_DIR: dir, WORKER: "off" });
    const core = await start(config, { log: () => {} });
    const mode = (p: string) => statSync(p).mode & 0o777;
    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, "app.db"))).toBe(0o600);
    expect(mode(join(dir, "catalog.db"))).toBe(0o600);
    const name = await runBackup(core.dbs, dir, "manual");
    expect(mode(join(dir, "backups"))).toBe(0o700);
    expect(mode(join(dir, "backups", name))).toBe(0o700);
    for (const f of ["app.db", "catalog.db", "secret.key"]) {
      expect(mode(join(dir, "backups", name, f))).toBe(0o600);
    }
    await core.stop();
  },
);
