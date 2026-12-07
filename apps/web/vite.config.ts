import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

// The saved query cache is dropped when the API's shape changes (a restored answer of the old
// shape would break a screen), and kept across releases that leave it alone.
const apiHash = createHash("sha256")
  .update(readFileSync(new URL("../../packages/api-client/openapi.json", import.meta.url)))
  .digest("hex")
  .slice(0, 12);

export default defineConfig({
  define: { __API_HASH__: JSON.stringify(apiHash) },
  plugins: [
    // Messages in messages/en.json compile into typed functions in src/paraglide (ignored by git).
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/paraglide",
      strategy: ["localStorage", "preferredLanguage", "baseLocale"],
      emitTsDeclarations: true,
    }),
    react(),
    tailwindcss(),
    // The service worker plugin has no place in unit tests (its virtual module is stubbed below).
    ...(process.env.VITEST
      ? []
      : [
          VitePWA({
            // "Update available, reload" instead of reloading on its own (engineering §11).
            registerType: "prompt",
            injectRegister: false,
            manifest: {
              name: "Dimfall",
              short_name: "Dimfall",
              description: "Track the films and series you watch.",
              start_url: "/",
              scope: "/",
              display: "standalone",
              background_color: "#1B1C20",
              theme_color: "#1B1C20",
              icons: [
                { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
                { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
                {
                  src: "/icon-maskable-512.png",
                  sizes: "512x512",
                  type: "image/png",
                  purpose: "maskable",
                },
                { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
                {
                  src: "/icon-maskable.svg",
                  sizes: "any",
                  type: "image/svg+xml",
                  purpose: "maskable",
                },
              ],
              // Android's share sheet: share a link or a title into the app.
              share_target: {
                action: "/share",
                method: "GET",
                params: { title: "title", text: "text", url: "url" },
              },
              shortcuts: [
                { name: "Up Next", url: "/" },
                { name: "Calendar", url: "/calendar" },
                { name: "Search", url: "/search" },
              ],
            },
            // Our own service worker (src/platform/sw.ts): the shell, posters and web push.
            strategies: "injectManifest",
            srcDir: "src/platform",
            filename: "sw.ts",
            injectManifest: { globPatterns: ["**/*.{js,css,html,svg,woff2}"] },
          }),
        ]),
  ],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: true,
        // The server checks that a write comes from its own address (CSRF). Through this dev
        // proxy the browser's origin is :5173, so present the server's own host and origin instead, so both agree.
        configure: (proxy) => {
          proxy.on("proxyReq", (req) => {
            if (req.getHeader("origin")) req.setHeader("origin", "http://localhost:8080");
          });
        },
      },
    },
  },
  build: { target: "es2023", sourcemap: false },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    // The whole suite in parallel on a busy machine: screens with several requests can take
    // longer than the defaults without anything being wrong.
    testTimeout: 15_000,
    css: false,
    alias: {
      "virtual:pwa-register/react": new URL("./test/pwa-stub.ts", import.meta.url).pathname,
    },
  },
});
