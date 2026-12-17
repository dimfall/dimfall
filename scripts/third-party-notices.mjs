// Writes THIRD_PARTY_NOTICES.md: every dependency whose code ships (the production dependencies
// and the few build-time packages bundled into the web app) with its license and, where the
// package ships one, its license text. The release directory and the image carry it, because the
// bundled server and web app no longer have the dependencies' own files next to them.
//
//   node scripts/third-party-notices.mjs <out file>
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Build-time packages of the web app whose code still ends up in what ships: the service worker's
 * Workbox modules, Paraglide's message runtime and Tailwind's base styles.
 */
export const BUNDLED_DEV = /^(workbox-(?!build$).+|@inlang\/paraglide-js|tailwindcss)$/;

/** The production dependencies plus the bundled build-time ones, merged by name. */
export function merge(prod, webAll) {
  const byName = new Map(
    Object.values(prod)
      .flat()
      .map((p) => [p.name, p]),
  );
  for (const p of Object.values(webAll).flat()) {
    if (BUNDLED_DEV.test(p.name) && !byName.has(p.name)) byName.set(p.name, p);
  }
  return { all: [...byName.values()] };
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;

/** The license texts a package ships, in name order; none when it ships none. */
export function licenseTexts(dir) {
  let names;
  try {
    names = readdirSync(dir).filter((n) => LICENSE_FILE.test(n));
  } catch {
    return [];
  }
  return names.sort().map((n) => readFileSync(join(dir, n), "utf8").trim());
}

/** The notices document from `pnpm licenses list --json` output. Pure apart from reading files. */
export function notices(list, readTexts = licenseTexts) {
  const packages = Object.values(list)
    .flat()
    .sort((a, b) => a.name.localeCompare(b.name));
  const parts = [
    "# Third-party notices",
    "",
    "Dimfall includes the following packages. Each is used under its own license, shown with it.",
    "",
  ];
  for (const p of packages) {
    parts.push(`## ${p.name} ${p.versions.join(", ")}`, "", `License: ${p.license}`);
    if (p.homepage) parts.push(`Homepage: ${p.homepage}`);
    parts.push("");
    const texts = [...new Set(p.paths.flatMap((dir) => readTexts(dir)))];
    for (const t of texts) parts.push("```text", t, "```", "");
  }
  return `${parts.join("\n").trimEnd()}\n`;
}

/** Asks pnpm for the licenses of what ships. */
export function licenseList(cwd) {
  const ask = (pre, post = []) =>
    JSON.parse(
      execFileSync("pnpm", [...pre, "licenses", "list", ...post, "--json"], {
        cwd,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        shell: process.platform === "win32",
      }),
    );
  return merge(ask(["-r"], ["--prod"]), ask(["--filter", "@dimfall/web"]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) throw new Error("usage: node scripts/third-party-notices.mjs <out file>");
  writeFileSync(out, notices(licenseList()));
}
