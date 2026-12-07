import { describe, expect, test } from "vitest";
import type { OutgoingResponse, outgoing } from "../src/http/outgoing.ts";
import { boot as bootPublic } from "./public-instance.ts";
import { boot } from "./tracking-app.ts";

const REPO = "someone/dimfall";
const DAY = 24 * 3_600_000;

type Call = { url: string; headers: Record<string, string>; method: string | undefined };

/** A fake GitHub: answers in order (the last one repeats), and remembers every request. */
function fakeGithub(...answers: (OutgoingResponse | Error)[]) {
  const calls: Call[] = [];
  const send = (async (url: string, init: Parameters<typeof outgoing>[1]) => {
    calls.push({ url, headers: init.headers ?? {}, method: init.method });
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (!a) throw new Error("No answer");
    if (a instanceof Error) throw a;
    return a;
  }) as typeof outgoing;
  return { send, calls };
}

const release = (
  tag: string,
  o: { body?: string; prerelease?: boolean; draft?: boolean } = {},
) => ({
  tag_name: tag,
  name: tag,
  html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
  body: o.body ?? "## What's Changed\n* Things by someone",
  published_at: "2026-12-01T10:00:00Z",
  prerelease: o.prerelease ?? false,
  draft: o.draft ?? false,
});

const ok = (body: unknown, etag = '"abc"'): OutgoingResponse => ({
  status: 200,
  text: JSON.stringify(body),
  headers: { etag },
});

async function instance(
  answers: (OutgoingResponse | Error)[],
  o: { version?: string; repository?: string } = {},
) {
  const gh = fakeGithub(...answers);
  const t = await boot(Date.UTC(2026, 11, 1, 12), {
    updates: { send: gh.send, version: o.version ?? "1.0.0", repository: o.repository ?? REPO },
  });
  return { ...t, gh };
}

describe("the update check", () => {
  test("is off by default and makes no call at all until the admin switches it on", async () => {
    const t = await instance([ok(release("v1.1.0"))]);
    const s = await t.me.get("/instance/updates");
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({
      enabled: false,
      channel: "stable",
      state: "off",
      current: "1.0.0",
    });
    // Neither the daily job nor "Check now" reaches GitHub while it is off.
    await t.core.updates?.check();
    expect((await t.me.post("/instance/updates/check", {})).body.state).toBe("off");
    t.tick(3 * DAY);
    await t.core.updates?.check();
    expect(t.gh.calls).toHaveLength(0);
    await t.core.stop();
  });

  test("on: one request, no data about the instance, an update with its notes", async () => {
    const body = [
      "> [!IMPORTANT]",
      "> **This release changes the database** (1 new migration: `app/x`).",
      "",
      "## What's Changed",
      "* Calendar <b>week</b> by someone",
    ].join("\n");
    const t = await instance([ok(release("v1.1.0", { body }))]);
    const on = await t.me.patch("/instance/updates", { enabled: true });
    expect(on.body.enabled).toBe(true);
    // Switching on asks in the background; wait for it the way the job would.
    const s = await t.core.updates?.check();
    expect(t.gh.calls).toHaveLength(1);
    const [call] = t.gh.calls;
    expect(call?.url).toBe(`https://api.github.com/repos/${REPO}/releases/latest`);
    expect(call?.method).toBe("GET");
    // Nothing but what GitHub needs: no version, no instance ID, no cookie, no token.
    expect(Object.keys(call?.headers ?? {}).sort()).toEqual(["accept", "x-github-api-version"]);
    expect(JSON.stringify(call)).not.toContain("1.0.0");
    expect(s).toMatchObject({ state: "available", current: "1.0.0" });
    const shown = (await t.me.get("/instance/updates")).body;
    expect(shown.latest).toMatchObject({
      version: "1.1.0",
      url: `https://github.com/${REPO}/releases/tag/v1.1.0`,
      migrations: true,
      prerelease: false,
    });
    // Plain text without the warning, which the screen shows on its own; HTML stays text.
    expect(shown.latest.notes).not.toContain("This release changes the database");
    expect(shown.latest.notes).not.toContain("[!IMPORTANT]");
    expect(shown.latest.notes).toContain("What's Changed");
    expect(shown.latest.notes).toContain("<b>week</b>");
    await t.core.stop();
  });

  test("asks at most once a day, sends the ETag back, and a 304 keeps the answer", async () => {
    const t = await instance([
      ok(release("v1.0.0"), '"one"'),
      { status: 304, text: "", headers: {} },
      ok(release("v1.0.1"), '"two"'),
    ]);
    await t.me.patch("/instance/updates", { enabled: true });
    await t.core.updates?.check();
    expect((await t.me.get("/instance/updates")).body.state).toBe("current");

    // The hourly job, all day: no new request.
    for (let h = 0; h < 22; h++) {
      t.tick(3_600_000);
      await t.core.updates?.check();
    }
    expect(t.gh.calls).toHaveLength(1);

    t.tick(2 * 3_600_000);
    await t.core.updates?.check();
    expect(t.gh.calls).toHaveLength(2);
    expect(t.gh.calls[1]?.headers["if-none-match"]).toBe('"one"');
    const after304 = (await t.me.get("/instance/updates")).body;
    expect(after304).toMatchObject({ state: "current", checkedAt: t.now(), error: null });

    // "Check now" skips the daily wait, but not twice within a minute.
    t.tick(10 * 60_000);
    const now = await t.me.post("/instance/updates/check", {});
    expect(now.body).toMatchObject({ state: "available", latest: { version: "1.0.1" } });
    expect(t.gh.calls).toHaveLength(3);
    t.tick(30_000);
    await t.me.post("/instance/updates/check", {});
    expect(t.gh.calls).toHaveLength(3);
    await t.core.stop();
  });

  test("a rate limit waits until GitHub's reset, and a failure keeps what was known", async () => {
    const start = Date.UTC(2026, 11, 1, 12);
    // GitHub's reset, two hours after the request that hits the limit (a day after the first).
    const reset = Math.floor((start + DAY + 2 * 3_600_000) / 1000);
    const t = await instance([
      ok(release("v1.2.0")),
      {
        status: 403,
        text: "{}",
        headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) },
      },
      new Error("getaddrinfo ENOTFOUND api.github.com"),
    ]);
    await t.me.patch("/instance/updates", { enabled: true });
    await t.core.updates?.check();
    t.tick(DAY);
    const limited = await t.me.post("/instance/updates/check", {});
    expect(limited.body).toMatchObject({
      state: "available",
      error: "rate_limited",
      retryAt: reset * 1000,
      latest: { version: "1.2.0" },
    });
    t.tick(5 * 60_000);
    await t.me.post("/instance/updates/check", {});
    await t.core.updates?.check();
    expect(t.gh.calls).toHaveLength(2);

    t.tick(2 * 3_600_000);
    const failed = await t.me.post("/instance/updates/check", {});
    expect(t.gh.calls).toHaveLength(3);
    expect(failed.body).toMatchObject({ error: "failed", latest: { version: "1.2.0" } });
    // Logged without any detail about the instance.
    expect(t.lines.some((l) => l.startsWith("Update check failed"))).toBe(true);
    await t.core.stop();
  });

  test("an answer that does not fit the schema is a failure, not a crash", async () => {
    const t = await instance([
      ok({ tag_name: "v9.0.0", html_url: "https://evil.example/x" }),
      { status: 500, text: "oops", headers: {} },
    ]);
    await t.me.patch("/instance/updates", { enabled: true });
    expect(await t.core.updates?.check()).toMatchObject({ state: "failed", latest: null });
    t.tick(DAY);
    expect(await t.core.updates?.check()).toMatchObject({ state: "failed", error: "failed" });
    await t.core.stop();
  });

  test("the beta channel reads the list and offers the newest release, pre-releases too", async () => {
    const t = await instance([
      ok([
        release("v1.3.0-beta.2", { prerelease: true }),
        release("v1.4.0-beta.1", { prerelease: true, draft: true }),
        release("v1.2.0"),
        release("nightly"),
        release("v1.3.0-beta.10", { prerelease: true }),
      ]),
    ]);
    await t.me.patch("/instance/updates", { enabled: true, channel: "beta" });
    const s = await t.core.updates?.check();
    expect(t.gh.calls[0]?.url).toBe(`https://api.github.com/repos/${REPO}/releases?per_page=10`);
    expect(s).toMatchObject({
      channel: "beta",
      state: "available",
      latest: { version: "1.3.0-beta.10", prerelease: true },
    });
    await t.core.stop();
  });

  test("a channel chosen while a request is out gets its own answer", async () => {
    let release1: (() => void) | undefined;
    const gh = fakeGithub(
      ok(release("v1.1.0")),
      ok([release("v1.2.0-beta.1", { prerelease: true })]),
    );
    const slow = (async (url: string, init: Parameters<typeof outgoing>[1]) => {
      if (gh.calls.length === 0) await new Promise<void>((r) => (release1 = r));
      return gh.send(url, init, { publicInstance: false });
    }) as typeof outgoing;
    const t = await boot(Date.UTC(2026, 11, 1, 12), {
      updates: { send: slow, version: "1.0.0", repository: REPO },
    });
    await t.me.patch("/instance/updates", { enabled: true });
    const pending = t.me.patch("/instance/updates", { channel: "beta" });
    const checked = t.core.updates?.check();
    await pending;
    release1?.();
    expect(await checked).toMatchObject({ channel: "beta", latest: { version: "1.2.0-beta.1" } });
    expect(gh.calls.map((c) => c.url.split("/").at(-1))).toEqual([
      "latest",
      "releases?per_page=10",
    ]);
    await t.core.stop();
  });

  test("a rate limit holds for every channel", async () => {
    const t = await instance([
      { status: 429, text: "{}", headers: { "retry-after": "600" } },
      ok([release("v1.1.0")]),
    ]);
    await t.me.patch("/instance/updates", { enabled: true });
    expect(await t.core.updates?.check()).toMatchObject({ error: "rate_limited" });
    await t.me.patch("/instance/updates", { channel: "beta" });
    t.tick(2 * 60_000);
    expect((await t.me.post("/instance/updates/check", {})).body.state).toBe("pending");
    expect(t.gh.calls).toHaveLength(1);
    t.tick(10 * 60_000);
    expect((await t.me.post("/instance/updates/check", {})).body.state).toBe("available");
    expect(t.gh.calls).toHaveLength(2);
    await t.core.stop();
  });

  test("an answer larger than the cap is a failure, said in the log", async () => {
    const t = await instance([{ status: 200, text: "[", truncated: true, headers: {} }]);
    await t.me.patch("/instance/updates", { enabled: true });
    expect(await t.core.updates?.check()).toMatchObject({ state: "failed" });
    expect(t.lines.some((l) => l.includes("larger than expected"))).toBe(true);
    await t.core.stop();
  });

  test("no release yet (404) is up to date", async () => {
    const t = await instance([{ status: 404, text: "{}", headers: {} }]);
    await t.me.patch("/instance/updates", { enabled: true });
    expect(await t.core.updates?.check()).toMatchObject({ state: "current", latest: null });
    await t.core.stop();
  });

  test("a development build, or a build without its repository, never calls out", async () => {
    for (const o of [{ version: "0.0.0" }, { repository: ["OWNER", "REPO"].join("/") }]) {
      const t = await instance([ok(release("v1.1.0"))], o);
      await t.me.patch("/instance/updates", { enabled: true });
      const s = await t.core.updates?.check();
      expect(s?.state).toBe(o.version ? "dev" : "unconfigured");
      expect(t.gh.calls).toHaveLength(0);
      await t.core.stop();
    }
  });

  test("is for admins only", async () => {
    const t = await instance([ok(release("v1.1.0"))]);
    const friend = await t.addFriend("sam");
    expect((await friend.get("/instance/updates")).status).toBe(403);
    expect((await friend.patch("/instance/updates", { enabled: true })).status).toBe(403);
    expect((await friend.post("/instance/updates/check", {})).status).toBe(403);
    expect(t.gh.calls).toHaveLength(0);
    await t.core.stop();
  });
});

describe("on a public instance", () => {
  test("there is no update check: the operator deploys", async () => {
    const h = await bootPublic();
    expect(h.core.updates).toBeUndefined();
    const auth = await h.operatorAuth();
    expect((await h.call("GET", "/api/v1/instance/updates", undefined, auth)).status).toBe(404);
    await h.core.stop();
  });
});
