// Builds the release directory and the release assets (ADR 0011, engineering §9): one bundled
// server file, its migrations and the built web app. Architecture-independent; needs only Node 24.
//
//   release/dimfall/                  the release directory (the Docker image copies it as it is)
//   release/dimfall.tar.gz            the same, packed, under the stable name the installer downloads
//   release/dimfall-<version>.tar.gz  the same bytes under the version, to keep
//   release/proxmox.sh                the installer, for the one-line install from a release
//   release/SHA256SUMS                checksums of the three files above, for `sha256sum -c`
//
// The release directory also holds LICENSE, LICENSE-EXCEPTION.md and THIRD_PARTY_NOTICES.md (the
// dependencies' licenses, which the bundle no longer carries), and server.mjs.LEGAL.txt with the
// license comments esbuild found in the bundled code.
//
// The version is the root package.json's; the release workflow sets it from the tag first.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { licenseList, notices } from "./third-party-notices.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const out = join(root, "release", "dimfall");
const run = (cmd, args) =>
  execFileSync(cmd, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });

rmSync(join(root, "release"), { recursive: true, force: true });
mkdirSync(out, { recursive: true });

run("pnpm", ["--filter", "@dimfall/web", "build"]);

await build({
  entryPoints: [join(root, "apps/server/src/index.ts")],
  outfile: join(out, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  minify: false,
  sourcemap: false,
  legalComments: "linked",
  // Some CommonJS dependencies call require() at run time.
  banner: {
    js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
  },
  logLevel: "info",
});

for (const f of ["LICENSE", "LICENSE-EXCEPTION.md"]) copyFileSync(join(root, f), join(out, f));
writeFileSync(join(out, "THIRD_PARTY_NOTICES.md"), notices(licenseList(root)));
cpSync(join(root, "apps/server/migrations"), join(out, "migrations"), { recursive: true });
cpSync(join(root, "apps/web/dist"), join(out, "web"), { recursive: true });
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify({ name: "dimfall", version: pkg.version, type: "module", private: true }, null, 2)}\n`,
);

// Relative paths: GNU tar reads "C:\..." as a remote host.
execFileSync("tar", ["-czf", "release/dimfall.tar.gz", "-C", "release", "dimfall"], {
  cwd: root,
  stdio: "inherit",
});
const assets = ["dimfall.tar.gz", `dimfall-${pkg.version}.tar.gz`, "proxmox.sh"];
copyFileSync(join(root, "release/dimfall.tar.gz"), join(root, "release", assets[1]));
copyFileSync(join(root, "installer/proxmox.sh"), join(root, "release/proxmox.sh"));
const sums = assets.map((name) => {
  const hash = createHash("sha256").update(readFileSync(join(root, "release", name)));
  return `${hash.digest("hex")}  ${name}\n`;
});
writeFileSync(join(root, "release/SHA256SUMS"), sums.join(""));
console.log(`Built release/dimfall/ and ${[...assets, "SHA256SUMS"].join(", ")} in release/`);
