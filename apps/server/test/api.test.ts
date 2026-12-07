import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, gunzipSync } from "node:zlib";
import { problemSchema, SUPPORT_LINK } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { expect, test } from "vitest";
import { API_VERSION, createApp } from "../src/api/app.ts";
import { ApiError } from "../src/api/errors.ts";
import { loadConfig } from "../src/config.ts";
import { start } from "../src/main.ts";
import { tempDir } from "./helpers.ts";

async function setup(extend?: Parameters<typeof createApp>[0]["extend"]) {
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off" });
  const core = await start(config, { log: () => {} });
  return { ...createApp({ config, dbs: core.dbs, authService: core.authService, extend }), core };
}

test("instance endpoint", async () => {
  const { app, core } = await setup();
  const res = await app.request("/api/v1/instance");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    name: "Dimfall",
    version: API_VERSION,
    mode: "selfhosted",
    supportUrl: SUPPORT_LINK,
    publicComments: false,
    passkeys: false,
    signInProviders: [],
  });
  await core.stop();
});

test("the support link comes from SUPPORT_URL, defaults to the project page, and only https or off is taken", async () => {
  const config = loadConfig({
    DATA_DIR: tempDir(),
    WORKER: "off",
    SUPPORT_URL: "https://buymeacoffee.com/example",
  });
  const core = await start(config, { log: () => {} });
  const { app } = createApp({ config, dbs: core.dbs, authService: core.authService });
  expect((await (await app.request("/api/v1/instance")).json()).supportUrl).toBe(
    "https://buymeacoffee.com/example",
  );
  await core.stop();
  expect(() =>
    loadConfig({ DATA_DIR: tempDir(), SUPPORT_URL: "http://insecure.example" }),
  ).toThrow();
  expect(loadConfig({ DATA_DIR: tempDir() }).SUPPORT_URL).toBe(SUPPORT_LINK);
  expect(loadConfig({ DATA_DIR: tempDir(), SUPPORT_URL: "off" }).SUPPORT_URL).toBeUndefined();
  expect(loadConfig({ DATA_DIR: tempDir(), SUPPORT_URL: "" }).SUPPORT_URL).toBe(SUPPORT_LINK);
});

test("health checks live outside /api/v1", async () => {
  const { app, core } = await setup();
  expect((await app.request("/api/health")).status).toBe(200);
  expect(await (await app.request("/api/health/ready")).json()).toEqual({ status: "ok" });
  await core.stop();
  expect((await app.request("/api/health/ready")).status).toBe(503);
});

test("unknown routes are problem details", async () => {
  const { app, core } = await setup();
  const res = await app.request("/api/v1/nope");
  expect(res.status).toBe(404);
  expect(res.headers.get("content-type")).toBe("application/problem+json");
  expect(problemSchema.parse(await res.json())).toMatchObject({ status: 404, code: "not_found" });
  await core.stop();
});

test("validation errors list the fields; ApiError and crashes map to problems", async () => {
  const echo = createRoute({
    method: "get",
    path: "/echo",
    request: { query: z.object({ n: z.coerce.number().int().min(1) }) },
    responses: {
      200: {
        description: "ok",
        content: { "application/json": { schema: z.object({ n: z.number() }) } },
      },
    },
  });
  const { app, core } = await setup((v1) => {
    v1.openapi(echo, (c) => c.json({ n: c.req.valid("query").n }, 200));
    v1.get("/teapot", () => {
      throw new ApiError(429, "rate_limited", "Slow down", "Try later", { "retry-after": "30" });
    });
    v1.get("/boom", () => {
      throw new Error("secret=hunter2");
    });
  });

  const bad = await app.request("/api/v1/echo?n=0");
  expect(bad.status).toBe(422);
  const body = problemSchema.parse(await bad.json());
  expect(body.code).toBe("validation_failed");
  expect(body.errors?.[0]?.path).toBe("n");

  const limited = await app.request("/api/v1/teapot");
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBe("30");

  const boom = await app.request("/api/v1/boom");
  expect(boom.status).toBe(500);
  expect(JSON.stringify(await boom.json())).not.toContain("hunter2");
  await core.stop();
});

test("the OpenAPI document describes the routes", async () => {
  const { app, core } = await setup();
  const spec = await (await app.request("/api/v1/openapi.json")).json();
  expect(spec.openapi).toBe("3.1.0");
  expect(Object.keys(spec.paths)).toContain("/instance");
  await core.stop();
});

test("the built web app is served, with the shell as fallback and JSON for unknown API paths", async () => {
  const web = tempDir();
  mkdirSync(join(web, "assets"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>shell</title>");
  writeFileSync(join(web, "assets", "app-abc123.js"), "console.log(1)");
  writeFileSync(join(web, "favicon.svg"), "<svg/>");
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off" });
  const core = await start(config, { log: () => {} });
  const { app } = createApp({ config, dbs: core.dbs, authService: core.authService, webDir: web });

  const shell = await app.request("/setup");
  expect(await shell.text()).toContain("shell");
  expect(shell.headers.get("cache-control")).toBe("no-cache");
  const asset = await app.request("/assets/app-abc123.js");
  expect(asset.headers.get("cache-control")).toContain("immutable");
  expect((await app.request("/favicon.svg")).status).toBe(200);
  expect((await app.request("/api/v1/nope")).headers.get("content-type")).toBe(
    "application/problem+json",
  );
  expect((await app.request("/api/v1/instance")).status).toBe(200);
  // A missing file is a 404, not the app shell; a client route still gets the shell.
  const missing = await app.request("/missing-logo.png");
  expect(missing.status).toBe(404);
  expect(missing.headers.get("cache-control")).toBeNull();
  expect((await app.request("/title/tv:1")).status).toBe(200);
  // Search engines stay out, except the public links (which say noindex themselves).
  const robots = await app.request("/robots.txt");
  expect(robots.headers.get("content-type")).toContain("text/plain");
  expect(await robots.text()).toBe("User-agent: *\nAllow: /p/\nDisallow: /\n");
  await core.stop();
});

test("the app goes out compressed: the build's brotli copy, and large answers gzipped", async () => {
  const web = tempDir();
  mkdirSync(join(web, "assets"));
  const script = `console.log(${JSON.stringify("x".repeat(4000))});`;
  writeFileSync(join(web, "index.html"), "<!doctype html><title>shell</title>");
  writeFileSync(join(web, "assets", "app-abc123.js"), script);
  writeFileSync(join(web, "assets", "app-abc123.js.br"), brotliCompressSync(script));
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off" });
  const core = await start(config, { log: () => {} });
  const { app } = createApp({ config, dbs: core.dbs, authService: core.authService, webDir: web });

  const br = await app.request("/assets/app-abc123.js", {
    headers: { "accept-encoding": "gzip, deflate, br" },
  });
  expect(br.headers.get("content-encoding")).toBe("br");
  expect(br.headers.get("vary")).toContain("Accept-Encoding");
  expect(br.headers.get("cache-control")).toContain("immutable");
  expect(brotliDecompressSync(Buffer.from(await br.arrayBuffer())).toString()).toBe(script);
  // A browser that takes no brotli gets the file as it is.
  const plain = await app.request("/assets/app-abc123.js");
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(await plain.text()).toBe(script);
  // An answer the build did not compress (the OpenAPI document, large JSON) is gzipped.
  const spec = await app.request("/api/v1/openapi.json", {
    headers: { "accept-encoding": "gzip" },
  });
  expect(spec.headers.get("content-encoding")).toBe("gzip");
  expect(JSON.parse(gunzipSync(Buffer.from(await spec.arrayBuffer())).toString()).openapi).toBe(
    "3.1.0",
  );
  await core.stop();
});

test("a public link's page carries its own title and Open Graph tags; other pages do not", async () => {
  const web = tempDir();
  writeFileSync(
    join(web, "index.html"),
    "<!doctype html><html><head><title>Dimfall</title></head><body></body></html>",
  );
  const config = loadConfig({ DATA_DIR: tempDir(), WORKER: "off" });
  const core = await start(config, { log: () => {} });
  const links = {
    ...core.links,
    preview: (id: string) =>
      id === "abc"
        ? { title: 'Sam on "Dune" <2021>', description: "Big & loud.", image: "/dune.jpg" }
        : null,
  };
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    links,
    webDir: web,
  });

  const res = await app.request("http://example.test/p/abc");
  const html = await res.text();
  expect(res.headers.get("cache-control")).toBe("no-cache");
  // Escaped, so a name or a title cannot break out of the attribute.
  expect(html).toContain("<title>Sam on &#34;Dune&#34; &#60;2021&#62; · ");
  expect(html).toContain('<meta property="og:description" content="Big &#38; loud." />');
  expect(html).toContain(
    '<meta property="og:image" content="http://example.test/api/images/w780/dune.jpg?link=abc" />',
  );
  expect(html).toContain('<meta property="og:url" content="http://example.test/p/abc" />');
  // Crawled for the preview, but kept out of search results.
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  // A link that does not work, and any other page, get the plain shell.
  expect(await (await app.request("/p/gone")).text()).not.toContain("og:title");
  expect(await (await app.request("/library")).text()).not.toContain("og:title");
  await core.stop();
});
