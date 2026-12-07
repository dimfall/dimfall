import { describe, expect, test } from "vitest";
import { bulkMarked } from "../index.ts";

const at = (s: string) => Date.parse(`2026-03-19T${s}Z`);
const item = (id: string, s: string) => ({ id, lastPlayedAt: at(s) });

describe("bulk marks", () => {
  test("a run of three, two seconds apart, is a bulk mark", () => {
    const r = bulkMarked([item("a", "08:09:25"), item("b", "08:09:27"), item("c", "08:09:29")]);
    expect([...r].sort()).toEqual(["a", "b", "c"]);
  });

  test("two items 30 seconds apart stay dated", () => {
    expect(bulkMarked([item("a", "08:09:00"), item("b", "08:09:30")]).size).toBe(0);
  });

  test("items 45 minutes apart stay dated", () => {
    expect(
      bulkMarked([item("a", "08:00:00"), item("b", "08:45:00"), item("c", "09:30:00")]).size,
    ).toBe(0);
  });

  test("a run next to a lone play only takes the run", () => {
    const r = bulkMarked([
      item("lone", "07:00:00"),
      item("a", "08:09:25"),
      item("b", "08:09:27"),
      item("c", "08:09:40"),
    ]);
    expect([...r].sort()).toEqual(["a", "b", "c"]);
  });

  test("items without a date are ignored, and the order given does not matter", () => {
    const r = bulkMarked([
      { id: "x", lastPlayedAt: null },
      item("c", "08:09:29"),
      item("a", "08:09:25"),
      item("b", "08:09:27"),
    ]);
    expect([...r].sort()).toEqual(["a", "b", "c"]);
  });

  test("gaps of two minutes or more break the run", () => {
    expect(
      bulkMarked([item("a", "08:00:00"), item("b", "08:02:00"), item("c", "08:04:00")]).size,
    ).toBe(0);
  });
});
