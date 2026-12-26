import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { uuidv7 } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

const HOUR = 3_600_000;
/** The fake series airs S1E2 on 2021-02-01 (date only: noon UTC counts as aired). */
const JAN_31 = Date.UTC(2021, 0, 31, 10);

/** A browser's side of a push subscription: we hold the private key, so we can read messages. */
function device(endpoint = "https://fcm.googleapis.com/fcm/send/device-1") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const keys = {
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: auth.toString("base64url"),
  };
  function read(body: Uint8Array): Record<string, string> {
    const b = Buffer.from(body);
    const salt = b.subarray(0, 16);
    const idlen = b.readUInt8(20);
    const asPublic = b.subarray(21, 21 + idlen);
    const ct = b.subarray(21 + idlen);
    const secret = ecdh.computeSecret(asPublic);
    const h = (s: Buffer, k: Buffer, info: Buffer, n: number) =>
      Buffer.from(hkdfSync("sha256", k, s, info, n));
    const ikm = h(
      auth,
      secret,
      Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic]),
      32,
    );
    const cek = h(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = h(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(ct.subarray(ct.length - 16));
    const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    return JSON.parse(plain.subarray(0, plain.length - 1).toString());
  }
  return { endpoint, keys, read };
}

/** A push service that records what it receives and answers with `status`. */
function pushService() {
  const got: { url: string; body: Uint8Array; headers: Record<string, string> }[] = [];
  let status = 201;
  const fetch = (async (url: string, init: RequestInit) => {
    got.push({
      url,
      body: init.body as Uint8Array,
      headers: init.headers as Record<string, string>,
    });
    return new Response(null, { status });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, got, answer: (s: number) => (status = s) };
}

async function following() {
  const push = pushService();
  const t = await boot(JAN_31, { pushFetch: push.fetch });
  await mark(t.me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], t.now());
  const phone = device();
  const r = await t.me.post("/push/subscriptions", {
    endpoint: phone.endpoint,
    keys: phone.keys,
    label: "Phone",
  });
  expect(r.status).toBe(200);
  // The first run only sets the starting line: nothing from before is announced.
  await t.core.notifications.run();
  return { ...t, push, phone };
}

describe("new episodes become notifications", () => {
  test("an episode that airs is in my list and pushed at once, without its title (spoiler shield)", async () => {
    const { me, core, tick, push, phone } = await following();
    expect(push.got).toEqual([]);
    tick(27 * HOUR); // 2021-02-01 13:00 UTC
    await core.notifications.run();
    const list = (await me.get("/notifications")).body;
    expect(list.unread).toBe(1);
    expect(list.items[0]).toMatchObject({
      kind: "new_episode",
      titleKey: "tv:9001",
      title: "The Lantern Keepers",
      season: 1,
      number: 2,
      readAt: null,
    });
    expect(push.got).toHaveLength(1);
    expect(push.got[0]?.headers.authorization).toMatch(/^vapid t=/);
    const msg = phone.read(push.got[0]?.body as Uint8Array);
    expect(msg).toMatchObject({
      title: "The Lantern Keepers",
      body: "S1E2 is out",
      url: "/title/tv:9001",
    });
    expect(JSON.stringify(msg)).not.toContain("Episode 2");
    await core.stop();
  });

  test("with the shield off the episode title is in the push", async () => {
    const { me, core, tick, push, phone } = await following();
    await me.patch("/me/preferences", { spoilerShield: false });
    tick(27 * HOUR);
    await core.notifications.run();
    expect(phone.read(push.got[0]?.body as Uint8Array).body).toBe("S1E2 · Episode 2 is out");
    await core.stop();
  });

  test("once I watched the episode its notification says so and is no longer unread", async () => {
    const { me, core, tick, now } = await following();
    tick(27 * HOUR);
    await core.notifications.run();
    expect((await me.get("/notifications")).body).toMatchObject({
      unread: 1,
      items: [{ watched: false, readAt: null }],
    });
    const id = uuidv7(now());
    await mark(me, [{ episodeId: E(1, 2), id }], now());
    const seen = (await me.get("/notifications")).body;
    expect(seen.unread).toBe(0);
    expect(seen.items[0].watched).toBe(true);
    expect(seen.items[0].readAt).not.toBeNull();
    // Taken back: it asks for attention again.
    await me.del("/events", { ids: [id] });
    expect((await me.get("/notifications")).body).toMatchObject({
      unread: 1,
      items: [{ watched: false, readAt: null }],
    });
    await core.stop();
  });

  test("running again announces nothing twice", async () => {
    const { me, core, tick, push } = await following();
    tick(27 * HOUR);
    await core.notifications.run();
    tick(HOUR);
    await core.notifications.run();
    expect((await me.get("/notifications")).body.items).toHaveLength(1);
    expect(push.got).toHaveLength(1);
    await core.stop();
  });

  test("a series I paused is quiet", async () => {
    const { me, core, tick, push } = await following();
    tick(60_000);
    await me.patch("/library/titles/tv:9001", { status: "paused" });
    expect((await me.get("/library/titles/tv:9001")).body.status).toBe("paused");
    tick(27 * HOUR);
    await core.notifications.run();
    expect((await me.get("/notifications")).body.items).toEqual([]);
    expect(push.got).toEqual([]);
    await core.stop();
  });

  test("without a device it is only in the list", async () => {
    const push = pushService();
    const { me, core, tick, now } = await boot(JAN_31, { pushFetch: push.fetch });
    await mark(me, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], now());
    await core.notifications.run();
    tick(27 * HOUR);
    await core.notifications.run();
    expect((await me.get("/notifications")).body.unread).toBe(1);
    expect(push.got).toEqual([]);
    await core.stop();
  });
});

describe("timing", () => {
  test("a daily digest at 20:00 waits, then sends one message", async () => {
    const { me, core, tick, push, phone } = await following();
    const r = await me.put("/notifications/rules", { timing: "digest", localTime: "20:00" });
    expect(r.status).toBe(200);
    tick(27 * HOUR); // 13:00
    await core.notifications.run();
    expect(push.got).toEqual([]);
    expect((await me.get("/notifications")).body.unread).toBe(1);
    tick(7 * HOUR + 5 * 60_000); // 20:05
    await core.notifications.run();
    expect(push.got).toHaveLength(1);
    expect(phone.read(push.got[0]?.body as Uint8Array)).toMatchObject({
      title: "New episodes",
      url: "/",
    });
    await core.stop();
  });

  test("switched off: the list still has it, nothing is pushed", async () => {
    const { me, core, tick, push } = await following();
    await me.put("/notifications/rules", { timing: "off", localTime: null });
    tick(27 * HOUR);
    await core.notifications.run();
    expect((await me.get("/notifications")).body.unread).toBe(1);
    expect(push.got).toEqual([]);
    expect((await me.get("/notifications/rules")).body).toEqual({ timing: "off", localTime: null });
    await core.stop();
  });

  test("rules are checked", async () => {
    const { me, core } = await following();
    expect(
      (await me.put("/notifications/rules", { timing: "digest", localTime: "25:00" })).status,
    ).toBe(422);
    expect(
      (await me.put("/notifications/rules", { timing: "sometimes", localTime: null })).status,
    ).toBe(422);
    expect((await me.get("/notifications/rules")).body).toEqual({
      timing: "instant",
      localTime: null,
    });
    await core.stop();
  });
});

describe("devices", () => {
  test("only the browsers' push services are accepted", async () => {
    const { me, core } = await following();
    const evil = device("https://192.168.1.10/push");
    expect(
      (await me.post("/push/subscriptions", { endpoint: evil.endpoint, keys: evil.keys })).status,
    ).toBe(422);
    const bad = device();
    expect(
      (
        await me.post("/push/subscriptions", {
          endpoint: bad.endpoint,
          keys: { p256dh: "short", auth: bad.keys.auth },
        })
      ).status,
    ).toBe(422);
    await core.stop();
  });

  test("my devices are listed without their keys, and one can be removed", async () => {
    const { me, core, phone } = await following();
    const list = (await me.get("/push/subscriptions")).body;
    expect(list.items).toMatchObject([{ label: "Phone", lastSuccessAt: null }]);
    expect(JSON.stringify(list)).not.toContain(phone.keys.auth);
    expect((await me.del("/push/subscriptions", { endpoint: phone.endpoint })).status).toBe(200);
    expect((await me.get("/push/subscriptions")).body.items).toEqual([]);
    await core.stop();
  });

  test("a device the push service has forgotten (410) is removed", async () => {
    const { me, core, tick, push } = await following();
    push.answer(410);
    tick(27 * HOUR);
    await core.notifications.run();
    expect((await me.get("/push/subscriptions")).body.items).toEqual([]);
    await core.stop();
  });

  test("a test message reaches my devices", async () => {
    const { me, core, push, phone } = await following();
    const r = await me.post("/push/test", {});
    expect(r.body).toEqual({ sent: 1 });
    expect(phone.read(push.got[0]?.body as Uint8Array).title).toBeTruthy();
    await core.stop();
  });

  test("one key pair per instance, kept across calls", async () => {
    const { me, core } = await following();
    const a = (await me.get("/push/key")).body.publicKey;
    const b = (await me.get("/push/key")).body.publicKey;
    expect(a).toBe(b);
    expect(Buffer.from(a, "base64url")).toHaveLength(65);
    await core.stop();
  });
});

describe("the list", () => {
  test("read one, or everything; only mine", async () => {
    const { me, core, tick, addFriend } = await following();
    const sam = await addFriend("sam");
    tick(27 * HOUR);
    await core.notifications.run();
    expect((await sam.get("/notifications")).body).toMatchObject({ items: [], unread: 0 });
    const id = (await me.get("/notifications")).body.items[0].id;
    expect((await sam.post("/notifications/read", { ids: [id] })).status).toBe(200);
    expect((await me.get("/notifications")).body.unread).toBe(1);
    await me.post("/notifications/read", { ids: [id] });
    const after = (await me.get("/notifications")).body;
    expect(after.unread).toBe(0);
    expect(after.items[0].readAt).not.toBeNull();
    await me.post("/notifications/read", { all: true });
    await core.stop();
  });
});

describe("review fixes", () => {
  test("a browser key that is not a point on the curve is refused", async () => {
    const { me, core } = await following();
    const bad = device("https://fcm.googleapis.com/fcm/send/bad");
    const zeros = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url");
    const r = await me.post("/push/subscriptions", {
      endpoint: bad.endpoint,
      keys: { p256dh: zeros, auth: bad.keys.auth },
    });
    expect(r.status).toBe(422);
    await core.stop();
  });

  test("one broken device does not stop push for anyone, and nothing is sent twice", async () => {
    const { me, core, tick, push, addFriend, now } = await following();
    const sam = await addFriend("sam");
    await mark(sam, [{ episodeId: E(1, 1), at: Date.UTC(2021, 0, 2) }], now());
    const samPhone = device("https://fcm.googleapis.com/fcm/send/sam");
    await sam.post("/push/subscriptions", { endpoint: samPhone.endpoint, keys: samPhone.keys });
    // A device row whose key cannot be used, written past the API on purpose.
    const zeros = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url");
    const mine = core.dbs.appDb.$client
      .prepare("select user_id from push_subscriptions where label = 'Phone'")
      .get() as { user_id: string };
    core.dbs.appDb.$client
      .prepare(
        "insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) values (?, ?, ?, ?, ?, ?)",
      )
      .run(
        "broken",
        mine.user_id,
        "https://fcm.googleapis.com/fcm/send/broken",
        zeros,
        samPhone.keys.auth,
        now(),
      );
    await core.notifications.run(); // sam's starting line
    tick(27 * HOUR);
    await core.notifications.run();
    expect(push.got.filter((g) => g.url === samPhone.endpoint)).toHaveLength(1);
    const before = push.got.length;
    tick(10 * 60_000);
    await core.notifications.run();
    expect(push.got.length).toBe(before);
    const ids = (await me.get("/push/subscriptions")).body.items.map((d: { id: string }) => d.id);
    expect(ids).not.toContain("broken");
    await core.stop();
  });

  test("an episode whose exact time arrives late is still announced", async () => {
    const { me, core, tick } = await following();
    tick(23 * HOUR + 50 * 60_000); // 2021-02-01 09:50 UTC: noon has not come yet
    await core.notifications.run();
    expect((await me.get("/notifications")).body.items).toEqual([]);
    // TVmaze says it aired at 09:30, before the last run.
    core.dbs.catalogDb.$client
      .prepare("update episodes set airstamp = ? where id = ?")
      .run(Date.UTC(2021, 1, 1, 9, 30), E(1, 2));
    tick(10 * 60_000);
    await core.notifications.run();
    expect((await me.get("/notifications")).body.items).toHaveLength(1);
    await core.stop();
  });

  test("switching push back on does not send what piled up while it was off", async () => {
    const { me, core, tick, push } = await following();
    await me.put("/notifications/rules", { timing: "off", localTime: null });
    tick(27 * HOUR);
    await core.notifications.run();
    await me.put("/notifications/rules", { timing: "instant", localTime: null });
    tick(10 * 60_000);
    await core.notifications.run();
    expect(push.got).toEqual([]);
    await core.stop();
  });

  test("a digest leaves out what I watched in the meantime", async () => {
    const { me, core, tick, push, now } = await following();
    await me.put("/notifications/rules", { timing: "digest", localTime: "20:00" });
    tick(27 * HOUR);
    await core.notifications.run();
    await mark(me, [{ episodeId: E(1, 2) }], now());
    tick(7 * HOUR + 5 * 60_000);
    await core.notifications.run();
    expect(push.got).toEqual([]);
    await core.stop();
  });

  test("a device is not taken over by someone who only knows its address", async () => {
    const { core, phone, addFriend } = await following();
    const sam = await addFriend("sam");
    const other = device(phone.endpoint);
    const taken = await sam.post("/push/subscriptions", {
      endpoint: phone.endpoint,
      keys: other.keys,
    });
    expect(taken.status).toBe(409);
    // The same browser (same keys) signing in as someone else does move.
    const moved = await sam.post("/push/subscriptions", {
      endpoint: phone.endpoint,
      keys: phone.keys,
    });
    expect(moved.status).toBe(200);
    expect((await sam.get("/push/subscriptions")).body.items).toHaveLength(1);
    await core.stop();
  });

  test("at most ten devices per person: the oldest makes room", async () => {
    const { me, core, tick } = await following();
    for (let i = 0; i < 10; i++) {
      tick(1000);
      const d = device(`https://fcm.googleapis.com/fcm/send/extra-${i}`);
      await me.post("/push/subscriptions", { endpoint: d.endpoint, keys: d.keys });
    }
    const items = (await me.get("/push/subscriptions")).body.items;
    expect(items).toHaveLength(10);
    expect(items.map((d: { label: string | null }) => d.label)).not.toContain("Phone");
    await core.stop();
  });

  test("a test message at most once a minute", async () => {
    const { me, core, tick } = await following();
    expect((await me.post("/push/test", {})).status).toBe(200);
    expect((await me.post("/push/test", {})).status).toBe(429);
    tick(61_000);
    expect((await me.post("/push/test", {})).status).toBe(200);
    await core.stop();
  });

  test("a test that reached nothing may be tried again at once", async () => {
    const { me, core, push } = await following();
    push.answer(500);
    expect((await me.post("/push/test", {})).body).toEqual({ sent: 0 });
    push.answer(201);
    expect((await me.post("/push/test", {})).body).toEqual({ sent: 1 });
    await core.stop();
  });

  test("the private VAPID key is stored sealed", async () => {
    const { me, core } = await following();
    await me.get("/push/key");
    const row = core.dbs.appDb.$client
      .prepare("select value from instance_settings where key = 'vapid'")
      .get() as { value: string };
    const stored = JSON.parse(row.value);
    expect(stored.privateKey).toBeUndefined();
    expect(typeof stored.privateKeySealed).toBe("string");
    await core.stop();
  });

  test("the list is paged", async () => {
    const { me, core, tick } = await following();
    core.dbs.catalogDb.$client
      .prepare("update episodes set air_date = '2021-02-01' where id = ?")
      .run(E(1, 3));
    tick(27 * HOUR);
    await core.notifications.run();
    const first = (await me.get("/notifications?limit=1")).body;
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    const rest = (await me.get(`/notifications?limit=1&cursor=${first.nextCursor}`)).body;
    expect(rest.items).toHaveLength(1);
    expect(rest.items[0].id).not.toBe(first.items[0].id);
    expect(rest.nextCursor).toBeNull();
    await core.stop();
  });
});
