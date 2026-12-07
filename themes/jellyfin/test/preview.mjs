// Shows the theme from dist/ on page snapshots that the e2e test saved (test/snapshot.ts), without
// a Jellyfin: for working on the CSS in seconds instead of a CI run (engineering §15). Download
// the CI artifact `jellyfin-theme-<version>`, then:
//
//   pnpm theme:build && node themes/jellyfin/test/preview.mjs <snapshots dir> [out dir] [filter]
//
// Each snapshot is opened at the size and scroll position it was taken at and photographed into
// the out folder (default: <snapshots dir>/preview). Scripts do not run, so menus, hover and
// animation are not in a snapshot; the real test in CI stays the authority.
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const [dir, outArg, filter = ""] = process.argv.slice(2);
if (!dir) {
  console.error("Usage: node themes/jellyfin/test/preview.mjs <snapshots dir> [out dir] [filter]");
  process.exit(1);
}
const out = outArg || join(dir, "preview");
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
const names = readdirSync(dir)
  .filter((f) => f.endsWith(".html") && f.includes(filter))
  .map((f) => f.slice(0, -5));
for (const name of names) {
  const meta = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
  const context = await browser.newContext({
    viewport: meta.viewport,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  // One origin for everything: the snapshot's own files, and the theme (with its fonts) from dist/.
  await page.route("http://snapshot.test/**", (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname).slice(1);
    const file =
      path === "dimfall.css" || path.startsWith("fonts/") ? join(dist, path) : join(dir, path);
    if (!existsSync(file)) return route.fulfill({ status: 404 });
    return route.fulfill({
      body: readFileSync(file),
      contentType: TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    });
  });
  await page.goto(`http://snapshot.test/${name}.html`);
  await page.evaluate(async ({ scrollY, scrollers }) => {
    await document.fonts.ready;
    window.scrollTo(0, scrollY);
    document.querySelectorAll(".scrollX, .emby-scroller").forEach((s, i) => {
      s.scrollLeft = scrollers?.[i] ?? 0;
    });
  }, meta);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(out, `${name}.png`), animations: "disabled" });
  await context.close();
  console.log(`  ${name}`);
}
await browser.close();
console.log(`${names.length} previews in ${out}`);
