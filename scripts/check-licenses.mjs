// Fails when a production dependency has a license that does not sit well with the AGPL
// (ADR 0015): only permissive licenses, the MPL (file-level copyleft) and the font license
// are allowed. A new license means a look at it first, then adding it here. No GPL or AGPL: the
// app-store permission (LICENSE-EXCEPTION.md) cannot cover code by others under those licenses.
import { execSync } from "node:child_process";

const ALLOWED = new Set([
  "MIT",
  "MIT-0",
  "ISC",
  "0BSD",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "Unlicense",
  "CC0-1.0",
  "BlueOak-1.0.0",
  "MPL-2.0",
  "OFL-1.1",
  "Python-2.0",
  "CC-BY-4.0",
]);

/** "MIT OR Apache-2.0" needs one allowed side; "MIT and ISC" needs both. */
function allowed(expr) {
  const e = expr.replace(/^\((.*)\)$/, "$1").trim();
  if (/ OR /i.test(e)) return e.split(/ OR /i).some(allowed);
  if (/ AND /i.test(e)) return e.split(/ AND /i).every(allowed);
  return ALLOWED.has(e.replace(/ WITH .*$/i, ""));
}

const out = execSync("pnpm -r licenses list --prod --json", {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
const bad = Object.entries(JSON.parse(out)).filter(([license]) => !allowed(license));
if (bad.length === 0) {
  console.log("Dependency licenses: all allowed.");
} else {
  for (const [license, pkgs] of bad) {
    console.error(`${license}: ${pkgs.map((p) => p.name).join(", ")}`);
  }
  process.exit(1);
}
