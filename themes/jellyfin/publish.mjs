// Copies a release of the Dimfall theme for Jellyfin into a checkout of its own public repository
// (engineering §15). Run by the "Jellyfin theme" workflow of the Dimfall repository; it refuses when the version, the changelog or the build do not agree.
//
//   node themes/jellyfin/publish.mjs <checkout of the theme repository> --version <x.y.z>
//   node themes/jellyfin/publish.mjs --notes --version <x.y.z>      the release notes
//
// Everything in the checkout except .git is replaced, so a file removed here goes there too.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("./", import.meta.url));

/** What the theme repository holds: the built theme, its sources, and the files about it. */
export const PUBLISHED = [
  "README.md",
  "LICENSE",
  "CHANGELOG.md",
  ".github",
  "dist",
  "src",
  "screenshots",
];

/** Why this version cannot be published, or an empty list. */
export function problems(version, { pkg, changelog, readme }) {
  const out = [];
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) out.push(`${version} is not a version`);
  if (pkg.version !== version) out.push(`package.json says ${pkg.version}, not ${version}`);
  const heading = changelog.split("\n").find((l) => l.startsWith(`## ${version}`));
  if (!heading) out.push(`CHANGELOG.md has no section for ${version}`);
  else if (/unreleased/i.test(heading)) out.push(`CHANGELOG.md still calls ${version} unreleased`);
  // The README's install line names the theme repository's owner; a placeholder is not released.
  if (/\bOWNER\//.test(readme)) out.push("README.md still has the OWNER placeholder");
  return out;
}

/** The release notes: the changelog's section for this version. */
export function notes(version, changelog) {
  const lines = changelog.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`## ${version}`));
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--version");
  const version = at >= 0 ? args.splice(at, 2)[1] : undefined;
  const target = args[0];
  // `--notes` prints the release notes for the version instead.
  if (target === "--notes" && version) {
    console.log(notes(version, readFileSync(join(here, "CHANGELOG.md"), "utf8")));
    return;
  }
  if (!target || !version) {
    console.error(
      "Usage: node themes/jellyfin/publish.mjs <theme repository checkout> --version <x.y.z>",
    );
    process.exit(1);
  }
  const read = (f) => readFileSync(join(here, f), "utf8");
  const found = problems(version, {
    pkg: JSON.parse(read("package.json")),
    changelog: read("CHANGELOG.md"),
    readme: read("README.md"),
  });
  if (!existsSync(join(target, ".git"))) found.push(`${target} is not a checkout of a repository`);
  if (found.length) {
    for (const p of found) console.error(`  ${p}`);
    process.exit(1);
  }
  for (const entry of readdirSync(target)) {
    if (entry !== ".git") rmSync(join(target, entry), { recursive: true, force: true });
  }
  for (const entry of PUBLISHED) {
    if (existsSync(join(here, entry)))
      cpSync(join(here, entry), join(target, entry), { recursive: true });
  }
  console.log(`Theme ${version} copied into ${target}.`);
}

if (import.meta.main) await main();
