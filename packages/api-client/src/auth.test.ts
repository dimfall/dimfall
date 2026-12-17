import { describe, expect, test } from "vitest";
import { getSession } from "./auth.ts";

const answer = (status: number, body: unknown = null) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("getSession", () => {
  test("is null only when the server says nobody is signed in", async () => {
    expect(await getSession({ fetch: answer(401) })).toBeNull();
  });

  test("throws on a server error, so a restart does not sign anybody out", async () => {
    await expect(getSession({ fetch: answer(502) })).rejects.toThrow();
  });
});
