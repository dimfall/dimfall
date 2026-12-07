import { createHmac } from "node:crypto";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type Sent = { url: string; headers: Record<string, string>; body: string };

describe("notification channels: ntfy, e-mail and webhooks", () => {
  test("ntfy: checked when saved, the token never shown, a test goes out with the title", async () => {
    const sent: Sent[] = [];
    const t = await boot(undefined, {
      channelSend: async (url, init) => {
        sent.push({ url, headers: init.headers ?? {}, body: init.body ?? "" });
        return { status: 200, text: "" };
      },
    });
    expect(
      (await t.me.put("/notifications/channels/ntfy", { server: "ftp://x", topic: "a" })).status,
    ).toBe(422);
    expect(
      (
        await t.me.put("/notifications/channels/ntfy", {
          server: "https://ntfy.sh",
          topic: "bad topic!",
        })
      ).status,
    ).toBe(422);
    const r = await t.me.put("/notifications/channels/ntfy", {
      server: "https://ntfy.sh/",
      topic: "dimfall-robin",
      token: "tk_secret",
    });
    expect(r.body.ntfy).toMatchObject({
      enabled: true,
      server: "https://ntfy.sh",
      topic: "dimfall-robin",
      hasToken: true,
    });
    expect(JSON.stringify(r.body)).not.toContain("tk_secret");

    expect((await t.me.post("/notifications/channels/ntfy/test", {})).body).toEqual({ sent: 1 });
    expect(sent[0]?.url).toBe("https://ntfy.sh/dimfall-robin");
    expect(sent[0]?.headers.authorization).toBe("Bearer tk_secret");
    expect(sent[0]?.headers.title).toMatch(/^=\?UTF-8\?B\?/);
    // One test a minute.
    expect((await t.me.post("/notifications/channels/ntfy/test", {})).status).toBe(429);
    expect((await t.me.del("/notifications/channels/ntfy", undefined)).body.ntfy.enabled).toBe(
      false,
    );
    await t.core.stop();
  });

  test("a webhook is signed with its secret", async () => {
    const sent: Sent[] = [];
    const t = await boot(undefined, {
      channelSend: async (url, init) => {
        sent.push({ url, headers: init.headers ?? {}, body: init.body ?? "" });
        return { status: 204, text: "" };
      },
    });
    await t.me.put("/notifications/channels/webhook", {
      url: "https://hooks.example.test/in",
      secret: "s3cret",
    });
    await t.me.post("/notifications/channels/webhook/test", {});
    const hook = sent[0] as Sent;
    expect(JSON.parse(hook.body)).toMatchObject({ event: "notification" });
    const expected = createHmac("sha256", "s3cret").update(hook.body).digest("hex");
    expect(hook.headers["x-dimfall-signature"]).toBe(`sha256=${expected}`);
    await t.core.stop();
  });

  test("an address this server may not reach is refused when sending, and said so", async () => {
    const t = await boot();
    await t.me.put("/notifications/channels/webhook", { url: "http://127.0.0.1:9/hook" });
    expect((await t.me.post("/notifications/channels/webhook/test", {})).body).toEqual({ sent: 0 });
    const c = (await t.me.get("/notifications/channels")).body;
    expect(c.webhook.lastError).toBe("The address could not be reached");
    // E-mail needs e-mail on the server: this instance has none.
    expect(c.email.available).toBe(false);
    expect((await t.me.put("/notifications/channels/email", {})).status).toBe(422);
    await t.core.stop();
  });

  test("a member's channel may not reach local addresses unless the admin allows it", async () => {
    const seen: (boolean | undefined)[] = [];
    const t = await boot(undefined, {
      channelSend: async (_url, _init, policy) => {
        seen.push(policy.allowPrivate);
        return { status: 500, text: "secret internal body" };
      },
    });
    const kim = await t.addFriend("kim");
    const hook = { url: "https://hooks.example.test/in" };
    await t.me.put("/notifications/channels/webhook", hook);
    await kim.put("/notifications/channels/webhook", hook);
    await t.me.post("/notifications/channels/webhook/test", {});
    await kim.post("/notifications/channels/webhook/test", {});
    expect(seen).toEqual([undefined, false]);
    // Only the status is stored, never what came back.
    expect((await kim.get("/notifications/channels")).body.webhook.lastError).toBe(
      "The address answered HTTP 500",
    );
    t.tick(61_000);
    const patched = await t.me.patch("/instance/settings", { memberLocalAddresses: true });
    expect(patched.body.memberLocalAddresses).toBe(true);
    await kim.post("/notifications/channels/webhook/test", {});
    expect(seen).toEqual([undefined, false, undefined]);
    await t.core.stop();
  });
});
