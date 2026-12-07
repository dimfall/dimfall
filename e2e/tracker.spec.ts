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
  await expect(
    page.getByRole("status").filter({ hasText: "Marked S1E1 as watched" }),
  ).toBeVisible();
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
  await page.getByRole("button", { name: "Mark Season 2 as watched" }).click();
  await expect(page.getByText("5 of 5 aired episodes watched")).toBeVisible();
  await expect(page.getByRole("button", { name: "Up to date" })).toBeVisible();

  // Nothing left to watch next.
  await page.getByRole("link", { name: "Up Next" }).first().click();
  await expect(page.getByRole("heading", { name: "Nothing to watch next" })).toBeVisible();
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
  const shield = page.getByRole("switch", { name: "Spoiler shield" });
  await expect(shield).toBeChecked();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/me/preferences") && r.request().method() === "PATCH" && r.ok(),
  );
  await page.locator(`label:has(input[aria-label="Spoiler shield"])`).click();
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
  await expect(page.getByLabel("When")).toBeVisible();
  await clean(page);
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

  await page.goto(`${local}/settings`);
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
