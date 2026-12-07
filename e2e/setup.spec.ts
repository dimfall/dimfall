import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const code = () => readFileSync(new URL("./.setup-code", import.meta.url), "utf8").trim();

/** Waits until every animation that ends (not a loading shimmer) has finished. */
const settled = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
        // A cancelled animation (its element went away) rejects; that counts as done too.
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );

test("a fresh instance walks through the wizard and ends signed in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { name: /welcome to dimfall/i })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // A wrong code is refused.
  await page.getByRole("textbox", { name: "Setup code" }).fill("AAAA-AAAA-AAAA");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText(/not right/i);

  await page.getByRole("textbox", { name: "Setup code" }).fill(code());
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: /create the admin account/i })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByLabel("Name", { exact: true }).fill("Rowan");
  await page.getByLabel("Username").fill("rowan");
  await page.getByLabel("Password").fill("correct horse 1");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: /where will people reach/i })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  // The TMDB key is optional; left empty here.
  await expect(page.getByRole("heading", { name: /where titles come from/i })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: /is ready/i })).toBeVisible();
  await page.getByRole("button", { name: /create account and sign in/i }).click();

  // A new account starts with picking what you watch; it can be skipped.
  await expect(page.getByRole("heading", { name: "What do you watch?" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Skip for now" }).first().click();

  // Then where I watch and notifications, each skippable too. Axe measures once the step's
  // entrance has finished (a half-faded button reads as low contrast).
  await expect(page.getByRole("heading", { name: "Where do you watch?" })).toBeVisible();
  await settled(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: "Hear when it airs" })).toBeVisible();
  await settled(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Skip for now" }).click();

  await expect(page.getByRole("heading", { name: "Up Next" })).toBeVisible();

  // The shell works: the profile page greets you, the gear leads to Settings, which says who is
  // signed in, and axe is happy.
  await page.getByRole("link", { name: /Rowan/ }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Rowan" })).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page.getByText(/signed in as rowan/i)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // The wizard never comes back; signed out, the sign-in page is shown.
  await page.goto("/setup");
  await expect(page).not.toHaveURL(/\/setup$/);
});

test("signing in with a wrong password shows a message, the right one works", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  await page.goto("/sign-in");
  await page.getByLabel("Username").fill("rowan");
  await page.getByLabel("Password").fill("wrong password!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/do not match/i);
  await page.getByLabel("Password").fill("correct horse 1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Up Next" })).toBeVisible();
});

test("the app can be installed and takes part in the share sheet", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/json/);
  const m = await res.json();
  expect(m).toMatchObject({
    name: "Dimfall",
    display: "standalone",
    start_url: "/",
    share_target: { action: "/share", method: "GET" },
  });
  expect(m.icons.length).toBeGreaterThan(0);
  for (const icon of m.icons) expect((await request.get(icon.src)).status()).toBe(200);
  // The service worker must come from our own origin, and never be served from a long cache.
  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["content-type"]).toMatch(/javascript/);
  expect(sw.headers()["cache-control"] ?? "no-cache").not.toMatch(/immutable|max-age=\d{5,}/);
});
