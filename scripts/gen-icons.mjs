// Renders the SVG icons in apps/web/public to the PNG sizes installers want (192, 512, Apple 180).
// Needs a Chromium: ICON_BROWSER_CHANNEL=msedge (or chrome), or Playwright's own after `playwright install chromium`.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const dir = "apps/web/public";
const jobs = [
  ["icon.svg", "icon-192.png", 192],
  ["icon.svg", "icon-512.png", 512],
  ["icon-maskable.svg", "icon-maskable-512.png", 512],
  ["icon.svg", "apple-touch-icon.png", 180],
];
const browser = await chromium.launch({ channel: process.env.ICON_BROWSER_CHANNEL });
for (const [src, out, size] of jobs) {
  const svg = readFileSync(`${dir}/${src}`, "utf8");
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  writeFileSync(`${dir}/${out}`, await page.screenshot({ type: "png" }));
  await page.close();
  console.log(out);
}
await browser.close();
