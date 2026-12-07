import { describe, expect, test } from "vitest";
import { repositoryKnown } from "./brand.ts";
import {
  compareVersions,
  isUpdate,
  notesSayMigrations,
  parseVersion,
  plainNotes,
  type Version,
  versionOfTag,
} from "./version.ts";

const v = (text: string) => parseVersion(text) as Version;

describe("parseVersion", () => {
  test("stable and beta releases", () => {
    expect(parseVersion("1.2.3")).toEqual({
      text: "1.2.3",
      major: 1,
      minor: 2,
      patch: 3,
      beta: null,
    });
    expect(parseVersion("1.3.0-beta.2")?.beta).toBe(2);
  });
  test("anything else is not a release", () => {
    for (const t of ["v1.2.3", "1.2", "01.2.3", "1.2.3-rc.1", "1.2.3-beta", "", "1.2.3 "]) {
      expect(parseVersion(t)).toBeNull();
    }
  });
  test("tags carry a leading v", () => {
    expect(versionOfTag("v1.0.0")?.text).toBe("1.0.0");
    expect(versionOfTag("1.0.0")).toBeNull();
    expect(versionOfTag("vnext")).toBeNull();
  });
});

describe("compareVersions", () => {
  test("numbers compare as numbers, not text", () => {
    expect(compareVersions(v("1.10.0"), v("1.9.9"))).toBeGreaterThan(0);
    expect(compareVersions(v("2.0.0"), v("1.99.99"))).toBeGreaterThan(0);
    expect(compareVersions(v("1.0.0"), v("1.0.0"))).toBe(0);
  });
  test("a beta comes before the stable release of the same number", () => {
    expect(compareVersions(v("1.3.0-beta.9"), v("1.3.0"))).toBeLessThan(0);
    expect(compareVersions(v("1.3.0-beta.2"), v("1.3.0-beta.10"))).toBeLessThan(0);
    expect(compareVersions(v("1.3.0-beta.1"), v("1.2.9"))).toBeGreaterThan(0);
  });
});

describe("isUpdate", () => {
  test("only a higher release is an update", () => {
    expect(isUpdate("1.2.0", "1.2.1")).toBe(true);
    expect(isUpdate("1.2.1", "1.2.1")).toBe(false);
    expect(isUpdate("1.2.1", "1.2.0")).toBe(false);
    expect(isUpdate("1.3.0-beta.1", "1.3.0")).toBe(true);
    expect(isUpdate("1.3.0", "1.3.0-beta.4")).toBe(false);
  });
  test("a development build never has an update", () => {
    expect(isUpdate("0.0.0", "1.0.0")).toBe(false);
  });
  test("versions that are not releases are never compared", () => {
    expect(isUpdate("1.0.0", "v2.0.0")).toBe(false);
    expect(isUpdate("edge", "2.0.0")).toBe(false);
  });
});

describe("release notes", () => {
  const notes = [
    "> [!IMPORTANT]",
    "> **This release changes the database** (1 new migration: `app/2026_x`).",
    "> On its first start it backs up both databases.",
    "",
    "",
    "",
    "## What's Changed",
    "* Calendar <script>alert(1)</script> by someone in #12",
  ].join("\r\n");

  test("the migration warning is recognised", () => {
    expect(notesSayMigrations(notes)).toBe(true);
    expect(notesSayMigrations("## What's Changed\n* Fixes")).toBe(false);
  });

  test("Markdown becomes plain text without the warning, and HTML stays text", () => {
    expect(plainNotes(notes)).toBe(
      ["What's Changed", "* Calendar <script>alert(1)</script> by someone in #12"].join("\n"),
    );
  });

  test("other quotes and alerts stay as text", () => {
    expect(plainNotes("> [!NOTE]\n> **Heads up:** read this.\n\n## Fixes")).toBe(
      "Heads up: read this.\n\nFixes",
    );
  });

  test("long notes are cut", () => {
    expect(plainNotes("a".repeat(50), 10)).toBe(`${"a".repeat(10)}…`);
  });
});

describe("repositoryKnown", () => {
  test("the placeholder is not a repository", () => {
    // Spelled in two parts, so filling in the repository name leaves it alone.
    expect(repositoryKnown(["OWNER", "REPO"].join("/"))).toBe(false);
    expect(repositoryKnown("someone/dimfall")).toBe(true);
    expect(repositoryKnown("not a repo")).toBe(false);
  });
});
