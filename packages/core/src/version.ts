/**
 * Release versions (engineering §9): `X.Y.Z` for a stable release, `X.Y.Z-beta.N` for a beta.
 * Shared by the release script (`scripts/release.mjs`) and the in-app update check (ADR 0011), so
 * both order versions the same way.
 */

/** A parsed release version. */
export interface Version {
  text: string;
  major: number;
  minor: number;
  patch: number;
  /** The beta number, or null for a stable release. */
  beta: number | null;
}

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/;

/** The version a build has when no release stamped one in: a development build. */
export const DEV_VERSION = "0.0.0";

/** "1.2.3" or "1.3.0-beta.2" as numbers; null for anything else. */
export function parseVersion(text: string): Version | null {
  const m = VERSION.exec(text);
  if (!m) return null;
  return {
    text,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    beta: m[4] === undefined ? null : Number(m[4]),
  };
}

/** Semver order: by number, and a beta before the stable release of the same number. */
export function compareVersions(a: Version, b: Version): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.beta === b.beta) return 0;
  if (a.beta === null) return 1;
  if (b.beta === null) return -1;
  return a.beta - b.beta;
}

/** The version of a release tag ("v1.2.3"), or null for a tag that is not a release. */
export function versionOfTag(tag: string): Version | null {
  return tag.startsWith("v") ? parseVersion(tag.slice(1)) : null;
}

/**
 * Whether `candidate` is an update for a server running `running`. A development build, or a
 * version that is not a release, never has one: there is nothing sensible to compare.
 */
export function isUpdate(running: string, candidate: string): boolean {
  const r = parseVersion(running);
  const c = parseVersion(candidate);
  if (!r || !c || running === DEV_VERSION) return false;
  return compareVersions(c, r) > 0;
}

/** The first words of the warning a release's notes start with when it adds migrations. */
export const MIGRATION_NOTICE = "This release changes the database";

/** Whether a release's notes carry the migration warning (`scripts/release.mjs`). */
export function notesSayMigrations(notes: string): boolean {
  return notes.includes(MIGRATION_NOTICE);
}

/**
 * Release notes as plain text for the admin screen: GitHub returns Markdown, which is shown as
 * text, never as HTML. The migration warning at the top, which the screen shows on its own, is
 * left out; other alert markers, quote, heading and bold signs are dropped; list signs and links
 * stay readable as they are.
 */
export function plainNotes(markdown: string, max = 4000): string {
  let lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const firstOther = lines.findIndex((line) => !line.startsWith(">"));
  const lead = firstOther === -1 ? lines : lines.slice(0, firstOther);
  if (notesSayMigrations(lead.join("\n"))) lines = lines.slice(lead.length);
  const text = lines
    .filter((line) => !/^>\s*\[!\w+\]\s*$/.test(line))
    .map((line) =>
      line
        .replace(/^>\s?/, "")
        .replace(/^#{1,6}\s+/, "")
        .replace(/\*\*/g, ""),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}
