import { expect, test } from "vitest";
import { z } from "zod";
import { decodeCursor, encodeCursor, pageOf, pageQuerySchema, problemSchema } from "../index.ts";

test("page query defaults and bounds", () => {
  expect(pageQuerySchema.parse({})).toEqual({ limit: 50 });
  expect(pageQuerySchema.parse({ limit: "10", cursor: "abc" })).toEqual({
    limit: 10,
    cursor: "abc",
  });
  expect(pageQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
  expect(pageQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
});

test("cursors round-trip, are url-safe, and reject garbage", () => {
  const schema = z.object({ t: z.number(), id: z.string() });
  const value = { t: 1760000000000, id: "ö/?+" };
  const cursor = encodeCursor(value);
  expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(decodeCursor(cursor, schema)).toEqual(value);
  expect(decodeCursor("%%%", schema)).toBeUndefined();
  expect(decodeCursor(encodeCursor({ wrong: true }), schema)).toBeUndefined();
});

test("page and problem schemas", () => {
  expect(pageOf(z.string()).parse({ items: ["a"] })).toEqual({ items: ["a"] });
  expect(
    problemSchema.safeParse({ type: "x", title: "t", status: 404, code: "not_found" }).success,
  ).toBe(true);
});
