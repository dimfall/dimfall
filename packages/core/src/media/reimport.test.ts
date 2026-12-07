import { describe, expect, test } from "vitest";
import { type LinkViewing, viewingsToRemove } from "./reimport.ts";

const v = (id: string, o: Partial<LinkViewing> = {}): LinkViewing => ({
  id,
  item: "episode:1",
  source: "jellyfin",
  sourceRef: "srv",
  exact: false,
  deleted: false,
  ...o,
});
const run = {
  covered: new Set(["episode:1"]),
  derived: new Set<string>(),
  dated: new Set<string>(),
};
const link = { kind: "jellyfin", serverId: "srv" };

describe("viewingsToRemove", () => {
  test("removes this link's viewings that the run no longer produces", () => {
    expect(viewingsToRemove([v("a"), v("b"), v("c")], new Set(["b"]), run, link)).toEqual([
      "a",
      "c",
    ]);
  });
  test("leaves other sources, other servers and deleted viewings", () => {
    const stored = [
      v("manual", { source: "manual", sourceRef: null }),
      v("plex", { source: "plex" }),
      v("other", { sourceRef: "srv2" }),
      v("gone", { deleted: true }),
    ];
    expect(viewingsToRemove(stored, new Set(), run, link)).toEqual([]);
  });
  test("an untagged viewing goes only when this link's own derivation gives its ID", () => {
    const old = [v("mine", { sourceRef: null }), v("former", { sourceRef: null })];
    const r = { ...run, derived: new Set(["mine"]) };
    expect(viewingsToRemove(old, new Set(), r, link)).toEqual(["mine"]);
    expect(viewingsToRemove(old, new Set(), run, link)).toEqual([]);
  });
  test("an item the run did not match keeps its viewings", () => {
    const stored = [v("a"), v("b", { item: "episode:2" })];
    expect(viewingsToRemove(stored, new Set(), run, link)).toEqual(["a"]);
    expect(viewingsToRemove(stored, new Set(), { ...run, covered: new Set() }, link)).toEqual([]);
  });
  test("a viewing with a real time goes only where the run had dated viewings", () => {
    const stored = [v("poll", { exact: true })];
    expect(viewingsToRemove(stored, new Set(), run, link)).toEqual([]);
    expect(
      viewingsToRemove(stored, new Set(), { ...run, dated: new Set(["episode:1"]) }, link),
    ).toEqual(["poll"]);
  });
  test("a second run, producing everything stored, removes nothing", () => {
    expect(viewingsToRemove([v("a"), v("b")], new Set(["a", "b"]), run, link)).toEqual([]);
  });
});
