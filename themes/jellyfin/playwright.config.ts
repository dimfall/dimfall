import { defineConfig } from "@playwright/test";

/**
 * The theme against a real Jellyfin (engineering §15). CI starts Jellyfin in Docker, serves dist/
 * and runs test/setup-jellyfin.mjs first; this only drives the browser. Run it as `pnpm theme:e2e`.
 */
export default defineConfig({
  testDir: "test",
  testMatch: "*.spec.ts",
  outputDir: "test-results/playwright",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    viewport: { width: 1440, height: 900 },
    channel: process.env.CI ? undefined : "chrome",
    trace: "retain-on-failure",
    // axe reads colours at one instant; reduced motion shows every element in its final state.
    reducedMotion: "reduce",
    colorScheme: "dark",
  },
});
