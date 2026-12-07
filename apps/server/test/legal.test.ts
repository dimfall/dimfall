import { describe, expect, test } from "vitest";
import { boot, SAM } from "./public-instance.ts";

const FULL = {
  operatorName: "Rowan Example",
  contactEmail: "hello@example.test",
  hostingProvider: "Hetzner Online GmbH, Germany",
  backupRetention: "5 weeks",
};

describe("legal details", () => {
  test("public to read, empty and incomplete until the operator fills them in", async () => {
    const t = await boot();
    const r = await t.call("GET", "/api/v1/legal");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ operatorName: "", complete: false });
    await t.core.stop();
  });

  test("only an admin can change them; partial changes keep the rest; complete when all are set", async () => {
    const t = await boot();
    expect((await t.call("PATCH", "/api/v1/legal", FULL)).status).toBe(401);

    await t.call("POST", "/api/auth/sign-up/email", SAM);
    const u = new URL(t.linkTo(SAM.email) as string, "http://localhost");
    await t.call("GET", u.pathname + u.search);
    const s = await t.signIn("username", SAM.username, SAM.password);
    const sam = { authorization: `Bearer ${s.headers.get("set-auth-token")}` };
    expect((await t.call("PATCH", "/api/v1/legal", FULL, sam)).status).toBe(403);

    const op = await t.operatorAuth();
    const first = await t.call("PATCH", "/api/v1/legal", { operatorName: FULL.operatorName }, op);
    expect(await first.json()).toMatchObject({ operatorName: FULL.operatorName, complete: false });
    const done = await t.call("PATCH", "/api/v1/legal", FULL, op);
    expect(await done.json()).toEqual({ ...FULL, complete: true });
    expect(await (await t.call("GET", "/api/v1/legal")).json()).toEqual({
      ...FULL,
      complete: true,
    });
    await t.core.stop();
  });

  test("a blank value makes it incomplete again", async () => {
    const t = await boot();
    const op = await t.operatorAuth();
    await t.call("PATCH", "/api/v1/legal", FULL, op);
    const r = await t.call("PATCH", "/api/v1/legal", { contactEmail: "  " }, op);
    expect(await r.json()).toMatchObject({ contactEmail: "", complete: false });
    await t.core.stop();
  });
});
