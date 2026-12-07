import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { sniffImage } from "../src/account/avatars.ts";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WEBP = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP"), 1, 2]);

describe("profile photos", () => {
  test("only real images are taken, whatever they claim to be", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(WEBP)).toBe("image/webp");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
  });

  test("upload, served to signed-in people with its real type, replaced and removed", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const token = (
      await t.app.request("/api/auth/sign-in/username", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "rowan", password: "correct horse 1" }),
      })
    ).headers.get("set-auth-token");
    const auth = { authorization: `Bearer ${token}` };
    const put = (bytes: Uint8Array) =>
      t.app.request("/api/v1/me/avatar", {
        method: "PUT",
        headers: { ...auth, "content-type": "application/octet-stream" },
        body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
      });

    expect((await put(Buffer.from("<svg onload=alert(1)>"))).status).toBe(422);
    expect((await put(new Uint8Array(600 * 1024).fill(0xff))).status).toBe(413);
    const ok = await put(PNG);
    expect(ok.status).toBe(200);
    const { image } = (await ok.json()) as { image: string };
    expect(image).toMatch(/^\/api\/avatars\/.+\?v=\d+$/);
    expect((await t.me.get("/me/preferences")).status).toBe(200);

    // A friend sees it; a visitor without a session does not.
    const friends = (await sam.get("/friends")).body.friends;
    expect(friends[0].image).toBe(image);
    expect((await t.app.request(image)).status).toBe(401);
    const seen = await t.app.request(image, { headers: auth });
    expect(seen.headers.get("content-type")).toBe("image/png");
    expect(seen.headers.get("x-content-type-options")).toBe("nosniff");

    // A public link opens only its owner's photo.
    const samList = (await sam.post("/lists", { name: "Sam's" })).body;
    const samLink = (await sam.post("/links", { kind: "list", target: samList.id })).body.id;
    expect((await t.app.request(`${image.split("?")[0]}?link=${samLink}`)).status).toBe(401);
    // A photo address cannot be set from elsewhere.
    const sneaky = await t.app.request("/api/auth/update-user", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ image: "https://tracker.example/pixel" }),
    });
    expect(sneaky.status).toBe(422);

    expect(
      (await t.app.request("/api/v1/me/avatar", { method: "DELETE", headers: auth })).status,
    ).toBe(204);
    expect((await t.app.request(image, { headers: auth })).status).toBe(404);

    // An erased account takes its photo with it, however it was removed.
    const samId = (
      t.core.dbs.app.prepare("SELECT id FROM user WHERE username = 'sam'").get() as { id: string }
    ).id;
    t.core.avatars.save(samId, PNG);
    expect(t.core.avatars.read(samId)).not.toBeNull();
    // A name that only becomes Sam's once cleaned reaches nothing, and removes nothing.
    expect(t.core.avatars.read(`${samId}.`)).toBeNull();
    expect(t.core.avatars.read(samId)).not.toBeNull();
    t.core.dbs.app.prepare("DELETE FROM user WHERE id = ?").run(samId);
    expect(t.core.avatars.read(samId)).toBeNull();
    await t.core.stop();
  });
});
