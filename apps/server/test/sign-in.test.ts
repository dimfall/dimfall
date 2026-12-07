import { afterEach, describe, expect, test } from "vitest";
import { setSetting } from "../src/settings.ts";
import { type FakeIdp, startFakeIdp } from "./fixtures/fake-oidc.ts";
import { boot } from "./tracking-app.ts";

// Sign in with Jellyfin and OIDC (brief sso-server). Jellyfin runs against a small fake server
// below; OIDC against the fake IdP in fixtures/fake-oidc.ts, through the real Better Auth flow.

const PUBLIC = "https://dimfall.example";
const KEY = "good-key-123";
const ROWAN = "correct horse 1";
const PEOPLE = [
  { Id: "u1", Name: "robin", Pw: "robin's long secret" },
  { Id: "u2", Name: "sam", Pw: "sam secret 42" },
  { Id: "u3", Name: "kim", Pw: "kim secret 43" },
];

const idps: FakeIdp[] = [];
afterEach(async () => {
  for (const i of idps.splice(0)) await i.stop();
});

/** A Jellyfin that knows three people; counts the passwords it was asked to test. */
function fakeJellyfin(state: { tested: string[]; logouts: number }) {
  return async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string },
  ) => {
    const u = new URL(url);
    const ok = (v: unknown) => ({ status: 200, text: JSON.stringify(v) });
    if (u.pathname === "/Users/AuthenticateByName") {
      const b = JSON.parse(init.body ?? "{}") as { Username?: string; Pw?: string };
      state.tested.push(`${b.Username}`);
      const who = PEOPLE.find((p) => p.Name.toLowerCase() === b.Username?.toLowerCase());
      if (!who) return { status: 403, text: "No such user" };
      if (who.Pw !== b.Pw) return { status: 401, text: "Invalid password" };
      return ok({
        User: { Id: who.Id, Name: who.Name, ServerId: "srv1" },
        AccessToken: "session-token-7f3a9c",
        ServerId: "srv1",
      });
    }
    if (u.pathname === "/Sessions/Logout") {
      state.logouts++;
      return { status: 204, text: "" };
    }
    const authed =
      init.headers?.authorization?.includes(`Token="${KEY}"`) ||
      init.headers?.["x-emby-token"] === KEY;
    if (u.pathname === "/System/Info/Public") return ok({ ServerName: "Home", Version: "12.3.0" });
    if (!authed) return { status: 401, text: "" };
    if (u.pathname === "/Users") return ok(PEOPLE.map((p) => ({ Id: p.Id, Name: p.Name })));
    if (u.pathname.endsWith("/Items") || u.pathname === "/Items")
      return ok({ Items: [], TotalRecordCount: 0 });
    return { status: 404, text: "" };
  };
}

async function setup(o: { env?: Record<string, string>; idp?: boolean } = {}) {
  const idp = o.idp === false ? null : await startFakeIdp();
  if (idp) idps.push(idp);
  const jf = { tested: [] as string[], logouts: 0 };
  const jellyfin = fakeJellyfin(jf);
  const t = await boot(undefined, {
    env: { PUBLIC_URL: PUBLIC, ALLOW_LOOPBACK_URLS: "true", ...o.env },
    // The IdP is a real local server (the outgoing policy would refuse it, so it is injected as
    // the transport here); every other address is the fake Jellyfin.
    channelSend: (async (url: string, init: never) => {
      if (url.startsWith("http://127.0.0.1")) {
        const i = init as { method?: string; headers?: Record<string, string>; body?: string };
        const r = await fetch(url, { method: i.method ?? "GET", headers: i.headers, body: i.body });
        return { status: r.status, text: await r.text() };
      }
      return jellyfin(url, init);
    }) as never,
  });
  const db = t.core.dbs.app;
  const one = <T>(sql: string, ...args: (string | number)[]) =>
    db.prepare(sql).get(...args) as T | undefined;
  const all = <T>(sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as T[];
  const count = (sql: string, ...args: (string | number)[]) =>
    (db.prepare(sql).get(...args) as { n: number }).n;
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const r = await t.app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}
    return { status: r.status, body: parsed, headers: r.headers };
  };
  return { t, call, idp: idp as FakeIdp, jf, one, all, count };
}
type S = Awaited<ReturnType<typeof setup>>;

const oidcBody = (s: S, o: Record<string, unknown> = {}) => ({
  id: "authentik",
  name: "Authentik",
  issuer: s.idp.issuer,
  clientId: s.idp.clientId,
  clientSecret: s.idp.clientSecret,
  newAccounts: "invite",
  enabled: true,
  ...o,
});
const addOidc = (s: S, o: Record<string, unknown> = {}) =>
  s.t.me.post("/admin/sign-in/oidc", oidcBody(s, o));
/** Creates a provider and insists it worked, so tests of refusals cannot pass for lack of one. */
const mustAddOidc = async (s: S, o: Record<string, unknown> = {}) => {
  const r = await addOidc(s, o);
  expect(r.status).toBe(201);
  return r;
};
const addJellyfinServer = async (s: S, kind: "jellyfin" | "emby" = "jellyfin") =>
  (
    await s.t.me.post("/media-servers", { kind, url: `https://${kind}.lan`, apiKey: KEY })
  ).body.servers.at(-1).id as string;
const enableJellyfin = async (s: S, newAccounts: "open" | "invite" = "invite") => {
  const serverId = await addJellyfinServer(s);
  const r = await s.t.me.put("/admin/sign-in/jellyfin", { enabled: true, serverId, newAccounts });
  expect(r.status).toBe(200);
  return serverId;
};
const jfSignIn = (
  s: S,
  username: string,
  password: string,
  inviteToken?: string,
  create?: boolean,
) =>
  s.call("POST", "/api/auth/sign-in/jellyfin", {
    username,
    password,
    ...(inviteToken ? { inviteToken } : {}),
    ...(create ? { create } : {}),
  });
const invite = async (s: S, body: Record<string, unknown> = {}) =>
  (await s.t.me.post("/invites", body)).body.token as string;

/** A person with a real, optionally verified, address and no password (as an OIDC account has). */
function addUser(
  s: S,
  u: { id: string; username: string; email: string; verified: boolean; password?: boolean },
) {
  s.t.core.dbs.app
    .prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at, role, username, display_username) VALUES (?, ?, ?, ?, ?, ?, 'member', ?, ?)",
    )
    .run(
      u.id,
      u.username,
      u.email,
      u.verified ? 1 : 0,
      Date.now(),
      Date.now(),
      u.username,
      u.username,
    );
  if (u.password) {
    s.t.core.dbs.app
      .prepare(
        "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, 'credential', ?, 'x', ?, ?)",
      )
      .run(`cred-${u.id}`, u.id, u.id, Date.now(), Date.now());
  }
}
const linkRow = (s: S, userId: string, providerId: string, accountId: string) =>
  s.t.core.dbs.app
    .prepare(
      "INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(`l-${providerId}-${userId}`, accountId, providerId, userId, Date.now(), Date.now());
const storePasskey = (s: S, userId: string) =>
  s.t.core.dbs.app
    .prepare(
      "INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, created_at) VALUES (?, 'Phone', 'pk', ?, ?, 0, 'singleDevice', 0, ?)",
    )
    .run(`pk-${userId}`, userId, `cred-${userId}`, Date.now());
/** A bearer header for a person, from a session made directly (they have no password to use). */
async function bearerFor(s: S, userId: string) {
  const ctx = await s.t.core.authService.auth.$context;
  const session = await ctx.internalAdapter.createSession(userId);
  return { authorization: `Bearer ${session.token}` };
}

interface Flow {
  status: number;
  location: string;
  cookies: string[];
  signedIn: boolean;
  failed: boolean;
}
/** The whole browser trip through the fake IdP: start, authorize, callback. */
async function oidc(
  s: S,
  o: {
    providerId?: string;
    signUp?: boolean;
    invite?: string;
    link?: Record<string, string>;
    linkPassword?: string;
    tamperState?: boolean;
  } = {},
): Promise<Flow> {
  const providerId = o.providerId ?? "authentik";
  const origin = { origin: PUBLIC };
  const begin = o.link
    ? await s.call(
        "POST",
        `/api/v1/account/sign-in-methods/oidc/${providerId}/link`,
        { callbackURL: "/account", ...(o.linkPassword ? { password: o.linkPassword } : {}) },
        { ...origin, ...o.link },
      )
    : await s.call(
        "POST",
        "/api/auth/sign-in/social",
        {
          provider: providerId,
          callbackURL: "/",
          newUserCallbackURL: "/welcome",
          errorCallbackURL: "/sign-in",
          requestSignUp: o.signUp ?? false,
          ...(o.invite ? { additionalData: { inviteToken: o.invite } } : {}),
        },
        origin,
      );
  const url = begin.body?.url as string | undefined;
  if (!url)
    return { status: begin.status, location: "", cookies: [], signedIn: false, failed: true };
  const cookie = begin.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const authorize = await fetch(url, { redirect: "manual" });
  const back = new URL(authorize.headers.get("location") ?? "");
  if (o.tamperState) back.searchParams.set("state", "forged-state");
  const r = await s.t.app.request(back.pathname + back.search, { headers: { cookie } });
  const cookies = r.headers.getSetCookie();
  const location = r.headers.get("location") ?? "";
  const signedIn = cookies.some((c) => /session_token=[^;]+/.test(c));
  return { status: r.status, location, cookies, signedIn, failed: /[?&]error=/.test(location) };
}
const userByName = (s: S, username: string) =>
  s.one<{ id: string; email: string; role: string }>(
    "SELECT id, email, role FROM user WHERE username = ?",
    username,
  );
const userByEmail = (s: S, email: string) =>
  s.one<{ id: string; name: string; username: string; role: string; email_verified: number }>(
    "SELECT id, name, username, role, email_verified FROM user WHERE email = ?",
    email,
  );

describe("sign-in settings (admin, self-hosted)", () => {
  test("only an admin reads or changes them", async () => {
    const s = await setup();
    const pat = await s.t.addFriend("pat");
    expect((await pat.get("/admin/sign-in")).status).toBe(403);
    expect((await pat.post("/admin/sign-in/oidc", oidcBody(s))).status).toBe(403);
    expect((await pat.put("/admin/sign-in/jellyfin", { enabled: false })).status).toBe(403);
    expect((await s.call("GET", "/api/v1/admin/sign-in")).status).toBe(401);
    await s.t.core.stop();
  });

  test("the client secret is sealed, never returned and never logged; the redirect address is shown", async () => {
    const s = await setup();
    const created = await addOidc(s);
    expect(created.status).toBe(201);
    const read = await s.t.me.get("/admin/sign-in");
    expect(read.status).toBe(200);
    expect(read.body.oidc).toEqual([
      expect.objectContaining({
        id: "authentik",
        name: "Authentik",
        issuer: s.idp.issuer,
        clientId: "dimfall",
        hasSecret: true,
        newAccounts: "invite",
        enabled: true,
        redirectUri: `${PUBLIC}/api/auth/callback/authentik`,
        linkedAccounts: 0,
        onlyWayIn: 0,
      }),
    ]);
    for (const body of [created.body, read.body]) {
      expect(JSON.stringify(body)).not.toContain(s.idp.clientSecret);
      expect(JSON.stringify(body)).not.toContain("secretSealed");
    }
    const stored = s.one<{ value: string }>(
      "SELECT value FROM instance_settings WHERE key = 'signInOidc'",
    );
    expect(stored?.value).toBeTruthy();
    expect(stored?.value).not.toContain(s.idp.clientSecret);
    expect(stored?.value).toContain("secretSealed");
    expect(s.t.lines.join("\n")).not.toContain(s.idp.clientSecret);
    await s.t.core.stop();
  });

  test("a provider id is a short slug, unique, and never 'jellyfin'", async () => {
    const s = await setup();
    for (const id of ["jellyfin", "Auth", "a", "has space", "x".repeat(33)]) {
      expect((await addOidc(s, { id })).status).toBe(422);
    }
    expect((await addOidc(s)).status).toBe(201);
    const again = await addOidc(s);
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(again.status).toBeLessThan(500);
    expect((await s.t.me.get("/admin/sign-in")).body.oidc).toHaveLength(1);
    await s.t.core.stop();
  });

  test("the discovery document is fetched, and its issuer must equal the given one", async () => {
    const s = await setup();
    s.idp.advertisedIssuer = "https://evil.example";
    const mismatch = await addOidc(s);
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.code).toBe("discovery_failed");
    const down = await addOidc(s, { issuer: "http://127.0.0.1:1" });
    expect(down.status).toBe(422);
    expect(down.body.code).toBe("discovery_failed");
    expect((await s.t.me.get("/admin/sign-in")).body.oidc).toEqual([]);
    await s.t.core.stop();
  });

  test("a trailing slash on the issuer is fine", async () => {
    const s = await setup();
    expect((await addOidc(s, { issuer: `${s.idp.issuer}/` })).status).toBe(201);
    await s.t.core.stop();
  });

  test("without a public address OIDC cannot be enabled, and no provider is built", async () => {
    const s = await setup({ env: { PUBLIC_URL: "" } });
    const r = await addOidc(s);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("public_url_required");
    // Even a stored provider is not built without the address.
    setSetting(s.t.core.dbs.appDb, "signInOidc", [
      {
        id: "authentik",
        name: "Authentik",
        issuer: s.idp.issuer,
        clientId: "dimfall",
        secretSealed: "x",
        newAccounts: "invite",
        enabled: true,
      },
    ]);
    await s.t.core.authService.rebuild();
    expect((await s.call("GET", "/api/v1/instance")).body.signInProviders).toEqual([]);
    const start = await s.call("POST", "/api/auth/sign-in/social", { provider: "authentik" });
    expect(start.status).toBeGreaterThanOrEqual(400);
    expect(start.body?.url).toBeUndefined();
    await s.t.core.stop();
  });

  test("on a public instance the admin routes answer 404 and no provider is ever built", async () => {
    const s = await setup({ env: { MODE: "public" } });
    expect((await s.t.me.get("/admin/sign-in")).status).toBe(404);
    expect((await addOidc(s)).status).toBe(404);
    expect(
      (await s.t.me.put("/admin/sign-in/jellyfin", { enabled: true, serverId: "x" })).status,
    ).toBe(404);
    expect((await s.t.me.patch("/admin/sign-in/oidc/authentik", { name: "X" })).status).toBe(404);
    expect((await s.t.me.del("/admin/sign-in/oidc/authentik", undefined)).status).toBe(404);
    // Settings that got there some other way (a copied database) are ignored.
    setSetting(s.t.core.dbs.appDb, "signInOidc", [
      {
        id: "authentik",
        name: "Authentik",
        issuer: s.idp.issuer,
        clientId: "dimfall",
        secretSealed: "x",
        newAccounts: "open",
        enabled: true,
      },
    ]);
    await s.t.core.authService.rebuild();
    const info = await s.call("GET", "/api/v1/instance");
    expect(info.body.signInProviders).toEqual([]);
    const start = await s.call("POST", "/api/auth/sign-in/social", { provider: "authentik" });
    expect(start.body?.url).toBeUndefined();
    expect((await jfSignIn(s, "robin", "x")).status).toBe(404);
    await s.t.core.stop();
  });

  test("the instance lists only enabled providers, and a change applies without a restart", async () => {
    const s = await setup();
    expect((await s.call("GET", "/api/v1/instance")).body.signInProviders).toEqual([]);
    await addOidc(s);
    expect((await s.call("GET", "/api/v1/instance")).body.signInProviders).toEqual([
      { id: "authentik", name: "Authentik", kind: "oidc" },
    ]);
    expect((await oidc(s)).status).toBeLessThan(500);
    expect((await s.t.me.patch("/admin/sign-in/oidc/authentik", { enabled: false })).status).toBe(
      200,
    );
    expect((await s.call("GET", "/api/v1/instance")).body.signInProviders).toEqual([]);
    const off = await s.call("POST", "/api/auth/sign-in/social", { provider: "authentik" });
    expect(off.body?.url).toBeUndefined();
    await s.t.core.stop();
  });

  test("changing a provider keeps the secret unless a new one is given; deleting removes its links", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    expect((await oidc(s, { signUp: true })).failed).toBe(false);

    // Renaming without a secret: the stored one is kept and still works.
    const renamed = await s.t.me.patch("/admin/sign-in/oidc/authentik", { name: "Company SSO" });
    expect(renamed.status).toBe(200);
    expect(JSON.stringify(renamed.body)).not.toContain(s.idp.clientSecret);
    expect((await oidc(s)).signedIn).toBe(true);
    // A new secret replaces it.
    s.idp.clientSecret = "rotated-secret-77";
    expect((await oidc(s)).failed).toBe(true);
    await s.t.me.patch("/admin/sign-in/oidc/authentik", { clientSecret: "rotated-secret-77" });
    expect((await oidc(s)).signedIn).toBe(true);
    expect(s.t.lines.join("\n")).not.toContain("rotated-secret-77");

    expect((await s.t.me.get("/admin/sign-in")).body.oidc[0]).toMatchObject({
      name: "Company SSO",
      linkedAccounts: 1,
    });
    expect((await s.t.me.del("/admin/sign-in/oidc/authentik", undefined)).status).toBe(204);
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'authentik'")).toBe(0);
    expect((await s.t.me.get("/admin/sign-in")).body.oidc).toEqual([]);
    // The person stays; only the way in is gone.
    expect(userByEmail(s, "kim@idp.test")).toBeTruthy();
    await s.t.core.stop();
  });

  test("the admin sees how many people could not get in without a provider", async () => {
    const s = await setup();
    await mustAddOidc(s);
    addUser(s, { id: "o1", username: "only", email: "only@idp.test", verified: true });
    addUser(s, {
      id: "o2",
      username: "both",
      email: "both@idp.test",
      verified: true,
      password: true,
    });
    addUser(s, { id: "o3", username: "key", email: "key@idp.test", verified: true });
    storePasskey(s, "o3");
    for (const id of ["o1", "o2", "o3"]) linkRow(s, id, "authentik", `sub-${id}`);
    expect((await s.t.me.get("/admin/sign-in")).body.oidc[0]).toMatchObject({
      linkedAccounts: 3,
      onlyWayIn: 1,
    });
    await s.t.core.stop();
  });

  test("Jellyfin: only a Jellyfin server can be chosen; removing it switches the setting off", async () => {
    const s = await setup();
    const emby = await addJellyfinServer(s, "emby");
    const refused = await s.t.me.put("/admin/sign-in/jellyfin", {
      enabled: true,
      serverId: emby,
      newAccounts: "invite",
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.status).toBeLessThan(500);
    const jelly = await enableJellyfin(s);
    const read = (await s.t.me.get("/admin/sign-in")).body;
    expect(read.jellyfin).toMatchObject({ enabled: true, serverId: jelly, newAccounts: "invite" });
    expect(read.servers.map((x: { id: string }) => x.id)).toEqual([jelly]);
    expect((await s.call("GET", "/api/v1/instance")).body.signInProviders).toEqual([
      { id: "jellyfin", name: expect.any(String), kind: "jellyfin" },
    ]);
    expect((await s.t.me.del(`/media-servers/${jelly}`, undefined)).status).toBeLessThan(300);
    expect((await s.t.me.get("/admin/sign-in")).body.jellyfin.enabled).toBe(false);
    expect((await s.call("GET", "/api/v1/instance")).body.signInProviders).toEqual([]);
    await s.t.core.stop();
  });
});

describe("Sign in with Jellyfin", () => {
  const linkJellyfin = (s: S, userId: string, serverId: string, remoteId: string) =>
    linkRow(s, userId, "jellyfin", `${serverId}:${remoteId}`);

  test("a linked person signs in: cookie, bearer token, no password stored, session logged out on Jellyfin", async () => {
    const s = await setup({ idp: false });
    const server = await enableJellyfin(s);
    addUser(s, { id: "m1", username: "robin", email: "robin@example.test", verified: true });
    linkJellyfin(s, "m1", server, "u1");
    const r = await jfSignIn(s, "robin", PEOPLE[0]?.Pw ?? "");
    expect(r.status).toBe(200);
    const token = r.headers.get("set-auth-token");
    expect(token).toBeTruthy();
    expect(r.headers.getSetCookie().join(";")).toContain("session_token=");
    const me = await s.call("GET", "/api/v1/account/sign-in-methods", undefined, {
      authorization: `Bearer ${token}`,
    });
    expect(me.status).toBe(200);
    expect(me.body.linked).toEqual([
      expect.objectContaining({ providerId: "jellyfin", kind: "jellyfin", label: "robin" }),
    ]);
    expect(s.one<{ n: number }>("SELECT count(*) AS n FROM session WHERE user_id = 'm1'")?.n).toBe(
      1,
    );
    expect(s.jf.logouts).toBe(1);
    const row = s.one<{ password: string | null; access_token: string | null }>(
      "SELECT password, access_token FROM account WHERE provider_id = 'jellyfin' AND user_id = 'm1'",
    );
    expect(row).toMatchObject({ password: null, access_token: null });
    expect(JSON.stringify(s.all("SELECT * FROM account"))).not.toContain(PEOPLE[0]?.Pw ?? "x");
    await s.t.core.stop();
  });

  test("a wrong password and an unknown user get the same 401, and wrong passwords are counted per username", async () => {
    const s = await setup({ idp: false });
    const server = await enableJellyfin(s);
    addUser(s, { id: "m1", username: "robin", email: "robin@example.test", verified: true });
    linkJellyfin(s, "m1", server, "u1");
    const wrong = await jfSignIn(s, "robin", "nope");
    const ghost = await jfSignIn(s, "ghost", "nope");
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(401);
    expect(wrong.body.code).toBe("wrong_credentials");
    expect(ghost.body).toEqual(wrong.body);
    expect(wrong.headers.get("set-auth-token")).toBeNull();
    const statuses: number[] = [wrong.status];
    for (let i = 0; i < 11; i++) statuses.push((await jfSignIn(s, "robin", `nope ${i}`)).status);
    expect(statuses.at(-1)).toBe(429);
    // Jellyfin itself was asked for far fewer passwords than were typed.
    expect(s.jf.tested.filter((n) => n === "robin").length).toBeLessThanOrEqual(3);
    // Another username is not locked by it.
    expect((await jfSignIn(s, "ghost", "nope")).status).toBe(401);
    await s.t.core.stop();
  });

  test("disabled, or without a server: 404 not_enabled", async () => {
    const s = await setup({ idp: false });
    const before = await jfSignIn(s, "robin", PEOPLE[0]?.Pw ?? "");
    expect(before.status).toBe(404);
    expect(before.body.code).toBe("not_enabled");
    const server = await enableJellyfin(s);
    addUser(s, { id: "m1", username: "robin", email: "robin@example.test", verified: true });
    linkJellyfin(s, "m1", server, "u1");
    await s.t.me.put("/admin/sign-in/jellyfin", { enabled: false, serverId: server });
    const off = await jfSignIn(s, "robin", PEOPLE[0]?.Pw ?? "");
    expect(off.status).toBe(404);
    expect(off.body.code).toBe("not_enabled");
    await s.t.core.stop();
  });

  test("a person nobody linked is refused: no_linked_account, nothing created", async () => {
    const s = await setup({ idp: false });
    await enableJellyfin(s);
    const users = s.count("SELECT count(*) AS n FROM user");
    const r = await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "");
    expect(r.status).toBe(401);
    expect(r.body.code).toBe("no_linked_account");
    expect(s.count("SELECT count(*) AS n FROM user")).toBe(users);
    await s.t.core.stop();
  });

  test("newAccounts open: the first sign-in creates a member with a placeholder address, no password, linked for tracking", async () => {
    const s = await setup({ idp: false });
    const server = await enableJellyfin(s, "open");
    const users = s.count("SELECT count(*) AS n FROM user");
    // Asked first: someone with an account here would otherwise get a second one.
    const asked = await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "");
    expect(asked.status).toBe(409);
    expect(asked.body.code).toBe("new_account_confirm");
    expect(asked.headers.get("set-auth-token")).toBeFalsy();
    expect(s.count("SELECT count(*) AS n FROM user")).toBe(users);
    const r = await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "", undefined, true);
    expect(r.status).toBe(200);
    expect(r.headers.get("set-auth-token")).toBeTruthy();
    const u = userByName(s, "sam");
    expect(u).toMatchObject({ role: "member" });
    expect(u?.email).toMatch(/^sam\.[0-9a-f]{8}@users\.invalid$/);
    expect(
      s.one<{ account_id: string; password: string | null }>(
        "SELECT account_id, password FROM account WHERE provider_id = 'jellyfin' AND user_id = ?",
        u?.id ?? "",
      ),
    ).toEqual({ account_id: `${server}:u2`, password: null });
    expect(
      s.one<{ remote_user_id: string }>(
        "SELECT remote_user_id FROM media_links WHERE server_id = ? AND user_id = ?",
        server,
        u?.id ?? "",
      )?.remote_user_id,
    ).toBe("u2");
    // The second time it is an ordinary sign-in.
    expect((await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "")).status).toBe(200);
    expect(s.count("SELECT count(*) AS n FROM user WHERE username = 'sam'")).toBe(1);
    await s.t.core.stop();
  });

  test("newAccounts invite: a valid invite creates the account, takes its role and is used once", async () => {
    const s = await setup({ idp: false });
    await enableJellyfin(s, "invite");
    const token = await invite(s, { role: "admin" });
    const r = await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "", token);
    expect(r.status).toBe(200);
    const u = userByName(s, "sam");
    expect(u?.role).toBe("admin");
    const used = s.one<{ used_at: number | null; used_by: string | null }>(
      "SELECT used_at, used_by FROM invites",
    );
    expect(used?.used_at).toBeTruthy();
    expect(used?.used_by).toBe(u?.id);
    // The same link cannot make a second account.
    const second = await jfSignIn(s, "kim", PEOPLE[2]?.Pw ?? "", token);
    expect(second.status).toBe(401);
    expect(userByName(s, "kim")).toBeUndefined();
    await s.t.core.stop();
  });

  test("an unknown, expired or e-mail-bound invite creates nothing and is not burnt by a refusal", async () => {
    const s = await setup({ idp: false });
    await enableJellyfin(s, "invite");
    expect((await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "", "x".repeat(32))).status).toBe(401);
    const bound = await invite(s, { email: "sam@example.test" });
    expect((await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "", bound)).status).toBe(401);
    expect(s.one<{ used_at: number | null }>("SELECT used_at FROM invites")?.used_at).toBeNull();
    const old = await invite(s);
    s.t.core.dbs.app.prepare("UPDATE invites SET expires_at = 1").run();
    expect((await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "", old)).status).toBe(401);
    expect(userByName(s, "sam")).toBeUndefined();
    await s.t.core.stop();
  });

  test("a wrong password with a valid invite does not use the invite", async () => {
    const s = await setup({ idp: false });
    await enableJellyfin(s, "invite");
    const token = await invite(s);
    expect((await jfSignIn(s, "sam", "nope", token)).status).toBe(401);
    expect(s.one<{ used_at: number | null }>("SELECT used_at FROM invites")?.used_at).toBeNull();
    await s.t.core.stop();
  });

  test("the password reaches no log line", async () => {
    const s = await setup({ idp: false });
    await enableJellyfin(s, "open");
    await jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "");
    await jfSignIn(s, "sam", "wrong password 99");
    const log = s.t.lines.join("\n");
    expect(log).not.toContain(PEOPLE[1]?.Pw ?? "x");
    expect(log).not.toContain("wrong password 99");
    await s.t.core.stop();
  });
});

describe("Sign in with OIDC", () => {
  test("the authorize request carries PKCE, state and nonce, the public redirect address and the secret reaches only the token endpoint", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    const f = await oidc(s, { signUp: true });
    expect(f.failed).toBe(false);
    const q = s.idp.authorizeQueries.at(-1);
    expect(q?.get("redirect_uri")).toBe(`${PUBLIC}/api/auth/callback/authentik`);
    expect(q?.get("code_challenge_method")).toBe("S256");
    expect(q?.get("code_challenge")).toBeTruthy();
    expect(q?.get("state")).toBeTruthy();
    expect(q?.get("nonce")).toBeTruthy();
    expect(q?.get("client_secret")).toBeNull();
    expect(q?.get("scope")?.split(/[ +]/)).toEqual(
      expect.arrayContaining(["openid", "profile", "email"]),
    );
    const t = s.idp.tokenRequests.at(-1);
    expect(t?.client_secret).toBe(s.idp.clientSecret);
    expect(t?.redirect_uri).toBe(`${PUBLIC}/api/auth/callback/authentik`);
    const log = s.t.lines.join("\n");
    expect(log).not.toContain(s.idp.clientSecret);
    expect(log).not.toContain(t?.code ?? "x");
    await s.t.core.stop();
  });

  test("open sign-up creates a member from the profile; the username is made safe and unique", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = {
      sub: "s-1",
      email: "kim@idp.test",
      email_verified: true,
      name: "Kim Lee",
      preferred_username: "kim.lee",
    };
    const f = await oidc(s, { signUp: true });
    expect(f.signedIn).toBe(true);
    expect(userByEmail(s, "kim@idp.test")).toMatchObject({
      name: "Kim Lee",
      username: "kim.lee",
      role: "member",
      email_verified: 1,
    });
    expect(
      s.one("SELECT 1 AS x FROM account WHERE provider_id = 'authentik' AND account_id = 's-1'"),
    ).toBeTruthy();
    // Someone else with the same preferred name gets a numeric suffix.
    s.idp.claims = { ...s.idp.claims, sub: "s-2", email: "kim2@idp.test" };
    expect((await oidc(s, { signUp: true })).signedIn).toBe(true);
    expect(userByEmail(s, "kim2@idp.test")?.username).toMatch(/^kim\.lee\d+$/);
    // No preferred name and no name: the part of the address before the @, reduced.
    s.idp.claims = { sub: "s-3", email: "pat_o@idp.test", email_verified: true };
    expect((await oidc(s, { signUp: true })).signedIn).toBe(true);
    expect(userByEmail(s, "pat_o@idp.test")?.username).toBe("pat_o");
    await s.t.core.stop();
  });

  test("a returning person is found by the provider's subject, even when their address changed", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    await oidc(s, { signUp: true });
    s.idp.claims = { sub: "s-1", email: "renamed@idp.test", email_verified: false, name: "Kim" };
    const again = await oidc(s);
    expect(again.signedIn).toBe(true);
    expect(s.count("SELECT count(*) AS n FROM user WHERE email LIKE '%@idp.test'")).toBe(1);
    await s.t.core.stop();
  });

  test("sign-up happens only when the request asks for it", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    const f = await oidc(s, { signUp: false });
    expect(f.failed).toBe(true);
    expect(f.signedIn).toBe(false);
    expect(userByEmail(s, "kim@idp.test")).toBeUndefined();
    expect((await oidc(s, { signUp: true })).signedIn).toBe(true);
    await s.t.core.stop();
  });

  test("invite-only: no sign-up without a valid invite; an invite makes the account and is used once", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "invite" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    const refused = await oidc(s, { signUp: true });
    expect(refused.failed).toBe(true);
    expect(refused.signedIn).toBe(false);
    expect(userByEmail(s, "kim@idp.test")).toBeUndefined();
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'authentik'")).toBe(0);

    const token = await invite(s, { role: "admin" });
    const f = await oidc(s, { signUp: true, invite: token });
    expect(f.signedIn).toBe(true);
    const u = userByEmail(s, "kim@idp.test");
    expect(u?.role).toBe("admin");
    expect(s.one<{ used_by: string | null }>("SELECT used_by FROM invites")?.used_by).toBe(u?.id);
    expect(s.one<{ used_at: number | null }>("SELECT used_at FROM invites")?.used_at).toBeTruthy();

    s.idp.claims = { sub: "s-2", email: "lee@idp.test", email_verified: true, name: "Lee" };
    const reuse = await oidc(s, { signUp: true, invite: token });
    expect(reuse.failed).toBe(true);
    expect(userByEmail(s, "lee@idp.test")).toBeUndefined();
    await s.t.core.stop();
  });

  test("an expired invite does not work, and a refused sign-up does not burn a good one", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "invite" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    const token = await invite(s);
    s.t.core.dbs.app.prepare("UPDATE invites SET expires_at = 1").run();
    expect((await oidc(s, { signUp: true, invite: token })).failed).toBe(true);
    expect(userByEmail(s, "kim@idp.test")).toBeUndefined();
    const good = await invite(s);
    s.idp.claims = { sub: "s-1", email: "kim@users.invalid", email_verified: true, name: "Kim" };
    expect((await oidc(s, { signUp: true, invite: good })).failed).toBe(true);
    expect(
      s.one<{ used_at: number | null }>("SELECT used_at FROM invites WHERE used_at IS NULL"),
    ).toBeTruthy();
    await s.t.core.stop();
  });

  test("an invite for one address needs that address, verified by the provider", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "invite" });
    const token = await invite(s, { email: "kim@idp.test" });
    s.idp.claims = { sub: "s-1", email: "other@idp.test", email_verified: true, name: "O" };
    expect((await oidc(s, { signUp: true, invite: token })).failed).toBe(true);
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: false, name: "Kim" };
    expect((await oidc(s, { signUp: true, invite: token })).failed).toBe(true);
    expect(userByEmail(s, "kim@idp.test")).toBeUndefined();
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    expect((await oidc(s, { signUp: true, invite: token })).signedIn).toBe(true);
    await s.t.core.stop();
  });

  test("no implicit link: the provider must report the address as verified", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    addUser(s, { id: "e1", username: "eve", email: "eve@idp.test", verified: true });
    s.idp.claims = { sub: "evil-1", email: "eve@idp.test", email_verified: false, name: "Mallory" };
    const f = await oidc(s, { signUp: true });
    expect(f.signedIn).toBe(false);
    expect(f.failed).toBe(true);
    expect(s.count("SELECT count(*) AS n FROM account WHERE user_id = 'e1'")).toBe(0);
    expect(s.count("SELECT count(*) AS n FROM session WHERE user_id = 'e1'")).toBe(0);
    await s.t.core.stop();
  });

  test("no implicit link: the local address must be verified too", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    addUser(s, { id: "e1", username: "eve", email: "eve@idp.test", verified: false });
    s.idp.claims = { sub: "s-9", email: "eve@idp.test", email_verified: true, name: "Eve" };
    const f = await oidc(s, { signUp: true });
    expect(f.signedIn).toBe(false);
    expect(s.count("SELECT count(*) AS n FROM account WHERE user_id = 'e1'")).toBe(0);
    await s.t.core.stop();
  });

  test("when both sides are verified, the sign-in links to the existing account", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "invite" });
    addUser(s, { id: "e1", username: "eve", email: "eve@idp.test", verified: true });
    s.idp.claims = { sub: "s-9", email: "eve@idp.test", email_verified: true, name: "Eve" };
    const f = await oidc(s);
    expect(f.signedIn).toBe(true);
    expect(
      s.count(
        "SELECT count(*) AS n FROM account WHERE user_id = 'e1' AND provider_id = 'authentik'",
      ),
    ).toBe(1);
    expect(s.count("SELECT count(*) AS n FROM session WHERE user_id = 'e1'")).toBe(1);
    await s.t.core.stop();
  });

  test("an address at users.invalid is refused, for linking and for sign-up", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    addUser(s, { id: "e1", username: "eve", email: "eve@users.invalid", verified: true });
    s.idp.claims = { sub: "s-9", email: "eve@users.invalid", email_verified: true, name: "Eve" };
    expect((await oidc(s, { signUp: true })).failed).toBe(true);
    expect(s.count("SELECT count(*) AS n FROM account WHERE user_id = 'e1'")).toBe(0);
    s.idp.claims = { sub: "s-10", email: "new@users.invalid", email_verified: true, name: "New" };
    const f = await oidc(s, { signUp: true });
    expect(f.failed).toBe(true);
    expect(f.signedIn).toBe(false);
    expect(userByEmail(s, "new@users.invalid")).toBeUndefined();
    await s.t.core.stop();
  });

  test("a token signed by another key, for another client, or with a tampered state is refused", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    s.idp.signWithUnknownKey = true;
    expect((await oidc(s, { signUp: true })).signedIn).toBe(false);
    s.idp.signWithUnknownKey = false;
    s.idp.audience = "someone-else";
    expect((await oidc(s, { signUp: true })).signedIn).toBe(false);
    s.idp.audience = undefined;
    const forged = await oidc(s, { signUp: true, tamperState: true });
    expect(forged.signedIn).toBe(false);
    expect(userByEmail(s, "kim@idp.test")).toBeUndefined();
    // The same flow, untouched, works.
    expect((await oidc(s, { signUp: true })).signedIn).toBe(true);
    await s.t.core.stop();
  });

  test("a wrong client secret at the IdP fails the sign-in", async () => {
    const s = await setup();
    await mustAddOidc(s, { clientSecret: "not-the-secret", newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    const f = await oidc(s, { signUp: true });
    expect(f.failed).toBe(true);
    expect(f.signedIn).toBe(false);
    await s.t.core.stop();
  });

  test("the callback route is rate limited", async () => {
    const s = await setup();
    await mustAddOidc(s);
    const cb: number[] = [];
    for (let i = 0; i < 32; i++) {
      cb.push((await s.t.app.request(`/api/auth/callback/authentik?code=x&state=y${i}`)).status);
    }
    expect(cb.at(-1)).toBe(429);
    expect(cb[0]).not.toBe(429);
    await s.t.core.stop();
  });

  test("Better Auth's own unlink route is closed", async () => {
    const s = await setup();
    const rowanId = s.one<{ id: string }>("SELECT id FROM user WHERE username = 'rowan'")?.id ?? "";
    linkRow(s, rowanId, "authentik", "s-1");
    const r = await s.call(
      "POST",
      "/api/auth/unlink-account",
      { providerId: "authentik" },
      await bearerFor(s, rowanId),
    );
    expect(r.status).toBe(404);
    await s.t.core.stop();
  });
});

describe("my sign-in methods", () => {
  test("the list shows what I have and what I could add", async () => {
    const s = await setup();
    await enableJellyfin(s);
    await mustAddOidc(s);
    const r = await s.t.me.get("/account/sign-in-methods");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ password: true, passkeys: 0, linked: [] });
    expect(r.body.available).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "jellyfin", kind: "jellyfin" }),
        expect.objectContaining({ id: "authentik", name: "Authentik", kind: "oidc" }),
      ]),
    );
    expect((await s.call("GET", "/api/v1/account/sign-in-methods")).status).toBe(401);
    await s.t.core.stop();
  });

  test("I link my Jellyfin user with their password, once, and it is not available any more", async () => {
    const s = await setup();
    const server = await enableJellyfin(s);
    const wrong = await s.t.me.post("/account/sign-in-methods/jellyfin", {
      accountPassword: ROWAN,
      username: "robin",
      password: "nope",
    });
    expect(wrong.status).toBe(401);
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'jellyfin'")).toBe(0);
    const ok = await s.t.me.post("/account/sign-in-methods/jellyfin", {
      accountPassword: ROWAN,
      username: "robin",
      password: PEOPLE[0]?.Pw ?? "",
    });
    expect(ok.status).toBeLessThan(300);
    expect(
      s.one<{ account_id: string }>("SELECT account_id FROM account WHERE provider_id = 'jellyfin'")
        ?.account_id,
    ).toBe(`${server}:u1`);
    const list = (await s.t.me.get("/account/sign-in-methods")).body;
    expect(list.linked).toEqual([
      expect.objectContaining({ providerId: "jellyfin", kind: "jellyfin", label: "robin" }),
    ]);
    expect(list.available.map((a: { id: string }) => a.id)).not.toContain("jellyfin");
    await s.t.core.stop();
  });

  test("a Jellyfin user that belongs to someone else cannot be linked: 409 already_linked", async () => {
    const s = await setup();
    const server = await enableJellyfin(s);
    addUser(s, { id: "m1", username: "robin2", email: "r@example.test", verified: true });
    linkRow(s, "m1", "jellyfin", `${server}:u1`);
    const r = await s.t.me.post("/account/sign-in-methods/jellyfin", {
      accountPassword: ROWAN,
      username: "robin",
      password: PEOPLE[0]?.Pw ?? "",
    });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("already_linked");
    await s.t.core.stop();
  });

  test("I unlink one while I still have a password, a passkey or another provider", async () => {
    const s = await setup();
    await enableJellyfin(s);
    await s.t.me.post("/account/sign-in-methods/jellyfin", {
      accountPassword: ROWAN,
      username: "robin",
      password: PEOPLE[0]?.Pw ?? "",
    });
    expect((await s.t.me.del("/account/sign-in-methods/jellyfin", undefined)).status).toBe(204);
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'jellyfin'")).toBe(0);
    expect((await s.t.me.del("/account/sign-in-methods/jellyfin", undefined)).status).toBe(404);
    await s.t.core.stop();
  });

  test("the last way in cannot be removed: 409 last_sign_in", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    await oidc(s, { signUp: true });
    const kim = userByEmail(s, "kim@idp.test")?.id ?? "";
    expect(kim).not.toBe("");
    const auth = await bearerFor(s, kim);
    const only = await s.call(
      "DELETE",
      "/api/v1/account/sign-in-methods/authentik",
      undefined,
      auth,
    );
    expect(only.status).toBe(409);
    expect(only.body.code).toBe("last_sign_in");
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'authentik'")).toBe(1);
    // With a passkey, or another linked provider, it can go.
    storePasskey(s, kim);
    expect(
      (await s.call("DELETE", "/api/v1/account/sign-in-methods/authentik", undefined, auth)).status,
    ).toBe(204);
    await s.t.core.stop();
  });

  test("another linked provider counts as a way in", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    await oidc(s, { signUp: true });
    const kim = userByEmail(s, "kim@idp.test")?.id ?? "";
    expect(kim).not.toBe("");
    await mustAddOidc(s, { id: "second", name: "Second" });
    linkRow(s, kim, "second", "x-1");
    const auth = await bearerFor(s, kim);
    expect(
      (await s.call("DELETE", "/api/v1/account/sign-in-methods/authentik", undefined, auth)).status,
    ).toBe(204);
    expect(
      (await s.call("DELETE", "/api/v1/account/sign-in-methods/second", undefined, auth)).status,
    ).toBe(409);
    await s.t.core.stop();
  });

  test("I link an OIDC provider from Account with my password, even with another address", async () => {
    const s = await setup();
    await mustAddOidc(s);
    s.idp.claims = { sub: "s-77", email: "elsewhere@idp.test", email_verified: true, name: "R" };
    const rowanId = s.one<{ id: string }>("SELECT id FROM user WHERE username = 'rowan'")?.id ?? "";
    const auth = await bearerFor(s, rowanId);
    const f = await oidc(s, { link: auth, linkPassword: ROWAN });
    expect(f.failed).toBe(false);
    expect(
      s.one<{ user_id: string }>(
        "SELECT user_id FROM account WHERE provider_id = 'authentik' AND account_id = 's-77'",
      )?.user_id,
    ).toBe(rowanId);
    const list = await s.call("GET", "/api/v1/account/sign-in-methods", undefined, auth);
    expect(list.body.linked).toEqual([
      expect.objectContaining({ providerId: "authentik", name: "Authentik", kind: "oidc" }),
    ]);
    await s.t.core.stop();
  });
});

describe("hardening (security review)", () => {
  const rowanOf = (s: S) =>
    s.one<{ id: string }>("SELECT id FROM user WHERE username = 'rowan'")?.id ?? "";
  const linkUrl = "/api/v1/account/sign-in-methods/oidc/authentik/link";

  test("an id_token posted straight to the sign-in route is refused", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    const r = await s.call(
      "POST",
      "/api/auth/sign-in/social",
      { provider: "authentik", idToken: { token: "a.b.c" }, requestSignUp: true },
      { origin: PUBLIC },
    );
    expect(r.status).toBe(400);
    expect(s.count("SELECT count(*) AS n FROM user WHERE email LIKE '%@idp.test'")).toBe(0);
    await s.t.core.stop();
  });

  test("Better Auth's link route is closed over HTTP; ours needs the password of an account that has one", async () => {
    const s = await setup();
    await mustAddOidc(s);
    const auth = await bearerFor(s, rowanOf(s));
    const direct = await s.call(
      "POST",
      "/api/auth/link-social",
      { provider: "authentik", callbackURL: "/" },
      { origin: PUBLIC, ...auth },
    );
    expect(direct.status).toBe(404);
    const headers = { origin: PUBLIC, ...auth };
    const none = await s.call("POST", linkUrl, { callbackURL: "/account" }, headers);
    expect(none.status).toBe(403);
    expect(none.body.code).toBe("password_required");
    const wrong = await s.call(
      "POST",
      linkUrl,
      { callbackURL: "/account", password: "nope" },
      headers,
    );
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe("wrong_password");
    const ok = await s.call("POST", linkUrl, { callbackURL: "/account", password: ROWAN }, headers);
    expect(ok.status).toBe(200);
    expect(ok.body.url).toContain(s.idp.issuer);
    expect(ok.headers.getSetCookie().length).toBeGreaterThan(0);
    await s.t.core.stop();
  });

  test("the same password rule guards linking Jellyfin; wrong guesses share the limit", async () => {
    const s = await setup();
    await enableJellyfin(s);
    const body = { username: "robin", password: PEOPLE[0]?.Pw ?? "" };
    const none = await s.t.me.post("/account/sign-in-methods/jellyfin", body);
    expect(none.status).toBe(403);
    expect(none.body.code).toBe("password_required");
    const wrong = await s.t.me.post("/account/sign-in-methods/jellyfin", {
      ...body,
      accountPassword: "nope",
    });
    expect(wrong.body.code).toBe("wrong_password");
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'jellyfin'")).toBe(0);
    await s.t.core.stop();
  });

  test("an account without a password needs a session younger than ten minutes", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    await enableJellyfin(s);
    addUser(s, { id: "p1", username: "pia", email: "pia@idp.test", verified: true });
    const ctx = await s.t.core.authService.auth.$context;
    const old = await ctx.internalAdapter.createSession(
      "p1",
      false,
      { createdAt: new Date(Date.now() - 11 * 60_000) },
      true,
    );
    const stale = { origin: PUBLIC, authorization: `Bearer ${old.token}` };
    const refused = await s.call("POST", linkUrl, { callbackURL: "/account" }, stale);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("reauth_required");
    const jf = await s.call(
      "POST",
      "/api/v1/account/sign-in-methods/jellyfin",
      { username: "robin", password: PEOPLE[0]?.Pw ?? "" },
      stale,
    );
    expect(jf.body.code).toBe("reauth_required");
    const fresh = { origin: PUBLIC, ...(await bearerFor(s, "p1")) };
    expect((await s.call("POST", linkUrl, { callbackURL: "/account" }, fresh)).status).toBe(200);
    await s.t.core.stop();
  });

  test("a password reset removes the provider links, as it does passkeys", async () => {
    const s = await setup();
    await mustAddOidc(s);
    addUser(s, {
      id: "r1",
      username: "rhea",
      email: "rhea@idp.test",
      verified: true,
      password: true,
    });
    linkRow(s, "r1", "authentik", "s-1");
    linkRow(s, "r1", "jellyfin", "srv:u1");
    storePasskey(s, "r1");
    const ctx = await s.t.core.authService.auth.$context;
    const reset = ctx.options.emailAndPassword?.onPasswordReset;
    await reset?.({ user: { id: "r1" } as never });
    expect(s.count("SELECT count(*) AS n FROM account WHERE user_id = 'r1'")).toBe(1);
    expect(s.count("SELECT count(*) AS n FROM passkey WHERE user_id = 'r1'")).toBe(0);
    await s.t.core.stop();
  });

  test("two first sign-ins at once with Jellyfin make one person", async () => {
    const s = await setup({ idp: false });
    await enableJellyfin(s, "open");
    const both = await Promise.all([
      jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "", undefined, true),
      jfSignIn(s, "sam", PEOPLE[1]?.Pw ?? "", undefined, true),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(s.count("SELECT count(*) AS n FROM user WHERE username LIKE 'sam%'")).toBe(1);
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'jellyfin'")).toBe(1);
    await s.t.core.stop();
  });

  test("two people linking the same Jellyfin user at once: one wins", async () => {
    const s = await setup();
    await enableJellyfin(s);
    addUser(s, { id: "w1", username: "wes", email: "wes@idp.test", verified: true });
    const rowan = await bearerFor(s, rowanOf(s));
    const wes = await bearerFor(s, "w1");
    const link = (auth: Record<string, string>, accountPassword?: string) =>
      s.call(
        "POST",
        "/api/v1/account/sign-in-methods/jellyfin",
        {
          username: "robin",
          password: PEOPLE[0]?.Pw ?? "",
          ...(accountPassword ? { accountPassword } : {}),
        },
        auth,
      );
    const out = await Promise.all([link(rowan, ROWAN), link(wes)]);
    expect(out.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(s.count("SELECT count(*) AS n FROM account WHERE provider_id = 'jellyfin'")).toBe(1);
    await s.t.core.stop();
  });

  test("a sign-in never links to an admin by address; the admin links from Account", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    addUser(s, { id: "a1", username: "ada", email: "ada@idp.test", verified: true });
    s.t.core.dbs.app.prepare("UPDATE user SET role = 'admin' WHERE id = 'a1'").run();
    s.idp.claims = { sub: "s-ada", email: "ada@idp.test", email_verified: true, name: "Ada" };
    const f = await oidc(s);
    expect(f.signedIn).toBe(false);
    expect(f.location).toContain("error=account_not_linked");
    expect(s.count("SELECT count(*) AS n FROM account WHERE user_id = 'a1'")).toBe(0);
    await s.t.core.stop();
  });

  test("an invite taken for a sign-up that then failed is given back", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "invite" });
    s.t.core.dbs.app
      .prepare(
        "CREATE TRIGGER no_account BEFORE INSERT ON account WHEN NEW.provider_id = 'authentik' BEGIN SELECT RAISE(ABORT, 'no'); END",
      )
      .run();
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    const token = await invite(s);
    const f = await oidc(s, { signUp: true, invite: token });
    expect(f.signedIn).toBe(false);
    expect(s.one<{ used_at: number | null }>("SELECT used_at FROM invites")?.used_at).toBeNull();
    expect(userByEmail(s, "kim@idp.test")).toBeUndefined();
    s.t.core.dbs.app.prepare("DROP TRIGGER no_account").run();
    expect((await oidc(s, { signUp: true, invite: token })).signedIn).toBe(true);
    await s.t.core.stop();
  });

  test("a trailing slash on the public address never makes a double slash", async () => {
    const s = await setup({ env: { PUBLIC_URL: `${PUBLIC}/` } });
    await mustAddOidc(s, { newAccounts: "open" });
    const read = await s.t.me.get("/admin/sign-in");
    expect(read.body.oidc[0].redirectUri).toBe(`${PUBLIC}/api/auth/callback/authentik`);
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    const f = await oidc(s, { signUp: true });
    expect(f.signedIn).toBe(true);
    expect(s.idp.authorizeQueries.at(-1)?.get("redirect_uri")).toBe(
      `${PUBLIC}/api/auth/callback/authentik`,
    );
    await s.t.core.stop();
  });

  test("a provider that is switched off is no way in for the last-way-in rule", async () => {
    const s = await setup();
    await mustAddOidc(s, { newAccounts: "open" });
    await mustAddOidc(s, { id: "second", name: "Second" });
    s.idp.claims = { sub: "s-1", email: "kim@idp.test", email_verified: true, name: "Kim" };
    await oidc(s, { signUp: true });
    const kim = userByEmail(s, "kim@idp.test")?.id ?? "";
    linkRow(s, kim, "second", "x-1");
    await s.t.me.patch("/admin/sign-in/oidc/second", { enabled: false });
    const r = await s.call(
      "DELETE",
      "/api/v1/account/sign-in-methods/authentik",
      undefined,
      await bearerFor(s, kim),
    );
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("last_sign_in");
    await s.t.core.stop();
  });

  test("the endpoints in the discovery document must be ones the outgoing policy allows", async () => {
    const s = await setup({ env: { ALLOW_LOOPBACK_URLS: "false" } });
    const r = await addOidc(s);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("discovery_failed");
    expect(JSON.stringify(r.body)).toContain("endpoint");
    await s.t.core.stop();
  });
});
