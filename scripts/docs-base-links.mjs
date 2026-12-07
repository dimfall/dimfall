// The docs site's pages write their links from the root (`/install/docker/`), as for a site at the
// root of its own host. On GitHub Pages without a domain the site lives under `/<repo>/`, and Astro
// puts that base only in front of the links it makes itself (sidebar, assets, sitemap). This puts it
// in front of the rest, in the built HTML, after `astro build` (engineering §12).
//
//   DOCS_BASE=/dimfall node scripts/docs-base-links.mjs apps/docs/dist
//
// With no DOCS_BASE, or "/", it changes nothing. External and protocol-relative links, and links
// that already carry the base, are left alone.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The HTML with `href` and `src` written from the root given the base path. */
export function withBase(html, base) {
  const prefix = (base ?? "").replace(/\/+$/, "");
  if (!prefix) return html;
  return html.replace(/\b(href|src)="(\/[^"]*)"/g, (whole, attr, url) =>
    url.startsWith("//") || url === prefix || url.startsWith(`${prefix}/`)
      ? whole
      : `${attr}="${prefix}${url}"`,
  );
}

function* htmlFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* htmlFiles(path);
    else if (e.name.endsWith(".html")) yield path;
  }
}

if (import.meta.main) {
  const dir = process.argv[2];
  const base = process.env.DOCS_BASE;
  if (!dir) {
    console.error("Usage: DOCS_BASE=/<repo> node scripts/docs-base-links.mjs <dist folder>");
    process.exit(1);
  }
  let changed = 0;
  for (const file of htmlFiles(dir)) {
    const html = readFileSync(file, "utf8");
    const out = withBase(html, base);
    if (out !== html) {
      writeFileSync(file, out);
      changed++;
    }
  }
  console.log(`Base ${base || "/"}: links fixed in ${changed} pages.`);
}
