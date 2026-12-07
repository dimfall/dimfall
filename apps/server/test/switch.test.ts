import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** One browser: cookies kept between calls, as on a shared tablet. */
function device(t: Awaited<ReturnType<typeof boot>>) {
  const jar = new Map<string, string>();
  return async (method: string, path: string, body?: unknown) => {
    const r = await t.app.request(path, {
      method,
      headers: {
        "content-type": "application/json",
        // A browser says where a request comes from; this one is the app itself.
        origin: "http://localhost",
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const [k, ...v] = (pair ?? "").split("=");
      if (k) jar.set(k, v.join("="));
    }
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
}

async function twoOnOneTablet() {
  const t = await boot();
  // Sam joins through an invite, without signing in elsewhere (sign-ins are rate limited).
  const inv = await t.me.post("/invites", {});
  await t.app.request(`/api/v1/invites/by-token/${inv.body.token}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "sam", username: "sam", password: "another long one" }),
  });
  const tablet = device(t);
  await tablet("POST", "/api/auth/sign-in/username", {
    username: "rowan",
    password: "correct horse 1",
  });
  expect(
    (
      await tablet("POST", "/api/auth/sign-in/username", {
        username: "sam",
        password: "another long one",
      })
    ).status,
  ).toBe(200);
  return { t, tablet };
}

const who = async (tablet: ReturnType<typeof device>) =>
  (await tablet("GET", "/api/auth/get-session")).body.user.username;

describe("quick user switching on a shared device", () => {
  test("two accounts at once, no session tokens handed out, and switching changes who I am", async () => {
    const { t, tablet } = await twoOnOneTablet();
    expect(await who(tablet)).toBe("sam");
    const list = (await tablet("GET", "/api/v1/me/device-accounts")).body.items;
    expect(list.map((a: { user: { username: string } }) => a.user.username).sort()).toEqual([
      "rowan",
      "sam",
    ]);
    expect(JSON.stringify(list)).not.toMatch(/token/i);
    const rowan = list.find((a: { user: { username: string } }) => a.user.username === "rowan");
    const sw = await tablet("POST", "/api/v1/me/switch", { userId: rowan.user.id });
    expect(sw.status).toBe(204);
    expect(sw.body).toBeNull();
    expect(await who(tablet)).toBe("rowan");
    // Better Auth's own switch, its token list and revoke are closed: the PIN cannot be gone
    // around.
    expect((await tablet("GET", "/api/auth/multi-session/list-device-sessions")).status).toBe(404);
    expect(
      (await tablet("POST", "/api/auth/multi-session/set-active", { sessionToken: "x" })).status,
    ).toBe(404);
    await t.core.stop();
  });

  test("an account with a PIN asks for it, and waits after five wrong ones", async () => {
    const { t, tablet } = await twoOnOneTablet();
    // Sam (active) sets a PIN; then switch to Rowan and back.
    expect((await tablet("PUT", "/api/v1/me/switch-pin", { pin: "12a4" })).status).toBe(422);
    expect((await tablet("PUT", "/api/v1/me/switch-pin", { pin: "2468" })).body).toEqual({
      hasSwitchPin: true,
    });
    const list = (await tablet("GET", "/api/v1/me/device-accounts")).body.items;
    const id = (u: string) =>
      list.find((a: { user: { username: string } }) => a.user.username === u).user.id;
    expect(list.find((a: { user: { username: string } }) => a.user.username === "sam").hasPin).toBe(
      true,
    );
    await tablet("POST", "/api/v1/me/switch", { userId: id("rowan") });
    expect(await who(tablet)).toBe("rowan");

    expect((await tablet("POST", "/api/v1/me/switch", { userId: id("sam") })).body.code).toBe(
      "pin_required",
    );
    expect(
      (await tablet("POST", "/api/v1/me/switch", { userId: id("sam"), pin: "0000" })).body.code,
    ).toBe("pin_wrong");
    expect(
      (await tablet("POST", "/api/v1/me/switch", { userId: id("sam"), pin: "2468" })).status,
    ).toBe(204);
    expect(await who(tablet)).toBe("sam");

    await tablet("POST", "/api/v1/me/switch", { userId: id("rowan") });
    for (let i = 0; i < 5; i++) {
      await tablet("POST", "/api/v1/me/switch", { userId: id("sam"), pin: "1111" });
    }
    expect(
      (await tablet("POST", "/api/v1/me/switch", { userId: id("sam"), pin: "2468" })).status,
    ).toBe(429);
    await t.core.stop();
  });

  test("changing or removing a PIN needs the current PIN or the password", async () => {
    const { t, tablet } = await twoOnOneTablet();
    const put = (body: unknown) => tablet("PUT", "/api/v1/me/switch-pin", body);
    // The first PIN needs nothing: there is nothing to protect yet.
    expect((await put({ pin: "2468" })).status).toBe(200);
    expect((await put({ pin: "1357" })).body.code).toBe("current_pin_required");
    expect((await put({ pin: null })).status).toBe(403);
    expect((await put({ pin: "1357", currentPin: "0000" })).body.code).toBe("pin_wrong");
    expect((await put({ pin: "1357", password: "not my password" })).body.code).toBe(
      "wrong_password",
    );
    expect((await put({ pin: "1357", currentPin: "2468" })).body).toEqual({ hasSwitchPin: true });
    // Clearing with the password instead.
    expect((await put({ pin: null, password: "another long one" })).body).toEqual({
      hasSwitchPin: false,
    });
    await t.core.stop();
  });

  test("a switch from another site is refused (CSRF)", async () => {
    const { t, tablet } = await twoOnOneTablet();
    const list = (await tablet("GET", "/api/v1/me/device-accounts")).body.items;
    const rowan = list.find((a: { user: { username: string } }) => a.user.username === "rowan");
    const r = await t.app.request("/api/v1/me/switch", {
      method: "POST",
      headers: { "content-type": "text/plain", origin: "https://evil.example", cookie: "a=b" },
      body: JSON.stringify({ userId: rowan.user.id }),
    });
    expect(r.status).toBe(403);
    await t.core.stop();
  });
});
