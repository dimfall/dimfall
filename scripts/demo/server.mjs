// The server for the launch screenshots: the app as `node apps/server/src/index.ts` starts it, with
// the release build's web app, pointed at the demo TMDB (scripts/demo-tmdb.mjs), and with two fakes
// the screens need: a GitHub that has a newer release (Manage → Updates; the server is told it runs
// 1.2.0) and a small Jellyfin server (Manage → Media servers). Only for scripts/screenshots.mjs.
//
// Environment: DATA_DIR, PORT, DEMO_TMDB_PORT (default 8094), DEMO_JELLYFIN_PORT (default 8096).
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp } from "../../apps/server/src/api/app.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { start } from "../../apps/server/src/main.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tmdb = `http://127.0.0.1:${process.env.DEMO_TMDB_PORT ?? "8094"}`;
const JELLYFIN_PORT = Number(process.env.DEMO_JELLYFIN_PORT ?? 8096);

Object.assign(process.env, {
  WEB_DIR: process.env.WEB_DIR ?? join(root, "release/dimfall/web"),
  TMDB_API_KEY: "demo-key",
  TMDB_API_BASE: `${tmdb}/3`,
  TMDB_IMAGE_BASE: `${tmdb}/t/p`,
  TVMAZE_API_BASE: `${tmdb}/tvmaze`,
  // The fake Jellyfin runs on this machine.
  ALLOW_LOOPBACK_URLS: "true",
});

/** The release the fake GitHub offers, with notes as a real release would have them. */
const RELEASE = {
  tag_name: "v1.3.0",
  name: "1.3.0",
  html_url: "https://github.com/dimfall/dimfall/releases/tag/v1.3.0",
  published_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  prerelease: false,
  draft: false,
  body: [
    "## New",
    "* The calendar can show a whole season at once",
    "* Lists can be sorted by when you added a title",
    "* Plex: managed users can link themselves with a PIN",
    "## Fixes",
    "* Up Next keeps its place after marking a special",
    "* The year in review counts rewatches once",
  ].join("\n"),
};
const github = async () => ({
  status: 200,
  text: JSON.stringify(RELEASE),
  headers: { etag: '"1"' },
});

// A Jellyfin server with three users and nothing playing.
const jellyfin = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  const send = (body) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (path === "/System/Info/Public")
    return send({ ServerName: "Living room", Version: "10.11.2" });
  if (path === "/Users") {
    return send([
      { Id: "4f2a9c01", Name: "robin" },
      { Id: "7b3e5d02", Name: "sam" },
      { Id: "9c1f7e03", Name: "kids" },
    ]);
  }
  if (path === "/Sessions" || path === "/Plugins") return send([]);
  return send({ Items: [], TotalRecordCount: 0 });
});
jellyfin.listen(JELLYFIN_PORT, "127.0.0.1");

const config = loadConfig();
const core = await start(config, {
  updates: { version: "1.2.0", repository: "dimfall/dimfall", send: github },
});
const { serve } = await import(
  pathToFileURL(createRequire(join(root, "apps/server/package.json")).resolve("@hono/node-server"))
    .href
);
const { app } = createApp({ ...core, config, webDir: process.env.WEB_DIR });
const server = serve({ fetch: app.fetch, port: config.PORT });
console.log(`Demo server on http://127.0.0.1:${config.PORT}`);
const shutdown = () => {
  server.close();
  jellyfin.close();
  void core.stop().then(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
