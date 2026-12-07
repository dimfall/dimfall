import assert from "node:assert/strict";
import { test } from "node:test";
import { notes, problems } from "../publish.mjs";

// Built from parts, so the public copy does not fill it in.
const placeholder = ["OWNER", "dimfall-jellyfin-theme"].join("/");
const changelog =
  "# Changelog\n\n## 1.1.0 (2027-01-02)\n\n- Better cards.\n\n## 1.0.0 (2026-12-20)\n\n- First.\n";
const ok = {
  pkg: { version: "1.1.0" },
  changelog,
  readme: "@import url(x/acme/dimfall-jellyfin-theme)",
};

test("a version that agrees everywhere can be published", () => {
  assert.deepEqual(problems("1.1.0", ok), []);
});

test("a version the package, the changelog or the README disagree with is refused", () => {
  assert.deepEqual(problems("1.2.0", ok), [
    "package.json says 1.1.0, not 1.2.0",
    "CHANGELOG.md has no section for 1.2.0",
  ]);
  assert.deepEqual(problems("1.1.0", { ...ok, changelog: "## 1.1.0 (unreleased)\n" }), [
    "CHANGELOG.md still calls 1.1.0 unreleased",
  ]);
  assert.deepEqual(problems("1.1.0", { ...ok, readme: `cdn.jsdelivr.net/gh/${placeholder}` }), [
    "README.md still has the OWNER placeholder",
  ]);
  assert.deepEqual(problems("latest", { ...ok, pkg: { version: "latest" } }).length, 2);
});

test("the release notes are the version's section of the changelog", () => {
  assert.equal(notes("1.1.0", changelog), "- Better cards.");
  assert.equal(notes("1.0.0", changelog), "- First.");
});
