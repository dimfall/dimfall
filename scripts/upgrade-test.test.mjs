import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { contains, previousRelease } from "./upgrade-test.mjs";

describe("the previous release", () => {
  test("is the newest stable release tag", () => {
    assert.equal(
      previousRelease(["v1.2.0", "v1.10.0", "v1.11.0-beta.1", "nightly", ""]),
      "v1.10.0",
    );
  });
  test("is none before the first release", () => {
    assert.equal(previousRelease(["", "v2.0.0-beta.1"]), null);
  });
});

describe("the data after an upgrade", () => {
  const before = { items: [{ key: "tv:1", watched: 3, next: { id: 5 } }], total: 1 };

  test("may carry new fields", () => {
    assert.deepEqual(
      contains(before, {
        items: [{ key: "tv:1", watched: 3, next: { id: 5, new: 1 } }],
        total: 1,
        more: true,
      }),
      [],
    );
  });

  test("may not lose or change a value", () => {
    assert.deepEqual(
      contains(before, { items: [{ key: "tv:1", watched: 2, next: { id: 5 } }], total: 1 }),
      ["$.items.0.watched: 3 became 2"],
    );
    assert.deepEqual(contains(before, { items: [], total: 1 }), ["$.items: 1 items became 0"]);
    assert.deepEqual(contains(before, { items: before.items }), ["$.total: 1 became undefined"]);
  });
});
