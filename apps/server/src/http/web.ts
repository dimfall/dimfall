import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Router } from "../api/env.ts";
import type { LinkPreview } from "../social/links.ts";

/** Serves the built web app with an SPA fallback, and the Open Graph tags for public links. */

export interface WebOptions {
  /** The preview of a public link, for the page's Open Graph tags. */
  preview?: (id: string) => LinkPreview | null;
  /** The address people reach the service at, if configured; else the request's own. */
  publicUrl?: () => string | null | undefined;
  productName?: string;
}

/**
 * Instances hold people's own viewing: search engines stay out. Public links may be fetched, so
 * chat apps that honour robots.txt can show a preview; their pages say noindex themselves.
 */
const ROBOTS = "User-agent: *\nAllow: /p/\nDisallow: /\n";

/** A path that names a file (an image, a script, a text file): missing, it is a 404, not the app. */
const FILE_PATH =
  /\.(txt|xml|json|webmanifest|js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?)$/i;

const attr = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The shell with the link's title and Open Graph tags in its head. */
export function withPreview(
  html: string,
  p: LinkPreview,
  origin: string,
  id: string,
  product: string,
) {
  const image = p.image
    ? `${origin}/api/images/w780${p.image}?link=${encodeURIComponent(id)}`
    : null;
  const tags = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${attr(product)}" />`,
    `<meta property="og:title" content="${attr(p.title)}" />`,
    `<meta property="og:description" content="${attr(p.description)}" />`,
    `<meta name="description" content="${attr(p.description)}" />`,
    `<meta property="og:url" content="${attr(`${origin}/p/${id}`)}" />`,
    image ? `<meta property="og:image" content="${attr(image)}" />` : "",
    `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />`,
  ]
    .filter(Boolean)
    .join("\n    ");
  const title = `<title>${attr(`${p.title} · ${product}`)}</title>`;
  // A function as replacement, so a "$" in a title is taken literally.
  return /<title>[^<]*<\/title>/.test(html)
    ? html.replace(/<title>[^<]*<\/title>/, () => `${title}\n    ${tags}`)
    : html.replace("</head>", () => `${title}\n    ${tags}\n  </head>`);
}

/**
 * Serves the built web app next to the API (one process, one port, ADR 0003). Hashed assets are
 * cached for a year; index.html is never cached, so a new release shows up on the next load.
 * The build writes brotli and gzip copies next to each file; the one the browser accepts is sent.
 * Paths under /api keep their JSON problem answers; a missing file is a 404; any other unknown
 * path gets the app shell and the client router decides.
 */
export function serveWeb(app: Router, webDir: string, opts: WebOptions = {}) {
  if (!existsSync(join(webDir, "index.html"))) return false;
  // serveStatic wants a path relative to the working directory.
  const root = relative(process.cwd(), webDir) || ".";
  const notApi = (path: string) => !path.startsWith("/api/") && path !== "/api";

  // Headers are set before the static handler builds its response: rebuilding a streamed file
  // response afterwards breaks its content length.
  const assets = serveStatic({ root, precompressed: true });
  app.use("/assets/*", (c, next) => {
    // Only a file that exists gets the long cache time; a missing one must not be cached.
    const file = resolve(webDir, `.${decodeURIComponent(c.req.path)}`);
    if (file.startsWith(resolve(webDir) + sep) && existsSync(file)) {
      c.header("cache-control", "public, max-age=31536000, immutable");
    }
    return assets(c, next);
  });
  const files = serveStatic({ root, precompressed: true });
  const shell = serveStatic({ root, path: "index.html", precompressed: true });
  // A public link gets its own title and preview tags, so a chat app shows what it is. The shell
  // is read once: it only changes with a release, which restarts the server.
  let html: string | null = null;
  app.get("/robots.txt", (c) => c.text(ROBOTS));
  app.get("/p/:id", (c, next) => {
    const p = opts.preview?.(c.req.param("id"));
    if (!p) return next();
    html ??= readFileSync(join(webDir, "index.html"), "utf8");
    const origin = (opts.publicUrl?.() || new URL(c.req.url).origin).replace(/\/+$/, "");
    c.header("cache-control", "no-cache");
    c.header("x-robots-tag", "noindex, nofollow");
    return c.html(withPreview(html, p, origin, c.req.param("id"), opts.productName ?? ""));
  });
  app.get("*", (c, next) => (notApi(c.req.path) ? files(c, next) : next()));
  app.get("*", async (c, next) => {
    if (!notApi(c.req.path)) return next();
    if (FILE_PATH.test(c.req.path)) return c.notFound();
    c.header("cache-control", "no-cache");
    return shell(c, next);
  });
  return true;
}
