// The Dimfall theme in a real Jellyfin (engineering §15): sign-in, home, a library, title pages of
// a film, a series and a season, search, a menu, the player and the dashboard, at desktop size and
// on a phone. Each page is checked for the theme's identity (the backdrop's scrim, the title logo,
// the glass header, amber where it belongs), for contrast with axe, photographed (the CI job keeps
// the pictures as an artifact) and saved as a snapshot for working on the CSS offline.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";
import {
  enhancedPanel,
  homeSections,
  mediaBar,
  PLUGIN_CSS,
  pluginStylesheet,
  removePlugins,
} from "./plugins.ts";
import { snapshot } from "./snapshot.ts";

const results = fileURLToPath(new URL("../test-results/", import.meta.url));
const jf = JSON.parse(readFileSync(join(results, "jellyfin.json"), "utf8")) as {
  url: string;
  version: string;
  user: string;
  password: string;
  ids: Record<
    | "movies"
    | "watched"
    | "halfway"
    | "film"
    | "series"
    | "season"
    | "episode"
    | "collection"
    | "person",
    string
  >;
};
const themeBase = (process.env.THEME_URL ?? "http://127.0.0.1:8097/dimfall.css").replace(
  /dimfall\.css$/,
  "",
);
const shots = join(results, "screenshots");
const snapshots = join(results, "snapshots", jf.version);
mkdirSync(shots, { recursive: true });
const [major = 0, minor = 0] = jf.version.split(".").map(Number);
/** 10.11 and later: the title page's newer layout and MUI's screens. */
const modern = major > 10 || minor >= 11;

/** The token values, as the browser reports them. */
const GROUND = "rgb(27, 28, 32)";
const ACCENT = "rgb(233, 182, 92)";
const SURFACE_CARD = "rgb(36, 37, 42)";
const HEAT_4 = "rgb(240, 196, 120)";
const INK = "rgb(239, 237, 232)";

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { ...devices["Pixel 7"] };

/** A computed style of the first visible element that matches. */
async function style(page: Page, selector: string, property: string, pseudo?: string) {
  const el = page.locator(selector).filter({ visible: true }).first();
  await expect(el).toBeVisible();
  return el.evaluate(
    (node, [prop, pseudoElt]) => getComputedStyle(node, pseudoElt).getPropertyValue(prop),
    [property, pseudo ?? null] as const,
  );
}

/** A screenshot for the artifact, and a snapshot for working offline. */
async function shot(page: Page, name: string) {
  // Let images and the short reduced-motion fades settle.
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(shots, `${jf.version}-${name}.png`) });
  await snapshot(page, snapshots, name, themeBase).catch((e) =>
    console.warn(`snapshot ${name}: ${e.message}`),
  );
}

/** No text below AA contrast. */
async function contrast(page: Page, exclude: string[] = []) {
  let axe = new AxeBuilder({ page }).withRules(["color-contrast"]);
  for (const sel of exclude) axe = axe.exclude(sel);
  const { violations } = await axe.analyze();
  const nodes = violations.flatMap((v) =>
    v.nodes.map((n) => `${n.target.join(" ")}: ${n.failureSummary?.split("\n").at(-1)?.trim()}`),
  );
  expect(nodes, "elements below AA contrast").toEqual([]);
}

async function themeIsApplied(page: Page) {
  await page.waitForFunction(
    () => getComputedStyle(document.documentElement).getPropertyValue("--df-accent").trim() !== "",
    undefined,
    { timeout: 30_000 },
  );
  expect(await style(page, "html", "background-color")).toBe(GROUND);
}

/** Goes to a client route, trying the forms the Jellyfin versions use. */
async function go(page: Page, routes: string[], ready: string) {
  for (const route of routes) {
    await page.goto(`${jf.url}/web/#/${route}`);
    const found = await page
      .locator(ready)
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    if (found) return;
  }
  throw new Error(`None of ${routes.join(", ")} showed ${ready}`);
}

async function openLogin(page: Page) {
  await page.goto(`${jf.url}/web/`);
  await expect(page.locator("#loginPage").filter({ visible: true })).toBeVisible({
    timeout: 60_000,
  });
  await themeIsApplied(page);
}

async function signIn(page: Page) {
  await page.locator("#divUsers .card").filter({ visible: true, hasText: jf.user }).click();
  await expect(page.locator("#txtManualPassword")).toBeVisible();
  await page.locator("#txtManualPassword").fill(jf.password);
  await page.locator(".manualLoginForm .button-submit").click();
  await expect(
    page.locator(".itemProgressBarForeground").filter({ visible: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
}

async function newPage(browser: Browser, options: object) {
  const context = await browser.newContext({
    ...options,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  return context.newPage();
}

/** A title page, waited for until its art is in. */
async function titlePage(page: Page, id: string, name: string) {
  // With a logo the written title steps back for sighted readers, so wait for the buttons.
  await go(page, [`details?id=${id}`], ".mainDetailButtons");
  await expect(page.locator("#itemDetailPage:not(.hide) .nameContainer").first()).toContainText(
    name,
  );
  await page.waitForLoadState("networkidle").catch(() => {});
  // The backdrop crossfades from the page before.
  await page.waitForTimeout(1200);
}

/** The identity of a title page with a backdrop: the scrim into the ground, and the logo. */
async function titleIdentity(page: Page, { logo }: { logo: boolean }) {
  const scrim = await page
    .locator("#itemDetailPage:not(.hide) .itemBackdrop")
    .first()
    .evaluate((n) => getComputedStyle(n, "::after").backgroundImage);
  expect(scrim, "the backdrop fades into the ground").toContain("gradient");
  if (logo) {
    const el = page.locator("#itemDetailPage:not(.hide) .detailLogo").first();
    await expect(el, "the title logo is shown").toBeVisible();
    expect(await el.evaluate((n) => getComputedStyle(n).backgroundImage)).toContain("url(");
  }
}

/**
 * The header has no edge: no hairline under it, and its glass is a layer behind the buttons that
 * lets the page show through, blurred (or a plain shade where blur is not available).
 */
async function glassHeader(page: Page) {
  const header = page
    .locator(".skinHeader, .MuiAppBar-root.MuiAppBar-positionFixed")
    .filter({ visible: true })
    .first();
  const [shadow, blur, mask] = await header.evaluate((n) => [
    getComputedStyle(n).boxShadow,
    getComputedStyle(n, "::before").backdropFilter,
    getComputedStyle(n, "::before").maskImage,
  ]);
  expect(shadow, "no hairline under the header").toBe("none");
  expect(blur, "the glass blurs the page").toMatch(/blur\(/);
  expect(mask, "the glass feathers out downward").toContain("linear-gradient");
}

/**
 * Jellyfin's own logo is one colour, the ink token (a drop-shadow in --df-logo, over the logo's
 * own image with its gradient hidden), on 10.10 and 10.11 in the header's title element and on 12
 * in the app bar's button.
 */
async function logoIsInk(page: Page) {
  const logo = page
    .locator(".pageTitleWithDefaultLogo, .MuiAppBar-root .MuiButton-startIcon > img")
    .filter({ visible: true })
    .first();
  await expect(logo, "Jellyfin's logo is shown").toBeVisible();
  const found = await logo.evaluate((n) => ({
    img: n.tagName === "IMG",
    filter: getComputedStyle(n, n.tagName === "IMG" ? null : "::before").filter,
    ownImage: getComputedStyle(n).backgroundSize,
  }));
  expect(found.filter, "the logo's colour is the ink token").toContain(INK);
  // The gradient of the logo's own background is hidden (it is the pseudo-element that is drawn).
  if (!found.img) expect(found.ownImage).toBe("0px 0px");
}

test("sign-in: round faces, the display face, an amber button", async ({ browser }) => {
  const page = await newPage(browser, DESKTOP);
  await openLogin(page);
  // The fonts come through the @import from the theme's own folder, CORS included.
  const loaded = await page.evaluate(async () => {
    const display = await document.fonts.load('750 22px "Bricolage Grotesque"');
    const body = await document.fonts.load('400 16px "Atkinson Hyperlegible Next"');
    return display.length > 0 && body.length > 0;
  });
  expect(loaded, "Bricolage Grotesque and Atkinson Hyperlegible Next load").toBe(true);
  await expect(page.locator("#divUsers .card").filter({ visible: true })).toHaveCount(2);
  expect(await style(page, "#divUsers .cardImageContainer", "border-top-left-radius")).toBe(
    "999px",
  );
  expect(await style(page, "#loginPage h1", "font-family")).toMatch(/^"?Bricolage Grotesque/);
  await logoIsInk(page);
  await shot(page, "login");
  await contrast(page);

  await page.locator("#divUsers .card").filter({ visible: true, hasText: jf.user }).click();
  await page.locator("#txtManualPassword").fill(jf.password);
  expect(await style(page, ".manualLoginForm .button-submit", "background-color")).toBe(ACCENT);
  await shot(page, "login-password");
  await page.context().close();
});

test.describe("desktop", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await newPage(browser, DESKTOP);
    await openLogin(page);
    await signIn(page);
  });
  test.afterAll(async () => {
    await page.context().close();
  });

  test("home: rails of posters, amber progress, a glass header", async () => {
    await page.goto(`${jf.url}/web/`);
    await expect(
      page.locator(".itemProgressBarForeground").filter({ visible: true }).first(),
    ).toBeVisible({ timeout: 60_000 });
    await themeIsApplied(page);
    expect(await style(page, ".itemProgressBarForeground", "background-color")).toBe(ACCENT);
    expect(await style(page, ".cardScalable", "border-top-left-radius")).toBe("8px");
    expect(await style(page, ".sectionTitle", "font-family")).toMatch(/^"?Bricolage Grotesque/);
    // The library's name is drawn into its picture, so the one under it is for screen readers only.
    // (On the live home page, once the picture is in: Jellyfin keeps earlier pages in the DOM.)
    const library = page
      .locator("#indexPage:not(.hide) .overflowBackdropCard[data-type='CollectionFolder']")
      .filter({ has: page.locator(".cardImageContainer.coveredImage") })
      .first()
      .locator(".cardText");
    await expect(library).toBeAttached();
    await expect
      .poll(() => library.evaluate((n) => getComputedStyle(n).clipPath))
      .toBe("inset(50%)");
    await shot(page, "home");
    await logoIsInk(page);
    await glassHeader(page);
    await contrast(page);
    await page.mouse.wheel(0, 900);
    // A rail of posters ends on a whole card: seven fit across at this size.
    const fit = await page.evaluate(() => {
      const rail = Array.from(document.querySelectorAll(".emby-scroller")).find((s) =>
        s.querySelector(".overflowPortraitCard"),
      );
      const card = rail?.querySelector(".overflowPortraitCard");
      if (!rail || !card) return 0;
      const style = getComputedStyle(rail);
      const inner =
        rail.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      return inner / card.getBoundingClientRect().width;
    });
    expect(fit, "posters across a rail").toBeCloseTo(7, 1);
    await shot(page, "home-rails");
  });

  test("plugins: Media Bar, Home Screen Sections and Jellyfin Enhanced in the same look", async () => {
    await page.goto(`${jf.url}/web/`);
    await expect(
      page.locator(".itemProgressBarForeground").filter({ visible: true }).first(),
    ).toBeVisible({ timeout: 60_000 });
    const loaded =
      (await pluginStylesheet(page, PLUGIN_CSS.mediaBar)) &&
      (await pluginStylesheet(page, PLUGIN_CSS.homeSections));
    test.skip(!loaded, "The plugins' stylesheets could not be fetched from jsDelivr");
    const film = await page.evaluate(
      async ([server, id]) => {
        const token = (window as unknown as { ApiClient: { accessToken(): string } }).ApiClient;
        const res = await fetch(`${server}/Items?Ids=${id}&Fields=Overview,Genres`, {
          headers: { Authorization: `MediaBrowser Token="${token.accessToken()}"` },
        });
        const item = (await res.json()).Items[0];
        return {
          id: item.Id as string,
          name: item.Name as string,
          overview: item.Overview as string,
          year: item.ProductionYear as number,
          rating: (item.CommunityRating as number).toFixed(1),
          genres: item.Genres as string[],
        };
      },
      [jf.url, jf.ids.halfway] as const,
    );
    await page.evaluate(
      (html) => {
        document.body.insertAdjacentHTML("beforeend", html);
      },
      mediaBar(jf.url, film, 6),
    );
    await expect(page.locator("#slides-container .logo")).toBeVisible();
    expect(await style(page, "#slides-container .play-button", "background-color")).toBe(ACCENT);
    expect(await style(page, "#slides-container .dot.active", "background-color")).toBe(ACCENT);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "plugin-media-bar");
    await contrast(page, ["#slides-container .backdrop-container"]);

    await homeSections(page);
    await page.locator(".top-ten").first().scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, -120);
    await shot(page, "plugin-home-sections");

    await page.evaluate((html) => {
      document.body.insertAdjacentHTML("beforeend", html);
    }, enhancedPanel());
    expect(await style(page, "#jellyfin-enhanced-panel", "background-color")).toBe(SURFACE_CARD);
    expect(await style(page, ".jellyfin-enhanced-toast", "border-top-left-radius")).not.toBe("8px");
    await shot(page, "plugin-enhanced");
    await contrast(page, ["#slides-container", ".homeSectionsContainer"]);
    await removePlugins(page);
  });

  test("add-on Up Next: an amber mark before Continue Watching", async () => {
    await page.mouse.wheel(0, -2000);
    await page.addStyleTag({ url: `${themeBase}addons/up-next.css` });
    const marked = ".verticalSection:has(.itemProgressBar) .sectionTitle-cards";
    expect(await style(page, marked, "background-color", "::before")).toBe(ACCENT);
    await shot(page, "home-up-next");
  });

  test("library: a grid of posters with amber watched badges", async () => {
    // The library's route differs between versions, so open it the way people do: from home.
    await page.goto(`${jf.url}/web/`);
    const link = page.locator(`a[href*="topParentId=${jf.ids.movies}"]`).first();
    await expect(link).toBeAttached({ timeout: 30_000 });
    await page.goto(`${jf.url}/web/${await link.getAttribute("href")}`);
    await page.waitForURL(new RegExp(`topParentId=${jf.ids.movies}`));
    await expect(page.locator("#indexPage").filter({ visible: true })).toHaveCount(0);
    await expect(page.locator(".playedIndicator").filter({ visible: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    expect(await style(page, ".playedIndicator", "background-color")).toBe(ACCENT);
    // The grid has as many posters across as a rail of the same width: seven here.
    const firstRow = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll(".vertical-wrap .portraitCard")).filter(
        (c) => (c as HTMLElement).offsetParent,
      );
      const top = cards[0]?.getBoundingClientRect().top;
      return cards.filter((c) => Math.abs(c.getBoundingClientRect().top - (top ?? 0)) < 2).length;
    });
    expect(firstRow, "posters across the library").toBe(7);
    await shot(page, "library");
    await contrast(page);
  });

  test("film: the backdrop, its scrim, the logo and an amber Play pill", async () => {
    await titlePage(page, jf.ids.halfway, "Northbound Lights");
    const title = page.locator("#itemDetailPage:not(.hide) .nameContainer .itemName").first();
    expect(await title.evaluate((n) => getComputedStyle(n).fontFamily)).toMatch(
      /^"?Bricolage Grotesque/,
    );
    // The title stays in the page for screen readers when the logo stands in for it.
    expect(await title.evaluate((n) => getComputedStyle(n).display)).not.toBe("none");
    expect(await style(page, ".mainDetailButtons .btnPlay", "background-color")).toBe(ACCENT);
    await shot(page, "film");
    await titleIdentity(page, { logo: true });
    await contrast(page, [".itemBackdrop", ".detailLogo"]);
    await page.mouse.wheel(0, 700);
    await shot(page, "film-more");
  });

  test("a menu: a card above a dimmed screen", async () => {
    await page.mouse.wheel(0, -2000);
    await page.locator(".mainDetailButtons .btnMoreCommands").filter({ visible: true }).click();
    const sheet = page.locator(".actionSheet, .dialog").filter({ visible: true }).first();
    await expect(sheet).toBeVisible();
    await shot(page, "menu");
    // Jellyfin closes its menus on a click outside them.
    await page.mouse.click(8, 450);
    await expect(sheet).toBeHidden();
  });

  test("series: seasons, next up and the cast with photos", async () => {
    await titlePage(page, jf.ids.series, "Northbound");
    await shot(page, "series");
    await titleIdentity(page, { logo: true });
    await contrast(page, [".itemBackdrop", ".detailLogo"]);
    await page.mouse.wheel(0, 800);
    await shot(page, "series-more");
  });

  test("season: the episodes as a grid of stills", async () => {
    test.skip(!jf.ids.season, "No season found");
    await titlePage(page, jf.ids.season, "Northbound");
    await expect(page.locator(".listItemImage").filter({ visible: true }).first()).toBeVisible();
    expect(await style(page, "#childrenContent > .vertical-list", "display")).toBe("grid");
    await shot(page, "season");
    await contrast(page, [".itemBackdrop", ".detailLogo"]);
    await page.locator("#childrenContent .listItem").first().scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 200);
    await shot(page, "season-episodes");
  });

  test("collection: the films in it", async () => {
    await titlePage(page, jf.ids.collection, "Coastline");
    await shot(page, "collection");
  });

  test("search: results as posters", async () => {
    await go(page, ["search.html", "search"], ".searchfields-txtSearch, input[type='search']");
    const field = page.locator(".searchfields-txtSearch, input[type='search']").first();
    await field.fill("the");
    await expect(page.locator(".card").filter({ visible: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    await shot(page, "search");
    await contrast(page);
  });

  test("player: the controls, paused, with chapters, a menu, Skip Intro and Up Next", async () => {
    await titlePage(page, jf.ids.episode, "Northbound");
    await page.locator(".mainDetailButtons .btnPlay").filter({ visible: true }).click();
    await expect(page.locator("video").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForFunction(
      () => (document.querySelector("video")?.currentTime ?? 0) > 0.5,
      undefined,
      { timeout: 30_000 },
    );
    const showControls = async () => {
      await page.mouse.move(700, 500);
      await page.mouse.move(720, 640);
      await expect(page.locator(".videoOsdBottom .btnPause")).toBeVisible();
    };
    await showControls();
    await page.locator(".videoOsdBottom .btnPause").click();
    await page.waitForFunction(() => document.querySelector("video")?.paused === true);
    await showControls();
    // No header glass over the picture: it lit a wide film's black bars into pale bands. Jellyfin
    // 12.4 can keep a second header in the page, so every one is checked.
    const glass = await page
      .locator(".skinHeader.osdHeader")
      .evaluateAll((ns) => ns.map((n) => getComputedStyle(n, "::before").backdropFilter));
    expect(glass.length).toBeGreaterThan(0);
    for (const g of glass) expect(g).toBe("none");
    const seek = page
      .locator(".videoOsdBottom .mdl-slider-background-lower")
      .filter({ visible: true })
      .first();
    await expect(seek).toBeVisible();
    expect(await seek.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(ACCENT);
    // Amber, a shade lighter while it has focus (it was just clicked).
    expect([ACCENT, HEAT_4]).toContain(
      await style(page, ".videoOsdBottom .btnPause", "background-color"),
    );
    // The chapters from the file are marks on the scrubber.
    await expect(page.locator(".videoOsdBottom .sliderMarker").first()).toBeAttached();
    await shot(page, "player");
    await contrast(page, ["video", ".videoPlayerContainer"]);

    // The subtitle menu: a glass sheet over the picture.
    await page.locator(".videoOsdBottom .btnSubtitles").click();
    const menu = page.locator(".actionSheet").filter({ visible: true }).first();
    await expect(menu).toBeVisible();
    await shot(page, "player-subtitles");
    // "Off" closes it (the first row opens a second menu for secondary subtitles).
    await menu
      .locator(".actionSheetMenuItem")
      .filter({ has: page.getByText("Off", { exact: true }) })
      .click();
    await expect(menu).toBeHidden();

    // Skip Intro is Jellyfin's own button (Intro Skipper uses it too); it shows only inside a
    // media segment, which the test library has none of, so the test puts it in as Jellyfin does.
    await page.evaluate(() => {
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div class="skip-button-container" data-df-test><button is="emby-button" type="button" class="skip-button emby-button">Skip Intro<span class="material-icons skip_next" aria-hidden="true"></span></button></div>',
      );
    });
    await showControls();
    expect(await style(page, ".skip-button", "border-top-left-radius")).toBe("999px");
    await shot(page, "player-skip");
    await page.evaluate(() => document.querySelector("[data-df-test]")?.remove());

    // Up Next shows in the last 30 seconds of an episode, while the controls are hidden.
    await page.evaluate(() => {
      const video = document.querySelector("video");
      if (video) {
        video.currentTime = video.duration - 27;
        void video.play();
      }
    });
    const upNext = page.locator(".upNextContainer").filter({ visible: true });
    const shown = await upNext
      .waitFor({ timeout: 25_000 })
      .then(() => true)
      .catch(() => false);
    if (shown) {
      await page.locator(".videoOsdBottom .btnPause").evaluate((n) => (n as HTMLElement).click());
      await shot(page, "player-up-next");
      await contrast(page, ["video", ".videoPlayerContainer"]);
    } else {
      test.info().annotations.push({ type: "note", description: "Up Next did not show" });
    }
    await page.keyboard.press("Escape");
    await page.goBack();
  });

  test("dashboard: the same ground and accent", async () => {
    // From Jellyfin 10.11 the dashboard is a separate app that does not load the server's custom
    // CSS, so it keeps Jellyfin's own look there (the README says so).
    test.skip(modern, "From Jellyfin 10.11 the dashboard loads no custom CSS");
    await go(page, ["dashboard"], ".content-primary, .dashboardSection");
    await themeIsApplied(page);
    await shot(page, "dashboard");
  });
});

test.describe("phone", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await newPage(browser, PHONE);
    await openLogin(page);
    await shot(page, "phone-login");
    await signIn(page);
  });
  test.afterAll(async () => {
    await page.context().close();
  });

  test("phone: home", async () => {
    await expect(page.locator("html")).toHaveClass(/layout-mobile/);
    await shot(page, "phone-home");
    await contrast(page);
  });

  test("phone: a film's title page", async () => {
    await titlePage(page, jf.ids.halfway, "Northbound Lights");
    expect(await style(page, ".mainDetailButtons .btnPlay", "background-color")).toBe(ACCENT);
    await shot(page, "phone-film");
    await titleIdentity(page, { logo: false });
    await contrast(page, [".itemBackdrop", ".detailLogo"]);
    await page.evaluate(() => window.scrollBy(0, 600));
    await shot(page, "phone-film-more");
  });

  test("phone: a series", async () => {
    await titlePage(page, jf.ids.series, "Northbound");
    await shot(page, "phone-series");
    await page.evaluate(() => window.scrollBy(0, 700));
    await shot(page, "phone-series-more");
  });

  test("phone: a season keeps its list of episodes", async () => {
    test.skip(!jf.ids.season, "No season found");
    await titlePage(page, jf.ids.season, "Northbound");
    expect(await style(page, "#childrenContent > .vertical-list", "display")).not.toBe("grid");
    await page.locator("#childrenContent .listItem").first().scrollIntoViewIfNeeded();
    await shot(page, "phone-season");
    await contrast(page, [".itemBackdrop", ".detailLogo"]);
  });

  test("phone: a library", async () => {
    await page.goto(`${jf.url}/web/`);
    const link = page.locator(`a[href*="topParentId=${jf.ids.movies}"]`).first();
    await expect(link).toBeAttached({ timeout: 30_000 });
    await page.goto(`${jf.url}/web/${await link.getAttribute("href")}`);
    await expect(page.locator(".playedIndicator").filter({ visible: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    await shot(page, "phone-library");
    await contrast(page);
  });
});

/**
 * Jellyfin's TV layout, at a TV's size, moved with the arrow keys as with a remote. Jellyfin keeps
 * the chosen layout (Settings → Display → Display mode) in local storage under "layout", and
 * reads it when it starts. With motion, so the focused poster's lift is in the pictures.
 */
test.describe("tv", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      reducedMotion: "no-preference",
      colorScheme: "dark",
    });
    await context.addInitScript(() => localStorage.setItem("layout", "tv"));
    page = await context.newPage();
    await openLogin(page);
    await expect(page.locator("html")).toHaveClass(/layout-tv/);
    await logoIsInk(page);
    await shot(page, "tv-login");
    await signIn(page);
  });
  test.afterAll(async () => {
    await page.context().close();
  });

  /** The card that has focus: its poster wears the amber ring. */
  async function focusedCard() {
    await page.waitForFunction(() => document.activeElement?.closest(".card"), undefined, {
      timeout: 15_000,
    });
    return page.evaluate(() => {
      const scalable = document.activeElement?.closest(".card")?.querySelector(".cardScalable");
      return scalable ? getComputedStyle(scalable).outlineColor : "";
    });
  }

  test("tv: home, a poster in focus", async () => {
    // Into Continue Watching, and one poster along, as with a remote.
    const rail = page.locator(".homeSectionsContainer .verticalSection").nth(1).locator(".card");
    await rail.first().focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(400);
    if (!(await page.evaluate(() => Boolean(document.activeElement?.closest(".card"))))) {
      await rail.nth(1).focus();
    }
    expect(await focusedCard(), "the focused poster's ring").toBe(ACCENT);
    await shot(page, "tv-home");
    await logoIsInk(page);
    await contrast(page);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await shot(page, "tv-home-rails");
  });

  test("tv: a film's title page, a button in focus", async () => {
    await titlePage(page, jf.ids.halfway, "Northbound Lights");
    await page
      .locator(".mainDetailButtons .detailButton:not(.btnPlay)")
      .filter({ visible: true })
      .first()
      .focus();
    // The fill fades in.
    await page.waitForTimeout(500);
    const focused = await page.evaluate(() =>
      document.activeElement ? getComputedStyle(document.activeElement).backgroundColor : "",
    );
    expect(focused, "the focused button fills amber").toBe(ACCENT);
    await shot(page, "tv-film");
    await contrast(page, [".itemBackdrop", ".detailLogo"]);
  });

  test("tv: a season, an episode in focus", async () => {
    test.skip(!jf.ids.season, "No season found");
    await titlePage(page, jf.ids.season, "Northbound");
    await page.locator("#childrenContent .listItem").nth(1).focus();
    await page.locator("#childrenContent .listItem").nth(1).scrollIntoViewIfNeeded();
    await shot(page, "tv-season");
    await contrast(page, [".itemBackdrop", ".detailLogo"]);
  });

  test("tv: a library", async () => {
    await page.goto(`${jf.url}/web/`);
    const link = page.locator(`a[href*="topParentId=${jf.ids.movies}"]`).first();
    await expect(link).toBeAttached({ timeout: 30_000 });
    await page.goto(`${jf.url}/web/${await link.getAttribute("href")}`);
    await expect(page.locator(".playedIndicator").filter({ visible: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.locator(".vertical-wrap .card").nth(2).focus();
    await shot(page, "tv-library");
    await contrast(page);
  });
});
