import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./api/app.ts";
import { processIo, restoreCommand } from "./backup/restore.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { createLog } from "./log.ts";
import { findMigrationsDir, start } from "./main.ts";

/** Entry point: runs the CLI commands (`rebuild-derived`, `reset-admin`, `restore`) or starts the server. */

const command = process.argv[2];

try {
  const config = loadConfig();
  if (command === "rebuild-derived") {
    // Recomputes statuses and progress from the watch events (ADR 0004).
    const core = await start({ ...config, WORKER: "off" });
    console.log(`Rebuilt ${core.tracking.rebuild()} title rows.`);
    await core.stop();
    process.exit(0);
  }
  if (command === "reset-admin") {
    // A one-time reset link for an admin who cannot sign in (engineering §3).
    const core = await start({ ...config, WORKER: "off" });
    const r = await core.admin.resetAdmin(process.argv[3]);
    await core.stop();
    if (!r.ok) {
      console.error(r.message);
      process.exit(1);
    }
    console.log(
      `Reset link for the admin "${r.username}". It works once, until ${new Date(r.expiresAt).toISOString()}:`,
    );
    console.log(r.url);
    if (r.url.startsWith("/")) {
      console.log("No public address is set: open it on the address you use for the app.");
    }
    process.exit(0);
  }
  if (command === "restore") {
    // Puts a backup back while the server is stopped (engineering §2).
    const dataDir = config.DATA_DIR;
    const migrationsDir = findMigrationsDir();
    const args = process.argv.slice(3);
    process.exit(await restoreCommand(args, { dataDir, migrationsDir, io: processIo() }));
  }
  if (command) {
    console.error(`Unknown command "${command}". Available: rebuild-derived, reset-admin, restore`);
    process.exit(2);
  }
  const log = createLog(config.LOG_LEVEL);
  const core = await start(config, { log: log.line });
  // Release layout: server.mjs, web/ and migrations/ side by side. In the source tree the web
  // app is built into ../web/dist.
  const webDir =
    config.WEB_DIR ??
    fileURLToPath(
      new URL(import.meta.url.endsWith(".mjs") ? "./web" : "../../web/dist", import.meta.url),
    );
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    catalog: core.catalog,
    browse: core.browse,
    images: core.images,
    tracking: core.tracking,
    calendar: core.calendar,
    diary: core.diary,
    notifications: core.notifications,
    serverNews: core.serverNews,
    accounts: core.accounts,
    admin: core.admin,
    ratings: core.ratings,
    people: core.people,
    follows: core.follows,
    media: core.media,
    jellyfinPlugin: core.jellyfinPlugin,
    stats: core.stats,
    lists: core.lists,
    social: core.social,
    comments: core.comments,
    metadataKey: core.metadataKey,
    links: core.links,
    avatars: core.avatars,
    channels: core.channels,
    arr: core.arr,
    switching: core.switching,
    forYou: core.forYou,
    updates: core.updates,
    system: core.system,
    backupAdmin: core.backupAdmin,
    webDir,
  });
  const server = serve({ fetch: app.fetch, port: config.PORT });
  const shutdown = () => {
    server.close();
    void core.stop().then(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
