// The screenshots and the demo for the README, the docs site and the store pages: the release
// build's web app on a throwaway data directory, against the demo TMDB
// (scripts/demo-tmdb.mjs: invented titles, generated artwork, never a real poster or face), filled
// with a year of watching by scripts/demo/seed.mjs, photographed by Playwright in the dark theme.
//
//   pnpm screenshots                      release build first, then everything below
//   node scripts/screenshots.mjs [--only up-next,hero,demo,...] [--no-demo]
//
// Writes:
//   docs/images/hero.png                       README: Up Next on a phone and a desktop, composed
//   docs/images/demo.gif                       README: the daily loop (mark, next episode, undo)
//   docs/images/screenshots/<name>-phone.jpg   430 × 932 at 3× (the 6.7" store size, 1290 × 2796)
//   docs/images/screenshots/<name>-desktop.jpg 1440 × 900 at 2×
//   docs/images/screenshots/story-card.jpg     a year-in-review story card as the app saves it
//   apps/docs/src/assets/screenshots/<id>.png  the docs site's screenshots (and some of the above as .jpg)
//
// Locally it uses the installed Chrome; in CI the Chromium Playwright installs. Motion is on, and
// every shot waits for the animations to finish.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { buildCatalog, imageFiles } from "./demo/catalog.mjs";
import { rateLimited, seedDemo } from "./demo/seed.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const wanted = (name) => !only || only.includes(name);
const PORT = 8193;
const TMDB_PORT = 8194;
const JELLYFIN_PORT = 8096;
const BASE = `http://127.0.0.1:${PORT}`;
const TMDB = `http://127.0.0.1:${TMDB_PORT}`;
const OUT = {
  images: join(root, "docs/images"),
  shots: join(root, "docs/images/screenshots"),
  docs: join(root, "apps/docs/src/assets/screenshots"),
};
for (const dir of Object.values(OUT)) mkdirSync(dir, { recursive: true });

if (!existsSync(join(root, "release/dimfall/web/index.html"))) {
  console.error("No release build: run `pnpm release:build` first (or `pnpm screenshots`).");
  process.exit(1);
}

// ------------------------------------------------------------------ the servers

const children = [];
function node(script, env, onOut) {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", script], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  child.stdout.on("data", (chunk) => onOut?.(String(chunk)));
  children.push(child);
  return child;
}
const stopAll = () => {
  for (const c of children) c.kill();
};
process.on("exit", stopAll);

async function until(url, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} did not answer`);
}

const data = mkdtempSync(join(tmpdir(), "dimfall-shots-"));
node(join(root, "scripts/demo-tmdb.mjs"), { DEMO_TMDB_PORT: String(TMDB_PORT) });
let setupCode = null;
node(
  join(root, "scripts/demo/server.mjs"),
  {
    DATA_DIR: data,
    PORT: String(PORT),
    DEMO_TMDB_PORT: String(TMDB_PORT),
    DEMO_JELLYFIN_PORT: String(JELLYFIN_PORT),
  },
  (text) => {
    setupCode ??= /Setup code: (\S+)/.exec(text)?.[1] ?? null;
  },
);
await until(`${TMDB}/3/genre/movie/list`);
await until(`${BASE}/api/health`);

// Every image drawn once up front (kept between runs), so no screen waits for its artwork.
const files = imageFiles(buildCatalog());
console.log(`Drawing the artwork (${files.length} images, cached after the first run)…`);
for (const file of files) await fetch(`${TMDB}/t/p/w342/${file}`).then((r) => r.arrayBuffer());

// ------------------------------------------------------------------ the browser

const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
const common = {
  colorScheme: "dark",
  locale: "en-GB",
  timezoneId: "Europe/London",
  reducedMotion: "no-preference",
  baseURL: BASE,
  acceptDownloads: true,
};
const PHONE = {
  viewport: { width: 430, height: 932 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const phone = await browser.newContext({ ...common, ...PHONE });
const desktop = await browser.newContext({ ...common, ...DESKTOP });
const pages = { phone: await phone.newPage(), desktop: await desktop.newPage() };

/** Waits until the page has its data, its images and its fonts, and every animation has ended. */
async function settle(page, extra = 300) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    await document.fonts.ready;
    const pending = [...document.images].filter((i) => !i.complete && i.loading !== "lazy");
    await Promise.all(
      pending.map(
        (i) =>
          new Promise((r) => {
            i.addEventListener("load", r, { once: true });
            i.addEventListener("error", r, { once: true });
          }),
      ),
    );
  });
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  // Posters on screen that are still coming (the demo TMDB draws each one the first time).
  await page
    .waitForFunction(
      () =>
        [...document.images].every((i) => {
          const r = i.getBoundingClientRect();
          const onScreen = r.bottom > 0 && r.top < innerHeight && r.width > 0;
          return !onScreen || (i.complete && i.naturalWidth > 0);
        }),
      null,
      { timeout: 20_000 },
    )
    .catch(() => {});
  await page.waitForTimeout(extra);
}

const written = [];
function save(path, bytes) {
  writeFileSync(path, bytes);
  written.push([path.slice(root.length).replaceAll("\\", "/"), bytes.length]);
}

/** A full-set shot: the viewport as a JPEG. */
async function shot(page, name, size) {
  save(
    join(OUT.shots, `${name}-${size}.jpg`),
    await page.screenshot({ type: "jpeg", quality: 84 }),
  );
}

/** Full-set shots that the docs site shows as they are, and in which size. */
const DOCS_COPIES = {
  "up-next": "phone",
  "title-series": "desktop",
  "calendar-month": "desktop",
  "my-server": "desktop",
  statistics: "desktop",
};

function docsCopy(name, size) {
  save(join(OUT.docs, `${name}.jpg`), readFileSync(join(OUT.shots, `${name}-${size}.jpg`)));
}

/** A docs shot: CSS pixels (the site shows it at about half its width), cropped to `box`. */
async function docsShot(page, id, locator, pad = 32, to = null) {
  const view = page.viewportSize();
  let clip;
  if (locator) {
    await locator.scrollIntoViewIfNeeded();
    await settle(page, 200);
    const a = await locator.boundingBox();
    // From the top of `locator` to the bottom of `to` (or of `locator`), at least 720 wide.
    const z = to ? await to.boundingBox() : a;
    const b = {
      x: Math.min(a.x, z.x),
      y: a.y,
      width: Math.max(720, Math.max(a.x + a.width, z.x + z.width) - Math.min(a.x, z.x)),
      height: z.y + z.height - a.y,
    };
    const x = Math.max(0, b.x - pad);
    const y = Math.max(0, b.y - pad);
    clip = {
      x,
      y,
      width: Math.min(view.width - x, b.width + 2 * pad),
      height: Math.min(view.height - y, b.height + 2 * pad),
    };
  }
  save(
    join(OUT.docs, `${id}.png`),
    await page.screenshot({ scale: "css", ...(clip ? { clip } : {}) }),
  );
}

async function signIn(context, login) {
  for (let attempt = 0; ; attempt++) {
    const r = await context.request.post("/api/auth/sign-in/username", {
      data: login,
      headers: { origin: BASE },
    });
    if (r.ok()) return;
    if (r.status() !== 429 || attempt > 5) {
      throw new Error(`Signing in as ${login.username}: ${r.status()}`);
    }
    await rateLimited(r);
  }
}

const both = async (fn) => {
  for (const size of ["phone", "desktop"]) await fn(pages[size], size);
};
const go = async (page, path) => {
  await page.goto(path);
  await settle(page);
};

// The setup wizard on a fresh instance: its first step asks for the code.
await both(async (page, size) => {
  await go(page, "/setup");
  await page.getByRole("textbox", { name: "Setup code" }).waitFor();
  await settle(page);
  if (wanted("wizard-code")) {
    await shot(page, "wizard-code", size);
    if (size === "desktop") {
      const end = page.getByRole("button", { name: "Continue" });
      await docsShot(page, "wizard-code", page.locator("main"), 32, end);
    }
  }
});

const robin = { username: "robin", password: "demo-password-1" };
if (!setupCode) throw new Error("The server printed no setup code");
const setup = await desktop.request.post("/api/v1/setup", {
  data: { name: "Robin", ...robin, code: setupCode },
  headers: { origin: BASE },
});
if (!setup.ok()) throw new Error(`Setup: ${setup.status()} ${await setup.text()}`);
await signIn(phone, robin);
await signIn(desktop, robin);

// A new account starts with picking what you watch.
await both(async (page, size) => {
  await go(page, "/welcome");
  await page.getByRole("heading", { name: "What do you watch?" }).waitFor();
  await settle(page, 600);
  if (wanted("welcome")) await shot(page, "welcome", size);
});

console.log("Seeding a year of watching…");
const seeded = await seedDemo(BASE, {
  robin,
  tmdb: TMDB,
  jellyfin: `http://localhost:${JELLYFIN_PORT}`,
  log: (l) => console.log(l),
});
// An address people can open, so the buttons that open a title on the server show.
const asRobin = pages.desktop.context().request;
const { servers } = await (await asRobin.get(`${BASE}/api/v1/media-servers`)).json();
for (const { id } of servers) {
  const saved = await asRobin.put(`${BASE}/api/v1/media-servers/${id}/open-url`, {
    data: { url: "https://jellyfin.example.com" },
    headers: { origin: BASE },
  });
  if (!saved.ok()) throw new Error(`The server's address: ${saved.status()}`);
}

// ------------------------------------------------------------------ the screens

const year = new Date().getFullYear();
const SCREENS = [
  { name: "up-next", path: "/" },
  { name: "title-series", path: "/title/tv:101" },
  {
    name: "episode-sheet",
    path: "/title/tv:101",
    act: async (page) => {
      const details = page.getByRole("button", { name: "Details of S2E6" }).first();
      // A wide page folds what was watched into one line; open it when the episode is in there.
      const folded = page.getByRole("button", { name: /watched.*Show/ }).first();
      await details.or(folded).first().waitFor();
      if (!(await details.isVisible())) await folded.click();
      await details.click();
      await page.getByRole("dialog").waitFor();
    },
  },
  { name: "calendar-month", path: "/calendar", act: (page) => view(page, "Month") },
  { name: "calendar-list", path: "/calendar", act: (page) => view(page, "List") },
  { name: "discover", path: "/discover" },
  { name: "my-server", path: "/discover?tab=server" },
  { name: "library", path: "/library" },
  { name: "statistics", path: "/stats" },
  {
    name: "year-in-review",
    path: `/review/${year}`,
    act: (page) => seriesCard(page),
  },
  { name: "search", path: "/search?q=the" },
  { name: "notifications", path: "/notifications" },
  { name: "profile", path: "/profile" },
];

/** The year in review, stopped on "Your series of the year" (the card with a poster). */
async function seriesCard(page) {
  // The story opens full screen, as a dialog over the page, which has the same cards underneath.
  // Its buttons show only to the keyboard (the sides of the card take taps), and the arrow keys
  // move between the cards.
  const story = page.getByRole("dialog").last();
  await story.waitFor();
  const pause = story.getByRole("button", { name: "Pause the cards" }).last();
  await pause.focus();
  await pause.press("Enter");
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(400);
  for (let i = 0; i < 12; i++) {
    // The card shown now; the one leaving fades out over it for a moment.
    const shown = story.locator(".story-slide-in").getByText("Your series of the year");
    if (await shown.first().isVisible()) {
      // The buttons hide again once nothing in them has the focus.
      await page.evaluate(() => document.activeElement?.blur());
      return;
    }
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(400);
  }
  throw new Error('No "Your series of the year" card in the year in review');
}

/** The calendar's view switch, whatever control it is. */
async function view(page, label) {
  for (const role of ["radio", "tab", "button"]) {
    const c = page.getByRole(role, { name: label, exact: true });
    if (await c.count()) {
      await c.first().click();
      return;
    }
  }
  throw new Error(`No "${label}" view on the calendar`);
}

const heroShots = {};
for (const s of SCREENS) {
  if (!wanted(s.name) && !(s.name === "up-next" && wanted("hero"))) continue;
  await both(async (page, size) => {
    await go(page, s.path);
    if (s.act) {
      await s.act(page);
      await settle(page, 500);
    }
    if (wanted(s.name)) await shot(page, s.name, size);
    if (wanted(s.name) && DOCS_COPIES[s.name] === size) docsCopy(s.name, size);
    if (s.name === "up-next") heroShots[size] = await page.screenshot();
  });
  console.log(`  ${s.name}`);
}

// Settings, the admin's pages: the update that is waiting, and the Jellyfin server with its two
// linked people.
if (wanted("manage")) {
  const page = pages.desktop;
  for (const [id, path, name] of [
    ["manage-updates", "/settings/updates", "Updates"],
    ["manage-media-servers", "/settings/media-servers", "Media servers"],
  ]) {
    await go(page, path);
    const section = page.getByRole("region", { name, exact: true });
    await section.scrollIntoViewIfNeeded();
    await settle(page);
    await shot(page, id, "desktop");
    // The crop is taller than the window, and the search bar above it does not belong in it.
    const view = page.viewportSize();
    await page.setViewportSize({ width: view.width, height: 1100 });
    const bar = await page.addStyleTag({ content: "header { visibility: hidden !important }" });
    await settle(page, 300);
    await docsShot(page, id, section);
    await bar.evaluate((el) => el.remove());
    await page.setViewportSize(view);
  }
  await both(async (p, size) => {
    if (size !== "phone") return;
    await go(p, "/settings/updates");
    await shot(p, "manage-updates", size);
  });
  console.log("  manage");
}

// A story card from the year in review, saved as the app saves it.
if (wanted("story-card")) {
  const page = pages.desktop;
  await go(page, `/review/${year}`);
  await seriesCard(page);
  await settle(page);
  await page.evaluate(() => {
    // No share sheet here: the app saves the image instead.
    Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true });
  });
  const downloaded = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Share this card" }).click();
  const download = await downloaded.catch(async (e) => {
    await page.screenshot({ path: join(tmpdir(), "dimfall-story-card-failed.png") });
    throw e;
  });
  // The app's own PNG (1080 × 1920), kept as a JPEG: a quarter of the size, the same picture.
  const card = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const png = readFileSync(await download.path()).toString("base64");
  await card.setContent(
    `<body style="margin:0"><img src="data:image/png;base64,${png}" style="display:block"></body>`,
  );
  await card.evaluate(() => document.images[0].decode());
  save(join(OUT.shots, "story-card.jpg"), await card.screenshot({ type: "jpeg", quality: 88 }));
  await card.close();
  console.log("  story-card");
}

// Importing: Sam brings a Letterboxd export and sees what came in.
if (wanted("import-done")) {
  // Taller than the others, so the result fits in one picture down to "Undo this import".
  const context = await browser.newContext({
    ...common,
    ...DESKTOP,
    viewport: { width: 1440, height: 1500 },
  });
  await signIn(context, seeded.sam);
  const page = await context.newPage();
  await go(page, "/import");
  await page.locator("label").filter({ hasText: "Letterboxd" }).first().click();
  await settle(page);
  const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const catalog = buildCatalog();
  const yearOf = (name) => catalog.films.find((f) => f.title === name).release_date.slice(0, 4);
  // Name, days ago, rating: each seen a little after it came out.
  const films = [
    ["Glass Orchard", 400, 4.5],
    ["The Cartographer's Daughter", 380, 5],
    ["Copper Skyline", 300, 3.5],
    ["Eleven Winters", 250, 4],
    ["Kestrel Point", 200, 4],
    ["Ember Season", 150, 3],
    ["Velvet Tide", 90, 4],
    ["Salt and Static", 60, 3.5],
    ["Moth Season", 40, 2.5],
    ["The Orbit Club", 30, 4],
  ].map(([n, ago, r]) => [n, yearOf(n), ago, r]);
  const csv = (rows) =>
    `${rows.map((r) => r.map((v) => (/[",]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v)).join(",")).join("\n")}\n`;
  const files = [
    {
      name: "diary.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        csv([
          ["Date", "Name", "Year", "Letterboxd URI", "Rating", "Rewatch", "Tags", "Watched Date"],
          ...films.map(([n, y, ago, r], i) => [
            day(ago),
            n,
            y,
            `https://boxd.it/demo${i}`,
            r,
            "",
            "",
            day(ago),
          ]),
        ]),
      ),
    },
    {
      name: "ratings.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        csv([
          ["Date", "Name", "Year", "Letterboxd URI", "Rating"],
          ...films.map(([n, y, ago, r], i) => [day(ago), n, y, `https://boxd.it/demo${i}`, r]),
        ]),
      ),
    },
    {
      name: "watchlist.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        csv([
          ["Date", "Name", "Year", "Letterboxd URI"],
          ...["Signal Garden", "Neon Fathom", "Northbound Lights"].map((n, i) => [
            day(20 - i * 5),
            n,
            yearOf(n),
            `https://boxd.it/demo2${i}`,
          ]),
        ]),
      ),
    },
  ];
  await page.locator('input[type="file"]').setInputFiles(files);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("heading", { name: "Imported" }).waitFor({ timeout: 60_000 });
  await settle(page, 600);
  await docsShot(
    page,
    "import-done",
    page.getByRole("heading", { name: "Bring your history", level: 1 }),
    32,
    page
      .getByRole("button", { name: "Undo this import" })
      .or(page.getByRole("button", { name: "Import another file" }))
      .last(),
  );
  await page.setViewportSize(DESKTOP.viewport);
  await settle(page);
  await shot(page, "import-done", "desktop");
  await context.close();
  console.log("  import-done");
}

// ------------------------------------------------------------------ the hero

if (wanted("hero") && heroShots.phone && heroShots.desktop) {
  const hero = await composeHero(heroShots.phone, heroShots.desktop);
  save(join(OUT.images, "hero.png"), hero);
  save(join(OUT.docs, "hero.png"), hero);
  console.log("  hero");
}

/**
 * The README's picture: the desktop app in a window, the phone in front of it, both standing in
 * the warm light of a room where the lights just went down. Drawn as HTML, photographed at 1×.
 */
async function composeHero(phonePng, desktopPng) {
  const page = await browser.newPage({
    viewport: { width: 1800, height: 1040 },
    deviceScaleFactor: 1,
  });
  const src = (b) => `data:image/png;base64,${b.toString("base64")}`;
  await page.setContent(`<!doctype html><html><head><style>
    html,body{margin:0;width:1800px;height:1040px;overflow:hidden;background:#1B1C20;}
    .glow{position:absolute;inset:0;background:
      radial-gradient(ellipse 62% 46% at 58% 100%, rgba(233,182,92,0.42), rgba(233,182,92,0.12) 55%, rgba(233,182,92,0) 80%),
      radial-gradient(ellipse 90% 70% at 50% 0%, rgba(255,255,255,0.035), rgba(255,255,255,0) 70%);}
    .floor{position:absolute;left:0;right:0;top:968px;height:1px;background:linear-gradient(90deg,rgba(233,182,92,0),rgba(233,182,92,0.45) 50%,rgba(233,182,92,0));}
    .window{position:absolute;left:96px;top:118px;width:1260px;border-radius:14px;overflow:hidden;background:#1F2025;
      box-shadow:0 0 0 1px rgba(255,255,255,0.08),0 40px 90px rgba(0,0,0,0.55),0 12px 30px rgba(0,0,0,0.35);}
    .bar{height:36px;display:flex;align-items:center;gap:8px;padding:0 16px;background:#222328;border-bottom:1px solid #303138;}
    .bar i{width:11px;height:11px;border-radius:50%;background:#3A3B42;display:block;}
    .window img{display:block;width:1260px;height:787.5px;}
    .phone{position:absolute;left:1290px;top:150px;width:392px;height:850px;border-radius:58px;background:#2C2D33;padding:11px;box-sizing:border-box;
      box-shadow:0 0 0 1px rgba(255,255,255,0.10) inset,0 0 0 1px rgba(0,0,0,0.6),0 50px 100px rgba(0,0,0,0.6),0 16px 36px rgba(0,0,0,0.4);}
    .phone img{display:block;width:370px;height:802px;border-radius:47px;}
  </style></head><body>
    <div class="glow"></div><div class="floor"></div>
    <div class="window"><div class="bar"><i></i><i></i><i></i></div><img src="${src(desktopPng)}"></div>
    <div class="phone"><img src="${src(phonePng)}"></div>
  </body></html>`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const png = await page.screenshot();
  await page.close();
  return png;
}

// ------------------------------------------------------------------ the demo

if (wanted("demo") && !args.includes("--no-demo")) {
  save(join(OUT.images, "demo.gif"), await recordDemo());
  console.log("  demo");
}

/**
 * The daily loop on a phone, about ten seconds: mark the next episode on Up Next, the row moves on
 * to the one after, undo. Frames come from Chrome's screencast (no video encoder needed) and are
 * turned into a GIF in the browser with gifenc, frame by frame against the one before, so only
 * what moves is stored.
 */
async function recordDemo() {
  const context = await browser.newContext({ ...common, ...PHONE, deviceScaleFactor: 2 });
  await signIn(context, robin);
  const page = await context.newPage();
  await go(page, "/");
  // A touch marker, so the taps can be seen (demo only, not part of the app).
  await page.evaluate(() => {
    window.__tap = (x, y) => {
      const d = document.createElement("div");
      d.style.cssText = `position:fixed;left:${x - 24}px;top:${y - 24}px;width:48px;height:48px;border-radius:50%;background:rgba(239,237,232,0.28);border:2px solid rgba(239,237,232,0.75);pointer-events:none;z-index:2147483647;`;
      document.body.append(d);
      d.animate(
        [
          { transform: "scale(0.6)", opacity: 1 },
          { transform: "scale(1.15)", opacity: 0 },
        ],
        { duration: 520, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      ).finished.then(() => d.remove());
    };
  });
  const tap = async (locator) => {
    const b = await locator.boundingBox();
    await page.evaluate(([x, y]) => window.__tap(x, y), [b.x + b.width / 2, b.y + b.height / 2]);
    await page.waitForTimeout(120);
    await locator.click();
  };

  const cdp = await context.newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", async ({ data: d, metadata, sessionId }) => {
    frames.push({ data: d, t: metadata.timestamp });
    await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
  const start = Date.now() / 1000;
  await page.waitForTimeout(2000);
  const mark = page.getByRole("button", { name: /^Watched S\d+E\d+/ }).first();
  await tap(mark);
  await page.waitForTimeout(3200);
  const undo = page.getByRole("button", { name: "Undo" }).first();
  await tap(undo);
  await page.waitForTimeout(3000);
  await cdp.send("Page.stopScreencast");
  const end = Date.now() / 1000;
  await context.close();
  if (frames.length === 0) throw new Error("The screencast sent no frames");

  // Resampled to a steady 12.5 frames a second; the latest frame at each tick.
  const FPS_MS = 80;
  const t0 = Math.min(frames[0].t, start);
  const ticks = [];
  for (let t = t0; t <= end; t += FPS_MS / 1000) {
    let f = frames[0];
    for (const x of frames) if (x.t <= t) f = x;
    ticks.push(f.data);
  }

  const encoder = await browser.newPage();
  const lib = readFileSync(join(root, "node_modules/gifenc/dist/gifenc.js"), "utf8");
  await encoder.addScriptTag({ content: `var exports = {};\n${lib}\nwindow.gifenc = exports;` });
  const b64 = await encoder.evaluate(
    async ({ ticks, delay }) => {
      const { GIFEncoder, quantize, applyPalette } = window.gifenc;
      // The phone screen, rounded, on the ground colour.
      const W = 420;
      const H = 864;
      const SW = 380;
      const SH = 824;
      const canvas = new OffscreenCanvas(W, H);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const draw = async (b64) => {
        const img = await createImageBitmap(
          await (await fetch(`data:image/jpeg;base64,${b64}`)).blob(),
        );
        ctx.fillStyle = "#1B1C20";
        ctx.fillRect(0, 0, W, H);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect((W - SW) / 2, (H - SH) / 2, SW, SH, 34);
        ctx.clip();
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, (W - SW) / 2, (H - SH) / 2, SW, SH);
        ctx.restore();
        ctx.strokeStyle = "rgba(255,255,255,0.10)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect((W - SW) / 2 - 0.5, (H - SH) / 2 - 0.5, SW + 1, SH + 1, 34.5);
        ctx.stroke();
        return ctx.getImageData(0, 0, W, H).data;
      };
      // One palette for the whole film, from a few frames across it.
      const samples = [0, 0.3, 0.5, 0.7, 1].map(
        (p) => ticks[Math.min(ticks.length - 1, Math.round(p * (ticks.length - 1)))],
      );
      const pool = new Uint8ClampedArray(W * H * 4 * samples.length);
      for (const [i, s] of samples.entries()) pool.set(await draw(s), i * W * H * 4);
      const palette = quantize(pool, 255);
      const CLEAR = palette.length;
      palette.push([0, 0, 0]);
      while (palette.length < 256) palette.push([0, 0, 0]);

      const gif = GIFEncoder();
      let shown = null;
      let pending = null;
      const flush = () => {
        if (!pending) return;
        gif.writeFrame(pending.index, W, H, {
          palette,
          delay: pending.delay,
          transparent: pending.transparent,
          transparentIndex: CLEAR,
          dispose: 1,
        });
      };
      for (const t of ticks) {
        const index = applyPalette(await draw(t), palette);
        if (!shown) {
          pending = { index, delay, transparent: false };
          shown = index;
          continue;
        }
        let changed = false;
        const out = new Uint8Array(index.length);
        for (let i = 0; i < index.length; i++) {
          if (index[i] === shown[i]) out[i] = CLEAR;
          else {
            out[i] = index[i];
            changed = true;
          }
        }
        if (!changed) {
          pending.delay += delay;
          continue;
        }
        flush();
        pending = { index: out, delay, transparent: true };
        shown = index;
      }
      pending.delay += 1200;
      flush();
      gif.finish();
      const bytes = gif.bytes();
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    },
    { ticks, delay: FPS_MS },
  );
  await encoder.close();
  return Buffer.from(b64, "base64");
}

// ------------------------------------------------------------------ done

await browser.close();
await Promise.all(
  children.map((c) =>
    c.exitCode !== null
      ? null
      : new Promise((r) => {
          c.once("exit", r);
          c.kill();
        }),
  ),
);
try {
  rmSync(data, { recursive: true, force: true });
} catch {
  console.log(`(the data directory ${data} could not be removed yet)`);
}
for (const [path, bytes] of written) console.log(`${path}  ${(bytes / 1024).toFixed(0)} kB`);
process.exit(0);
