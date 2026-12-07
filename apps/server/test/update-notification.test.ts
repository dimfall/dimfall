import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { user } from "../src/db/schema/app.ts";
import type { OutgoingResponse, outgoing } from "../src/http/outgoing.ts";
import { boot as bootPublic } from "./public-instance.ts";
import { boot } from "./tracking-app.ts";

const REPO = "someone/dimfall";
const DAY = 24 * 3_600_000;

const release = (tag: string, prerelease = false) => ({
  tag_name: tag,
  name: tag,
  html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
  body: "## What's Changed\n* Things",
  published_at: "2026-12-01T10:00:00Z",
  prerelease,
  draft: false,
});
const ok = (body: unknown, etag = '"abc"'): OutgoingResponse => ({
  status: 200,
  text: JSON.stringify(body),
  headers: { etag },
});

/** A fake release host whose answer can be changed between checks. */
async function instance(version = "1.0.0") {
  const remote = { answer: ok(release("v1.1.0")) as OutgoingResponse };
  const send = (async () => remote.answer) as typeof outgoing;
  const t = await boot(Date.UTC(2026, 11, 1, 12), {
    updates: { send, version, repository: REPO },
  });
  // A second admin and an ordinary member.
  const sam = await t.addFriend("sam");
  const kim = await t.addFriend("kim");
  t.core.dbs.appDb.update(user).set({ role: "admin" }).where(eq(user.username, "sam")).run();
  return { ...t, remote, sam, kim };
}

type Item = { kind: string; update: unknown };
const updateItems = async (api: { get: (p: string) => Promise<{ body: { items: Item[] } }> }) =>
  (await api.get("/notifications")).body.items.filter((i) => i.kind === "update_available");

describe("the update notification", () => {
  test("every admin hears once about a newer version; members do not", async () => {
    const t = await instance();
    await t.me.patch("/instance/updates", { enabled: true });
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toEqual([
      expect.objectContaining({ update: { version: "1.1.0" } }),
    ]);
    expect(await updateItems(t.sam)).toHaveLength(1);
    expect(await updateItems(t.kim)).toHaveLength(0);

    // Checking again, later, and by hand: still one.
    t.tick(2 * DAY);
    await t.core.updates?.check();
    await t.core.updates?.check({ manual: true });
    expect(await updateItems(t.me)).toHaveLength(1);
    await t.core.stop();
  });

  test("never again for the same version, even when the notification is gone", async () => {
    const t = await instance();
    await t.me.patch("/instance/updates", { enabled: true });
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toHaveLength(1);
    // Pruned or deleted: the instance still remembers what it announced.
    t.core.dbs.appDb.$client.exec("DELETE FROM notifications");
    t.tick(2 * DAY);
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toHaveLength(0);

    // A higher version is news again.
    t.remote.answer = ok(release("v1.2.0"), '"two"');
    t.tick(2 * DAY);
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toEqual([
      expect.objectContaining({ update: { version: "1.2.0" } }),
    ]);
    await t.core.stop();
  });

  test("nothing for the same or an older version, or while the check is off", async () => {
    const t = await instance("1.1.0");
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toHaveLength(0);
    await t.me.patch("/instance/updates", { enabled: true });
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toHaveLength(0);
    t.remote.answer = ok(release("v1.0.0"), '"old"');
    t.tick(2 * DAY);
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toHaveLength(0);
    await t.core.stop();
  });

  test("a beta only on the beta channel", async () => {
    const t = await instance();
    t.remote.answer = ok(release("v1.0.0"));
    await t.me.patch("/instance/updates", { enabled: true });
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toHaveLength(0);

    await t.me.patch("/instance/updates", { channel: "beta" });
    t.remote.answer = ok([release("v1.2.0-beta.1", true), release("v1.0.0")]);
    t.tick(2 * DAY);
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toEqual([
      expect.objectContaining({ update: { version: "1.2.0-beta.1" } }),
    ]);
    await t.core.stop();
  });

  test("nothing for a development build", async () => {
    const t = await instance("0.0.0");
    await t.me.patch("/instance/updates", { enabled: true });
    await t.core.updates?.check();
    expect(await updateItems(t.me)).toHaveLength(0);
    await t.core.stop();
  });

  test("not on a public instance", async () => {
    const h = await bootPublic();
    expect(h.core.updates).toBeUndefined();
    await h.core.stop();
  });
});
