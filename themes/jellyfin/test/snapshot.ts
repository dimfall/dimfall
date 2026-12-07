// Page snapshots for working on the theme without a Jellyfin (engineering §15). The e2e test saves
// each page it visits as static HTML: the DOM as Jellyfin built it, Jellyfin's own stylesheets in
// their order with a marker where the theme goes, and every image and font it used, saved once
// under assets/. `pnpm theme:preview` (test/preview.mjs) opens them with the theme from dist/, so
// a change to the CSS can be seen in seconds. Scripts are left out: a snapshot is a still.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

/** Where the theme's stylesheet goes in a snapshot. */
export const THEME_MARK = "/*@dimfall-theme*/";

export async function snapshot(page: Page, dir: string, name: string, themeBase: string) {
  const assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  const captured = await page.evaluate(
    async ([themePrefix, mark]) => {
      const urls = new Set<string>();
      // Fonts only when the page loaded them: Jellyfin lists a thousand faces for every script.
      const fetched = new Set(performance.getEntriesByType("resource").map((e) => e.name));
      const ref = (url: string, base: string) => {
        if (url.startsWith("data:") || url.startsWith("#")) return url;
        const abs = new URL(url, base).href;
        if (/\.(woff2?|ttf|otf)$/i.test(new URL(abs).pathname) && !fetched.has(abs)) {
          return "assets/unused-font";
        }
        urls.add(abs);
        return `@@asset(${abs})@@`;
      };
      const rewrite = (css: string, base: string) =>
        css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (_m, _q, u) => `url("${ref(u, base)}")`);
      const sheets: string[] = [];
      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          // Another origin without CORS: nothing Jellyfin itself loads.
          continue;
        }
        let text = "";
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSImportRule && rule.href.startsWith(themePrefix)) {
            sheets.push(rewrite(text, sheet.href ?? location.href), mark);
            text = "";
            continue;
          }
          text += `${rule.cssText}\n`;
        }
        sheets.push(rewrite(text, sheet.href ?? location.href));
      }
      const root = document.documentElement.cloneNode(true) as HTMLElement;
      for (const el of Array.from(
        root.querySelectorAll("script, style, link, base, canvas, video"),
      )) {
        el.remove();
      }
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("[style*='url(']"))) {
        el.setAttribute("style", rewrite(el.getAttribute("style") ?? "", location.href));
      }
      for (const el of Array.from(root.querySelectorAll("img[src]"))) {
        el.setAttribute("src", ref(el.getAttribute("src") ?? "", location.href));
      }
      // Form fields keep what was typed in them.
      const live = Array.from(document.querySelectorAll("input"));
      Array.from(root.querySelectorAll("input")).forEach((el, i) => {
        if (live[i]?.value) el.setAttribute("value", live[i].value);
      });
      return {
        html: root.outerHTML,
        sheets,
        urls: [...urls],
        scrollY: window.scrollY,
        scrollers: Array.from(document.querySelectorAll(".scrollX, .emby-scroller")).map(
          (s) => s.scrollLeft,
        ),
      };
    },
    [themeBase, THEME_MARK] as const,
  );
  const names = new Map<string, string>();
  for (const url of captured.urls) {
    const path = new URL(url).pathname;
    // Jellyfin's image URLs have no extension: logos are PNG (they are transparent), the rest JPEG.
    const ext =
      path.match(/\.(woff2?|ttf|png|jpe?g|webp|svg|gif)$/i)?.[1] ??
      (/\/Images\/Logo/i.test(path) ? "png" : /\/Images\//i.test(path) ? "jpg" : "bin");
    const file = `${createHash("sha1")
      .update(url.replace(/[?&]tag=[^&]*/, ""))
      .digest("hex")
      .slice(0, 16)}.${ext}`;
    names.set(url, file);
    if (existsSync(join(assets, file))) continue;
    const res = await page.request.get(url).catch(() => null);
    if (res?.ok()) writeFileSync(join(assets, file), await res.body());
  }
  const local = (s: string) =>
    s.replace(
      /@@asset\(([^)]+)\)@@/g,
      // Attributes in the serialised HTML have their ampersands escaped.
      (_m, url) => `assets/${names.get(url.replaceAll("&amp;", "&")) ?? "missing"}`,
    );
  const viewport = page.viewportSize();
  writeFileSync(
    join(dir, `${name}.json`),
    JSON.stringify({ viewport, scrollY: captured.scrollY, scrollers: captured.scrollers }),
  );
  writeFileSync(
    join(dir, `${name}.html`),
    `<!doctype html>\n${local(captured.html).replace(
      "</head>",
      `${captured.sheets.map((s) => (s === THEME_MARK ? `<link rel="stylesheet" href="dimfall.css">` : `<style>${local(s)}</style>`)).join("\n")}</head>`,
    )}`,
  );
}
