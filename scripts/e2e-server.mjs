// Starts the release server on a fresh data directory for the e2e tests and writes the setup
// code (read from its output) to a file the tests pick up.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const data = mkdtempSync(join(tmpdir(), "dimfall-e2e-"));
const child = spawn(
  process.execPath,
  ["--disable-warning=ExperimentalWarning", join(root, "release/dimfall/server.mjs")],
  {
    env: {
      ...process.env,
      DATA_DIR: data,
      PORT: process.env.E2E_PORT ?? "8091",
      WORKER: "off",
      // The fake TMDB (scripts/fake-tmdb.mjs): no key and no internet needed.
      TMDB_API_KEY: "e2e-key",
      TMDB_API_BASE: `http://127.0.0.1:${process.env.E2E_TMDB_PORT ?? "8092"}/3`,
      TVMAZE_API_BASE: `http://127.0.0.1:${process.env.E2E_TMDB_PORT ?? "8092"}/tvmaze`,
      TMDB_IMAGE_BASE: `http://127.0.0.1:${process.env.E2E_TMDB_PORT ?? "8092"}/t/p`,
    },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
  const code = /Setup code: (\S+)/.exec(String(chunk))?.[1];
  if (code) writeFileSync(join(root, "e2e", ".setup-code"), code);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (c) => process.exit(c ?? 0));
