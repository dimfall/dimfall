// The version rules of a release (ADR 0015, engineering §9), for the two release workflows.
// A release is a tag vX.Y.Z (stable) or vX.Y.Z-beta.N (beta, published as a pre-release); the tag
// is where the version lives, and the build stamps it in.
//
//   node scripts/release.mjs notes <version> [<commit>]
//       Checks the version (its form; new; higher than every release before the commit), then
//       prints the release notes: the pull requests since the previous release as GitHub groups
//       them by label (.github/release.yml), under a warning when the release adds database
//       migrations. Needs the tags (a full clone) and, for the pull requests, `gh` with
//       GITHUB_REPOSITORY set; without it the notes hold only the warning.
//   node scripts/release.mjs tags <version> <image>
//       Prints the image tags for a release, comma-separated: x.y.z, x.y and latest for a stable
//       release, x.y.z-beta.n and beta for a beta. x.y, latest and beta move only when no higher
//       version has them already, so a release made by hand from an older line never takes them.
//   node scripts/release.mjs latest <version>
//       Prints the tag of the newest stable release, which GitHub should mark as latest.
//   node scripts/release.mjs pin <version>
//       Points the install commands in the README, the docs and the installer at that release.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { compareVersions, MIGRATION_NOTICE, parseVersion } from "../packages/core/src/version.ts";

const MIGRATIONS = "apps/server/migrations/";

// The version rules themselves are shared with the in-app update check.
export { compareVersions, parseVersion };

/** The released versions among git tags ("v1.2.3"), other tags ignored. */
export function releasedVersions(tags) {
  return tags
    .filter((t) => t.startsWith("v"))
    .map((t) => parseVersion(t.slice(1)))
    .filter((v) => v !== null);
}

const highest = (versions) =>
  versions.reduce((best, v) => (best === null || compareVersions(v, best) > 0 ? v : best), null);

/**
 * Why a version cannot be released from a commit, or null when it can: it has the right form, is
 * not a tag yet, and is higher than every release already on the commit's history.
 */
export function versionProblem(version, allTags, mergedTags) {
  const v = parseVersion(version);
  if (!v) return `${version} is not X.Y.Z or X.Y.Z-beta.N (no leading v)`;
  if (allTags.includes(`v${version}`)) return `v${version} is already released`;
  const higher = releasedVersions(mergedTags).find((t) => compareVersions(t, v) >= 0);
  if (higher) return `v${version} is not higher than v${higher.text}, released before it`;
  return null;
}

/**
 * The release the notes start from: the highest version below this one. A stable release counts
 * from the previous stable release, so its notes include what its betas brought.
 */
export function previousRelease(version, tags) {
  const v = parseVersion(version);
  const earlier = releasedVersions(tags).filter(
    (t) => compareVersions(t, v) < 0 && (v.beta !== null || t.beta === null),
  );
  const found = highest(earlier);
  return found ? `v${found.text}` : null;
}

/** The newest stable version among the tags and this version, as a tag, or null. */
export function latestStable(version, tags) {
  const v = parseVersion(version);
  const stable = [...releasedVersions(tags), ...(v ? [v] : [])].filter((t) => t.beta === null);
  const found = highest(stable);
  return found ? `v${found.text}` : null;
}

/** Image tags for a release (engineering §9). Floating tags never move back to a lower version. */
export function imageTags(version, tags, image) {
  const v = parseVersion(version);
  if (!v) throw new Error(`${version} is not X.Y.Z or X.Y.Z-beta.N`);
  const others = releasedVersions(tags).filter((t) => t.text !== v.text);
  const isHighest = (pool) => pool.every((t) => compareVersions(t, v) < 0);
  const names = [v.text];
  if (v.beta === null) {
    const stable = others.filter((t) => t.beta === null);
    const sameLine = stable.filter((t) => t.major === v.major && t.minor === v.minor);
    if (isHighest(sameLine)) names.push(`${v.major}.${v.minor}`);
    if (isHighest(stable)) names.push("latest");
  } else if (isHighest(others)) {
    names.push("beta");
  }
  return names.map((n) => `${image}:${n}`);
}

/** Migration folders ("app/20261012122655_init") among the files a release adds. */
export function newMigrations(addedFiles) {
  const folders = new Set();
  for (const file of addedFiles) {
    if (!file.startsWith(MIGRATIONS)) continue;
    const [db, folder] = file.slice(MIGRATIONS.length).split("/");
    if (db && folder) folders.add(`${db}/${folder}`);
  }
  return [...folders].sort();
}

/** The warning at the top of the notes of a release that changes the database, or "". */
export function migrationNotice(folders) {
  if (folders.length === 0) return "";
  const list = folders.map((f) => `\`${f}\``).join(", ");
  const count = folders.length === 1 ? "1 new migration" : `${folders.length} new migrations`;
  return [
    "> [!IMPORTANT]",
    `> **${MIGRATION_NOTICE}** (${count}: ${list}).`,
    "> On its first start it backs up its data (databases, secret key, profile photos), then migrates. Going back",
    "> to an earlier version afterwards means restoring that backup. Read the notes before you",
    "> update.",
    "",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------- command line

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const lines = (text) => text.split("\n").filter(Boolean);

function notes(version, commit = "HEAD") {
  const merged = lines(git("tag", "--list", "v*", "--merged", commit));
  const problem = versionProblem(version, lines(git("tag", "--list", "v*")), merged);
  if (problem) throw new Error(problem);
  const previous = previousRelease(version, merged);

  const added = previous
    ? lines(git("diff", "--name-only", "--diff-filter=A", previous, commit, "--", MIGRATIONS))
    : []; // The first release: every install starts from an empty database.
  let body = "";
  const repo = process.env.GITHUB_REPOSITORY;
  if (repo) {
    const sha = git("rev-parse", commit);
    const fields = ["-f", `tag_name=v${version}`, "-f", `target_commitish=${sha}`];
    if (previous) fields.push("-f", `previous_tag_name=${previous}`);
    body = execFileSync(
      "gh",
      ["api", "-X", "POST", `repos/${repo}/releases/generate-notes`, ...fields, "--jq", ".body"],
      { encoding: "utf8" },
    );
  }
  process.stdout.write(`${migrationNotice(newMigrations(added))}${body}`);
}

/** The files whose install commands name the installer of a release. */
export const PINNED_FILES = [
  "README.public.md",
  "apps/docs/src/content/docs/install/proxmox.md",
  "installer/proxmox.sh",
];

/**
 * Points the install commands at the installer and checksums of this release, so nobody runs
 * code from the main branch as root on their host. Run before the public sync of each release.
 */
export function pinInstaller(text, version) {
  // Any owner and repository: the public copy fills in dimfall/dimfall, so the pattern cannot name it.
  return text.replace(
    /(https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/releases\/download\/)v[^/\s]+\/(proxmox\.sh|SHA256SUMS)/g,
    (_, base, file) => `${base}v${version}/${file}`,
  );
}

function main() {
  const [command, version, extra] = process.argv.slice(2);
  try {
    if (command === "notes" && version) notes(version, extra);
    else if (command === "tags" && version && extra) {
      console.log(imageTags(version, lines(git("tag", "--list", "v*")), extra).join(","));
    } else if (command === "pin" && version) {
      if (!parseVersion(version)) throw new Error(`${version} is not X.Y.Z or X.Y.Z-beta.N`);
      for (const file of PINNED_FILES) {
        const path = new URL(`../${file}`, import.meta.url);
        writeFileSync(path, pinInstaller(readFileSync(path, "utf8"), version));
      }
      console.log(`Install commands now name v${version}.`);
    } else if (command === "latest" && version) {
      console.log(latestStable(version, lines(git("tag", "--list", "v*"))) ?? "");
    } else {
      console.error(
        "Usage: release.mjs notes <version> [<commit>] | tags <version> <image> | latest <version> | pin <version>",
      );
      process.exit(2);
    }
  } catch (error) {
    console.error(`release.mjs: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}

if (import.meta.main) main();
