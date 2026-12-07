// Serves themes/jellyfin/dist the way jsDelivr will: static files with CORS, so the fonts load
// from another origin than Jellyfin's. For the theme's test (engineering §15).
//
//   node themes/jellyfin/test/serve.mjs [port]   (default 8097)
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const port = Number(process.argv[2] ?? 8097);
const TYPES = { ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".txt": "text/plain" };

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
  const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
  if (path.includes("..")) {
    res.writeHead(400, headers).end();
    return;
  }
  try {
    const body = await readFile(join(dist, path));
    res.writeHead(200, {
      ...headers,
      "Content-Type": TYPES[extname(path)] ?? "application/octet-stream",
    });
    res.end(body);
  } catch {
    res.writeHead(404, headers).end();
  }
}).listen(port, "127.0.0.1", () => console.log(`Serving the theme on http://127.0.0.1:${port}/`));
