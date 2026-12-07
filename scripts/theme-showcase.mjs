// The Jellyfin theme's README pictures (engineering §15): the raw screenshots in
// themes/jellyfin/screenshots/ composed into a hero (the desktop title page with the phone in front
// of it) and equal cards (rounded, on the theme's own ground), as JPEGs in screenshots/readme/.
//
//   node scripts/theme-showcase.mjs
//
// Run it again after new screenshots. Colours are the theme's tokens (dist/dimfall.css).
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("../themes/jellyfin/", import.meta.url));
const shots = join(root, "screenshots");
const out = join(shots, "readme");
mkdirSync(out, { recursive: true });

const css = readFileSync(join(root, "dist", "dimfall.css"), "utf8");
const token = (name, fallback) =>
  css.match(new RegExp(`--df-${name}:\\s*([^;]+);`))?.[1].trim() ?? fallback;
const ground = token("ground", "#1B1C20");
const accent = token("accent", "#E9B65C");

const img = (file) => `data:image/png;base64,${readFileSync(join(shots, file)).toString("base64")}`;

const page = (body, w, h) => `<!doctype html><html><head><style>
  html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden}
  body{background:
    radial-gradient(60% 70% at 30% 0%, color-mix(in srgb, ${accent} 22%, transparent), transparent 70%),
    radial-gradient(50% 60% at 95% 100%, color-mix(in srgb, ${accent} 10%, transparent), transparent 70%),
    ${ground};
    position:relative}
  .shot{position:absolute;display:block;border-radius:18px;
    box-shadow:0 0 0 1px rgb(255 255 255 / .09),0 30px 80px rgb(0 0 0 / .55),0 8px 24px rgb(0 0 0 / .35)}
  .phone{position:absolute;border-radius:52px;padding:12px;background:#0b0b0c;
    box-shadow:0 0 0 1.5px rgb(255 255 255 / .14),0 40px 90px rgb(0 0 0 / .6)}
  .phone img{display:block;border-radius:40px}
</style></head><body>${body}</body></html>`;

const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
const tab = await browser.newPage({ deviceScaleFactor: 1 });

async function render(name, html, w, h) {
  await tab.setViewportSize({ width: w, height: h });
  await tab.setContent(html, { waitUntil: "load" });
  await tab.screenshot({ path: join(out, `${name}.jpg`), type: "jpeg", quality: 86 });
  console.log(`readme/${name}.jpg`);
}

// The hero: the desktop title page, and the phone in front of it on the right.
{
  const W = 2400;
  const H = 1360;
  const dw = 1880;
  const dh = Math.round((dw * 900) / 1440);
  const ph = 1120;
  const pw = Math.round((ph * 1082) / 2202);
  await render(
    "hero",
    page(
      `<img class="shot" src="${img("title-page.png")}" style="left:110px;top:${(H - dh) / 2 - 20}px;width:${dw}px">
       <div class="phone" style="right:120px;top:${(H - ph) / 2 + 40}px"><img src="${img("phone.png")}" style="width:${pw}px;height:${ph}px"></div>`,
      W,
      H,
    ),
    W,
    H,
  );
}

// The cards: every shot on the same 16:10 canvas, so a grid of them lines up.
const cards = [
  "home",
  "series",
  "season",
  "library",
  "player",
  "tv",
  "login",
  "media-bar",
  "title-page-10.10",
];
for (const name of cards) {
  const W = 1600;
  const H = 1000;
  const pad = 56;
  await render(
    name,
    page(
      `<img class="shot" src="${img(`${name}.png`)}" style="left:${pad}px;top:${pad}px;width:${W - 2 * pad}px;height:${H - 2 * pad}px;object-fit:cover;object-position:top">`,
      W,
      H,
    ),
    W,
    H,
  );
}

await browser.close();
