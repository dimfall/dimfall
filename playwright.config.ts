import { defineConfig } from "@playwright/test";

const PORT = 8091;
const TMDB_PORT = 8092;

/**
 * End-to-end tests run against the real release build (ADR 0015): one bundled server with a fresh
 * data directory. CI installs Chromium; locally an installed Chrome is used.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.CI ? undefined : "chrome",
    trace: "retain-on-failure",
    // axe reads colours at one instant; mid fade-in they are blended with the ground and fail
    // contrast. Reduced motion shows the final state at once (and exercises that path).
    reducedMotion: "reduce",
  },
  // A fake TMDB first, then the release server pointed at it.
  webServer: [
    {
      command: "node scripts/fake-tmdb.mjs",
      url: `http://127.0.0.1:${TMDB_PORT}/3/genre/movie/list`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { FAKE_TMDB_PORT: String(TMDB_PORT) },
    },
    {
      command: "node scripts/e2e-server.mjs",
      url: `http://127.0.0.1:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_PORT: String(PORT), E2E_TMDB_PORT: String(TMDB_PORT) },
    },
  ],
});
