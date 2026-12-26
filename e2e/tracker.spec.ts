import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

/**
 * Persona A (§13 phase 1): someone who tracks everything by hand. Runs after setup.spec.ts,
 * which created the account, against the release build and a fake TMDB.
 */

type Cookies = Awaited<ReturnType<BrowserContext["cookies"]>>;
let session: Cookies | undefined;

/**
 * Signs in once (Better Auth limits sign-in attempts per address, so a test run must not sign in
 * over and over) and lets later tests reuse the session cookie.
 */
async function signIn(page: Page) {
  if (session) {
    await page.context().addCookies(session);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Up Next" })).toBeVisible();
    return;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto("/sign-in");
    await page.getByLabel("Username").fill("rowan");
    await page.getByLabel("Password").fill("correct horse 1");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const limited = page.getByText("Too many attempts");
    const home = page.getByRole("heading", { name: "Up Next" });
    await expect(limited.or(home)).toBeVisible();
    if (await home.isVisible()) {
      session = await page.context().cookies();
      return;
    }
    await page.waitForTimeout(11_000);
  }
  throw new Error("Could not sign in");
}

/**
 * No accessibility violations, measured once entrance animations have finished: halfway through a
 * fade the text is partly transparent and axe would report its contrast as too low. Endless
 * animations (skeleton shimmer) are not waited for.
 */
const clean = async (page: Page) => {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
};

test.describe.configure({ mode: "serial" });

test("find a series, mark it in every way, undo, and finish it", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Nothing to watch next" })).toBeVisible();
  await clean(page);

  // Search by name and open the title.
  // The top bar search shows results under the field.
  await page.getByRole("searchbox", { name: "Search films and series" }).fill("lantern");
  await page
    .getByRole("link", { name: /The Lantern Keepers/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "The Lantern Keepers" })).toBeVisible();
  await expect(page.getByText("0 of 5 aired episodes watched")).toBeVisible();
  await expect(page.getByText("Availability by JustWatch")).toBeVisible();
  await clean(page);

  // One tap marks the next episode; Undo takes it back.
  await page.getByRole("button", { name: "Mark S1E1 as watched" }).first().click();
  await expect(page.getByText("Marked S1E1 as watched")).toBeVisible();
  await expect(page.getByText("1 of 5 aired episodes watched")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("0 of 5 aired episodes watched")).toBeVisible();

  // Episode 3 with everything before it, dated by the air dates.
  await page.getByRole("button", { name: "More options for S1E3" }).click();
  const sheet = page.getByRole("dialog");
  // A switch is a label around a visually hidden input: press the label.
  await sheet.locator("label", { hasText: "Also mark everything before it" }).click();
  await expect(sheet.getByRole("switch", { name: "Also mark everything before it" })).toBeChecked();
  await sheet.getByRole("radio", { name: "By their air dates" }).check();
  await sheet.getByRole("button", { name: "Mark as watched" }).click();
  await expect(page.getByText("3 of 5 aired episodes watched")).toBeVisible();

  // The whole second season in one go, which finishes what has aired.
  await page.getByRole("tab", { name: "Season 2" }).click();
  await page.getByRole("button", { name: "Mark season: Season 2" }).click();
  await expect(page.getByText("5 of 5 aired episodes watched")).toBeVisible();
  await expect(page.getByRole("button", { name: "Up to date" })).toBeVisible();

  // Nothing left to watch next.
  await page.getByRole("link", { name: "Up Next" }).first().click();
  await expect(page.getByRole("heading", { name: "Nothing to watch next" })).toBeVisible();
});

test("the title page and Up Next hold at every size, with no sideways scroll", async ({ page }) => {
  await signIn(page);
  for (const size of [
    { width: 390, height: 844 },
    { width: 820, height: 1180 },
    { width: 1024, height: 768 },
    { width: 1180, height: 820 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size);
    for (const path of ["/title/tv:9001", "/title/movie:7001", "/"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (path !== "/") await expect(page.getByRole("slider", { name: "My rating" })).toBeVisible();
      await clean(page);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
        `${path} at ${size.width}`,
      ).toBe(true);
    }
  }
});

test("a film marked while offline is kept and sent when the connection returns", async ({
  page,
  context,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "Discover" }).first().click();
  await page
    .getByRole("link", { name: /Northbound/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Northbound" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark as watched" })).toBeVisible();

  await context.setOffline(true);
  await page.getByRole("button", { name: "Mark as watched" }).click();
  // Shown at once, and the app says it is waiting.
  await expect(page.getByRole("button", { name: "Watch again" })).toBeVisible();
  await expect(page.getByText("Offline. 1 change waits to be sent.")).toBeVisible();

  const sent = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/events") && r.request().method() === "POST" && r.ok(),
  );
  await context.setOffline(false);
  await sent;

  // It is really on the server: a fresh load still shows it.
  await page.reload();
  await expect(page.getByRole("button", { name: "Watch again" })).toBeVisible();
});

test("the library shows both titles by status, and the spoiler shield hides what is next", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "Library" }).first().click();
  await expect(page.getByRole("heading", { name: "Up to date" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Watched" })).toBeVisible();
  await expect(page.getByRole("link", { name: /The Lantern Keepers/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Northbound/ })).toBeVisible();
  await clean(page);

  // Filtering to films leaves only the film.
  await page.getByText("Films", { exact: true }).click();
  await expect(page.getByRole("link", { name: /The Lantern Keepers/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Northbound/ })).toBeVisible();

  // Settings: turning the spoiler shield off is remembered.
  await page.getByRole("link", { name: "Settings" }).first().click();
  await page.getByRole("link", { name: "Viewing and region" }).click();
  const shield = page.getByRole("switch", { name: "Spoiler shield" });
  await expect(shield).toBeChecked();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/me/preferences") && r.request().method() === "PATCH" && r.ok(),
  );
  await page.locator("label", { hasText: "Spoiler shield" }).click();
  await expect(shield).not.toBeChecked();
  await saved;
  await page.reload();
  await expect(page.getByRole("switch", { name: "Spoiler shield" })).not.toBeChecked();
});

test("a link shared from another app opens the title", async ({ page }) => {
  await signIn(page);
  await page.goto(`/share?url=${encodeURIComponent("https://www.imdb.com/title/tt9000001/")}`);
  await expect(page.getByRole("heading", { name: "The Lantern Keepers" })).toBeVisible();
  await page.goto(`/share?title=${encodeURIComponent("Northbound | Netflix")}`);
  await expect(page.getByRole("heading", { name: "Search" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Northbound/ })).toBeVisible();
});

test("the calendar opens from the tab bar and offers the private link", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Calendar" }).first().click();
  await expect(page.getByRole("heading", { name: "Calendar" })).toBeVisible();
  // Back looks like going back, and only that: the next screen is an ordinary one again.
  const nav = () => page.evaluate(() => document.documentElement.dataset.nav);
  await page.goBack();
  await expect.poll(nav).toBe("back");
  await page.getByRole("link", { name: "Calendar" }).first().click();
  await expect.poll(nav).toBe("tab");
  await expect(page.getByRole("heading", { name: "Calendar" })).toBeVisible();
  // A computer opens with the month; the list is one press away.
  await clean(page);
  await page.getByRole("button", { name: "List", exact: true }).click();
  // The fake series aired years ago, so nothing is coming up.
  await expect(page.getByRole("heading", { name: "Nothing coming up" })).toBeVisible();
  await clean(page);
  await page.getByRole("button", { name: "Subscribe" }).click();
  await page.getByRole("button", { name: "Turn on the calendar link" }).click();
  const link = await page.getByLabel("Your calendar link").inputValue();
  expect(link).toMatch(/\/ical\/[A-Za-z0-9_-]{43}\.ics$/);
  // The link works without signing in.
  const res = await page.request.get(new URL(link).pathname, { headers: { cookie: "" } });
  expect(res.status()).toBe(200);
  expect(await res.text()).toContain("BEGIN:VCALENDAR");
});

test("the diary lists what was watched, month by month", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Library" }).first().click();
  await page.getByText("Watched", { exact: true }).first().click();
  // Everything in the journey was marked today, so it sits under the current month.
  await expect(page.getByRole("heading", { level: 2 }).first()).toContainText(/\d{4}/);
  // A row opens its rating, reaction and review.
  await expect(page.getByRole("button", { name: /Northbound/ })).toBeVisible();
  await clean(page);
});

test("a rating is kept: five stars for the film, still there after a reload", async ({ page }) => {
  await signIn(page);
  await page.goto("/title/movie:7001");
  const stars = page.getByRole("slider", { name: "My rating" });
  await expect(stars).toBeVisible();
  const saved = page.waitForResponse(
    (r) =>
      // The client encodes the colon in the target (movie%3A7001).
      r.url().includes("/api/v1/opinions/movie") && r.request().method() === "PATCH" && r.ok(),
  );
  await stars.focus();
  await page.keyboard.press("End");
  await saved;
  await expect(stars).toHaveAttribute("aria-valuenow", "5");
  await clean(page);
  await page.reload();
  await expect(page.getByRole("slider", { name: "My rating" })).toHaveAttribute(
    "aria-valuenow",
    "5",
  );
});

test("the bell opens the notification panel, and push can be set up in Settings", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No notifications yet" })).toBeVisible();
  await clean(page);
  await page.getByRole("button", { name: "Close Notifications" }).click();
  await page.getByRole("link", { name: "Settings" }).first().click();
  await page.getByRole("link", { name: "Notifications", exact: true }).click();
  await expect(page.getByLabel("Send them")).toBeVisible();
  await clean(page);
});

// The test server has no Seerr, so its two answers are stood in for; the service worker would
// otherwise answer before the stand-ins.
test.describe("with Seerr", () => {
  test.use({ serviceWorkers: "block" });

  test("requests have their own tab in Discover, on a phone, a tablet and a desktop", async ({
    page,
  }) => {
    const request = (id: number, title: string, status: string, extra: object = {}) => ({
      id,
      titleKey: `movie:${7000 + id}`,
      title,
      year: 2024,
      posterPath: null,
      seasons: null,
      status,
      requestedAt: "2026-01-19T10:00:00.000Z",
      requestedBy: null,
      ...extra,
    });
    await page.route("**/api/v1/server/requests", (route) =>
      route.fulfill({
        json: {
          connected: true,
          source: "seerr",
          seerrDown: false,
          items: [
            request(1, "Northbound", "available"),
            request(2, "A Very Long Title About the People Who Kept the Lanterns Lit", "approved"),
            request(3, "Qualm", "pending"),
            request(4, "Moth", "declined"),
          ],
        },
      }),
    );
    await page.route("**/api/v1/server/requests/pending", (route) =>
      route.fulfill({
        json: {
          items: [
            request(5, "Second Bell", "pending", {
              titleKey: "tv:9002",
              seasons: [1, 2],
              requestedBy: "Sam",
            }),
          ],
        },
      }),
    );
    await signIn(page);
    for (const size of [
      { width: 390, height: 844 },
      { width: 820, height: 1180 },
      { width: 1280, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.goto("/discover");
      // The word itself: the radio behind it is hidden from the pointer.
      await page.locator('[data-tab="requests"]').click();
      await expect(page).toHaveURL(/tab=requests/);
      await expect(page.getByRole("heading", { name: "Waiting for your approval" })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("list", { name: "My requests" })).toBeVisible();
      await clean(page);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await page.goBack();
      await expect(page).not.toHaveURL(/tab=requests/);
    }
  });
});

test("a passkey is added on this device and signs in without a password", async ({ page }) => {
  await signIn(page);
  // A passkey is bound to a domain, and an IP address cannot be one: this test moves to localhost
  // and makes that the public address (the server rebuilds its sign-in for it).
  const port = new URL(page.url()).port;
  const local = `http://localhost:${port}`;
  const saved = await page.evaluate(async (url) => {
    const r = await fetch("/api/v1/instance/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publicUrl: url }),
    });
    return r.status;
  }, local);
  expect(saved).toBe(200);

  // Chromium's virtual authenticator stands in for a phone's fingerprint reader.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await page.goto(`${local}/sign-in`);
  await page.getByLabel("Username").fill("rowan");
  await page.getByLabel("Password").fill("correct horse 1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Up Next" })).toBeVisible();

  await page.goto(`${local}/settings/account`);
  await page.getByRole("button", { name: "Passkeys" }).click();
  // The password first, so a borrowed session cannot add a way in of its own.
  await page.getByLabel("Your password").fill("correct horse 1");
  await page.getByRole("button", { name: "Add a passkey on this device" }).click();
  await expect(page.getByText("Passkey added. Next time, sign in with it.")).toBeVisible();
  await clean(page);

  // Signed out: the passkey alone brings me back in.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Up Next" })).toBeVisible();
});

test("the library on a desktop and a tablet: a panel beside the list, selecting, no sideways scroll", async ({
  page,
}) => {
  await signIn(page);
  const fits = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

  await page.goto("/library");
  const row = page.getByRole("row", { name: "The Lantern Keepers" });

  // A right-click beside the title opens the menu; the menu key's route closes on Escape.
  const size = await row.boundingBox();
  await row.click({ button: "right", position: { x: (size?.width ?? 2) - 20, y: 20 } });
  const menu = page.getByRole("menu", { name: "The Lantern Keepers" });
  await expect(menu.getByRole("menuitem", { name: /Pick a date/ })).toBeVisible();
  await clean(page);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await row.press("Shift+F10");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");

  await row.click();
  const panel = page.getByRole("region", { name: "Details of The Lantern Keepers" });
  await expect(panel.getByRole("slider", { name: "Your rating" })).toBeVisible();
  await fits();
  await clean(page);

  // Back closes the panel.
  await page.goBack();
  await expect(panel).toHaveCount(0);

  // By keys: select, then let go.
  await row.focus();
  await page.keyboard.press("x");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("toolbar", { name: "Selected titles" })).toBeVisible();
  await clean(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("toolbar")).toHaveCount(0);

  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.getByRole("button", { name: "Filters" })).toBeVisible();
  await fits();
  await clean(page);
});

// The server's side is answered here: the e2e server runs without a media server and its jobs.
test("on my server: a suggestion, the filters and everything, at phone and desktop size", async ({
  page,
}) => {
  await signIn(page);
  const film = (key: string, title: string) => ({
    key,
    kind: "movie",
    title,
    year: 2025,
    posterPath: null,
    score: 8.1,
    minutes: 98,
    addedAt: new Date().toISOString(),
    progress: null,
    next: null,
    onWatchlist: false,
  });
  const items = [film("movie:9001", "Harbour Lights"), film("movie:9002", "Second Tide")];
  const head = { state: "ready", asOf: new Date().toISOString(), servers: ["Home"], count: 2 };
  await page.route(/\/api\/v1\/my-server\/state/, (r) => r.fulfill({ json: { state: "ready" } }));
  await page.route(/\/api\/v1\/my-server(\?|$)/, (r) =>
    r.fulfill({ json: { ...head, items, nextCursor: null } }),
  );
  await page.route(/\/api\/v1\/my-server\/home/, (r) =>
    r.fulfill({
      json: {
        ...head,
        suggestions: items.map((item) => ({
          item,
          reason: { code: "top", because: null, since: null },
        })),
        rails: { top: items, watchlist: [], started: [], new: items, because: [] },
        moods: ["tense"],
      },
    }),
  );
  const fits = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await page.goto("/discover");
    await page.getByRole("radio", { name: "On my server" }).click({ force: true });
    const card = page.getByRole("region", { name: "Tonight, maybe" });
    await expect(card.getByRole("heading", { name: "Harbour Lights" })).toBeVisible();
    await card.getByRole("button", { name: "Another one" }).press("Enter");
    await expect(card.getByRole("heading", { name: "Second Tide" })).toBeVisible();
    await fits();
    await clean(page);

    await page.getByRole("button", { name: "Filters" }).press("Enter");
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await sheet.getByLabel("In the mood for").selectOption("tense");
    await clean(page);
    await sheet.getByRole("button", { name: "Show 2 titles" }).click();
    await expect(page).toHaveURL(/mood=tense/);

    await page.getByRole("button", { name: "Everything on your server (2)" }).click();
    await expect(page.getByRole("heading", { name: "Everything on your server" })).toBeVisible();
    await fits();
    await clean(page);
    await page.getByRole("link", { name: "On my server" }).click();
    await expect(page).toHaveURL(/tab=server&mood=tense|mood=tense&tab=server/);
  }
});

test("every settings page fits a phone, a tablet and a desktop", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const pages = [
    "account",
    "viewing",
    "notifications",
    "friends",
    "import",
    "my-servers",
    "calendar",
    "accounts",
    "sign-in",
    "media-servers",
    "requests",
    "titles",
    "address",
    "updates",
    "system",
    "backups",
    "about",
  ];
  await page.goto("/settings");
  for (const width of [390, 820, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const name of ["", ...pages]) {
      // Within the app, as a choice in the list does it: no reload for every page.
      await page.evaluate(
        (to) => history.pushState({}, "", to),
        name ? `/settings/${name}` : "/settings",
      );
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeAttached();
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main .skeleton")).toHaveCount(0);
      // The app's own Back stays away from a page, and from the list beside one.
      if (name || width === 1280)
        await expect(page.getByRole("button", { name: "Back", exact: true })).toBeHidden();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        `${name || "list"} at ${width}`,
      ).toBeLessThanOrEqual(0);
      if (process.env.SHOTS)
        await page.screenshot({ path: `${process.env.SHOTS}/${name || "list"}-${width}.png` });
      if (width === 390 || width === 1280) await clean(page);
    }
  }
});
