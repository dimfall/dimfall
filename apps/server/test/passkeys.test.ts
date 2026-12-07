import { describe, expect, test } from "vitest";
import { boot, OPERATOR, SAM } from "./public-instance.ts";

type T = Awaited<ReturnType<typeof boot>>;
type Auth = Record<string, string>;

/** Sam signs up, confirms the address and signs in; returns the bearer header. */
async function samSignsIn(t: T) {
  await t.call("POST", "/api/auth/sign-up/email", SAM);
  const link = t.linkTo(SAM.email) as string;
  const u = new URL(link, "http://localhost");
  await t.call("GET", u.pathname + u.search);
  const r = await t.signIn("username", SAM.username, SAM.password);
  return { authorization: `Bearer ${r.headers.get("set-auth-token")}` };
}
const idOf = (t: T, username: string) =>
  (t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as { id: string })
    .id;
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;
const count = (t: T, sql: string) => (t.core.dbs.app.prepare(sql).get() as { n: number }).n;
/** A passkey row as the plugin stores it, for checks that need one without a real authenticator. */
const storePasskey = (t: T, id: string, userId: string) =>
  t.core.dbs.app
    .prepare(
      "INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, created_at) VALUES (?, 'Phone', 'pk', ?, ?, 0, 'singleDevice', 0, ?)",
    )
    .run(id, userId, `cred-${id}`, Date.now());
const options = (t: T, h: Auth, password: string) =>
  t.call("POST", "/api/v1/account/passkey-options", { password, name: "Phone" }, h);

describe("adding a passkey", () => {
  test("asks for the password first, then gives options bound to the public address", async () => {
    const t = await boot();
    const op = await t.operatorAuth();
    expect((await options(t, {}, OPERATOR.password)).status).toBe(401);
    const wrong = await options(t, op, "not my password");
    expect(wrong.status).toBe(403);
    expect((await json(wrong)).code).toBe("wrong_password");

    const r = await options(t, op, OPERATOR.password);
    expect(r.status).toBe(200);
    const o = await json(r);
    // The domain of PUBLIC_URL, never whatever a request claims to come from.
    expect(o.rp).toEqual({ id: "dimfall.example", name: "Dimfall" });
    expect(typeof o.challenge).toBe("string");
    // A passkey must prove the person (PIN, fingerprint, face), and be usable without a username.
    expect(o.authenticatorSelection).toMatchObject({
      residentKey: "required",
      userVerification: "required",
    });
    // The challenge travels back in a short-lived cookie.
    expect(r.headers.get("set-cookie") ?? "").toContain("passkey");
    await t.core.stop();
  });

  test("the raw options route is closed, and wrong passwords are limited", async () => {
    const t = await boot();
    const op = await t.operatorAuth();
    expect(
      (await t.call("GET", "/api/auth/passkey/generate-register-options", undefined, op)).status,
    ).toBe(404);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await options(t, op, `wrong ${i}`)).status);
    expect(statuses.at(-1)).toBe(429);
    await t.core.stop();
  });

  test("registering needs a session", async () => {
    const t = await boot();
    const r = await t.call("POST", "/api/auth/passkey/verify-registration", { response: {} });
    expect(r.status).toBe(401);
    await t.core.stop();
  });
});

describe("signing in with a passkey", () => {
  test("a forged answer for a real passkey is refused and gives no session", async () => {
    const t = await boot();
    await samSignsIn(t);
    storePasskey(t, "pk-sam", idOf(t, "sam"));
    const challenge = await t.call("GET", "/api/auth/passkey/generate-authenticate-options");
    expect(challenge.status).toBe(200);
    expect((await json(challenge)).rpId).toBe("dimfall.example");
    const clientData = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: "forged",
        origin: "https://dimfall.example",
      }),
    ).toString("base64url");
    const forged = await t.call(
      "POST",
      "/api/auth/passkey/verify-authentication",
      {
        response: {
          id: "cred-pk-sam",
          rawId: "cred-pk-sam",
          type: "public-key",
          response: { clientDataJSON: clientData, authenticatorData: "AA", signature: "AA" },
          clientExtensionResults: {},
        },
      },
      { cookie: challenge.headers.get("set-cookie") ?? "", origin: "https://dimfall.example" },
    );
    expect(forged.status).toBeGreaterThanOrEqual(400);
    expect(forged.headers.get("set-auth-token")).toBeNull();
    expect(
      count(
        t,
        "SELECT count(*) AS n FROM session WHERE user_id = (SELECT id FROM user WHERE username = 'sam')",
      ),
    ).toBe(1);
    await t.core.stop();
  });

  test("is rate limited per address", async () => {
    const t = await boot();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await t.call("POST", "/api/auth/passkey/verify-authentication", { response: {} });
      statuses.push(r.status);
    }
    expect(statuses.at(-1)).toBe(429);
    await t.core.stop();
  });

  test("without a public address there are no passkeys at all", async () => {
    const t = await boot({ env: { MODE: "selfhosted", PUBLIC_URL: "" } });
    expect((await json(await t.call("GET", "/api/v1/instance"))).passkeys).toBe(false);
    expect((await t.call("GET", "/api/auth/passkey/generate-authenticate-options")).status).toBe(
      404,
    );
    await t.core.stop();
  });
});

describe("my passkeys", () => {
  test("I see and remove only my own", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    storePasskey(t, "pk-sam", idOf(t, "sam"));
    storePasskey(t, "pk-op", idOf(t, "operator"));

    const mine = await t.call("GET", "/api/auth/passkey/list-user-passkeys", undefined, sam);
    const list = (await mine.json()) as { id: string }[];
    expect(list.map((p) => p.id)).toEqual(["pk-sam"]);
    expect((await t.call("GET", "/api/auth/passkey/list-user-passkeys")).status).toBe(401);

    const theirs = await t.call("POST", "/api/auth/passkey/delete-passkey", { id: "pk-op" }, sam);
    expect(theirs.status).toBeGreaterThanOrEqual(400);
    expect(count(t, "SELECT count(*) AS n FROM passkey WHERE id = 'pk-op'")).toBe(1);
    expect(
      (await t.call("POST", "/api/auth/passkey/delete-passkey", { id: "pk-sam" }, sam)).status,
    ).toBe(200);
    expect(count(t, "SELECT count(*) AS n FROM passkey WHERE id = 'pk-sam'")).toBe(0);
    await t.core.stop();
  });

  test("a credential is stored once: a copy of someone else's ID cannot be added", async () => {
    const t = await boot();
    await samSignsIn(t);
    storePasskey(t, "pk-sam", idOf(t, "sam"));
    expect(() =>
      t.core.dbs.app
        .prepare(
          "INSERT INTO passkey (id, public_key, user_id, credential_id, counter, device_type, backed_up) VALUES ('copy', 'pk', ?, 'cred-pk-sam', 0, 'singleDevice', 0)",
        )
        .run(idOf(t, "operator")),
    ).toThrow(/UNIQUE/);
    await t.core.stop();
  });

  test("a password reset removes them: a stolen session cannot leave one behind", async () => {
    const t = await boot();
    await samSignsIn(t);
    storePasskey(t, "pk-sam", idOf(t, "sam"));
    await t.call("POST", "/api/auth/request-password-reset", {
      email: SAM.email,
      redirectTo: "/reset-password",
    });
    const link = t.linkTo(SAM.email) as string;
    const token =
      /reset-password\/([^?]+)/.exec(link)?.[1] ??
      new URL(link, "http://x").searchParams.get("token");
    const reset = await t.call("POST", "/api/auth/reset-password", {
      token,
      newPassword: "a brand new password",
    });
    expect(reset.status).toBe(200);
    expect(count(t, "SELECT count(*) AS n FROM passkey")).toBe(0);
    await t.core.stop();
  });

  test("they go with the account, are never part of the export, and old challenges are cleared", async () => {
    const t = await boot();
    const sam = await samSignsIn(t);
    storePasskey(t, "pk-sam", idOf(t, "sam"));
    const doc = await (await t.call("GET", "/api/v1/account/export", undefined, sam)).text();
    expect(doc).not.toContain("pk-sam");
    expect(doc).not.toMatch(/public_?key/i);
    t.core.dbs.app
      .prepare(
        "INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES ('old', 'x', 'y', ?, 1, 1)",
      )
      .run(Date.now() - 60_000);
    t.core.accounts.eraseNow(idOf(t, "sam"));
    t.core.accounts.eraseDue();
    expect(count(t, "SELECT count(*) AS n FROM passkey")).toBe(0);
    expect(count(t, "SELECT count(*) AS n FROM verification WHERE id = 'old'")).toBe(0);
    await t.core.stop();
  });
});
