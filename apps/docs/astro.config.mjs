// The user documentation site (engineering §12): static, built with Astro Starlight. No analytics,
// no external fonts or scripts: the fonts are self-hosted, search (Pagefind) runs in the browser.
//
// The pages write their links from the root (`/install/docker/`), checked at build time by
// starlight-links-validator. DOCS_SITE is the published address, for the sitemap and canonical
// links. DOCS_BASE is the path the site lives under: "/" at the root of its own host, "/<repo>" on
// GitHub Pages without a domain (engineering §12); base-links.mjs puts it in front of those links.
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import starlight from "@astrojs/starlight";
import { defineConfig, passthroughImageService } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import starlightOpenAPI, { openAPISidebarGroups } from "starlight-openapi";

const repo = "https://github.com/dimfall/dimfall";
const base = process.env.DOCS_BASE || "/";
const brand = (file) => fileURLToPath(new URL(`../../design/brand/${file}`, import.meta.url));

// The favicon comes from the brand folder, so it never drifts from the app's (not committed here).
mkdirSync(new URL("./public/", import.meta.url), { recursive: true });
copyFileSync(brand("dimfall-favicon.svg"), new URL("./public/favicon.svg", import.meta.url));

export default defineConfig({
  site: process.env.DOCS_SITE || "https://docs.example.com",
  base,
  trailingSlash: "always",
  // No image processing: the SVGs and the screenshots (PNGs at the size the pages need, made by
  // scripts/screenshots.mjs) are served as they are, so no native image library is needed.
  image: { service: passthroughImageService() },
  integrations: [
    starlight({
      title: "Dimfall",
      description: "Install, run and use Dimfall, the film and series tracker you run yourself.",
      logo: {
        light: brand("dimfall-mark-light.svg"),
        dark: brand("dimfall-mark.svg"),
        alt: "Dimfall",
      },
      favicon: "/favicon.svg",
      // Google Search Console's and Bing Webmaster Tools' proof that the project owns this site
      // (sitemap and indexing).
      head: [
        {
          tag: "meta",
          attrs: {
            name: "google-site-verification",
            content: "f_1G0cj90EHs9cwj-TyR4-cGu947ILcpuxzCtOcUYY4",
          },
        },
        {
          tag: "meta",
          attrs: { name: "msvalidate.01", content: "1FE77485AAF4E635F966462F0F1D7132" },
        },
      ],
      social: [{ icon: "github", label: "Source code on GitHub", href: repo }],
      editLink: { baseUrl: `${repo}/edit/main/apps/docs/` },
      lastUpdated: false,
      customCss: [
        "@fontsource-variable/bricolage-grotesque/wdth.css",
        "@fontsource/atkinson-hyperlegible-next/latin-400.css",
        "@fontsource/atkinson-hyperlegible-next/latin-600.css",
        "@fontsource/atkinson-hyperlegible-next/latin-700.css",
        "./src/styles/theme.css",
      ],
      plugins: [
        starlightOpenAPI([
          {
            base: "reference/api",
            schema: "../../packages/api-client/openapi.json",
            sidebar: { label: "API operations", operations: { badges: true } },
          },
        ]),
        // Links are checked in the build at the root (CI's docs:build). Under a base path the
        // validator wants the base in every link, which the pages leave to docs-base-links.mjs.
        ...(base === "/"
          ? [
              starlightLinksValidator({
                errorOnLocalLinks: false,
                // The API pages are made by starlight-openapi from the spec, outside the content
                // the validator reads; they exist whenever the build succeeds.
                exclude: ["/reference/api/", "/reference/api/**"],
              }),
            ]
          : []),
      ],
      sidebar: [
        "about",
        { label: "Install", items: [{ autogenerate: { directory: "install" } }] },
        {
          label: "Reverse proxy and HTTPS",
          items: [{ autogenerate: { directory: "reverse-proxy" } }],
        },
        { label: "First steps", items: [{ autogenerate: { directory: "first-steps" } }] },
        { label: "Using Dimfall", items: [{ autogenerate: { directory: "using" } }] },
        { label: "Integrations", items: [{ autogenerate: { directory: "integrations" } }] },
        { label: "Importing your history", items: [{ autogenerate: { directory: "importing" } }] },
        { label: "Backup, restore and moving", items: [{ autogenerate: { directory: "backup" } }] },
        {
          label: "Reference",
          items: [
            "reference/configuration",
            "reference/command-line",
            "reference/using-the-api",
            ...openAPISidebarGroups,
          ],
        },
        "privacy-and-security",
        { label: "Help", items: ["help/faq", "help/troubleshooting"] },
      ],
    }),
  ],
});
