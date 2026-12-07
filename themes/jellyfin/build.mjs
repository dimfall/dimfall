// Builds the Dimfall theme for Jellyfin (engineering §15): design/tokens and the hand-written CSS in
// src/ become dist/dimfall.css, a minified copy, the add-ons and the self-hosted fonts.
//
//   node themes/jellyfin/build.mjs           write dist/
//   node themes/jellyfin/build.mjs --check   fail when dist/ is not what the build makes (CI)
//
// The tokens become custom properties prefixed `--df-`; the files in src/ use nothing else for
// colour, radius, type and motion (test/build.test.mjs checks it). Never edit dist/ by hand.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const here = fileURLToPath(new URL("./", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));
const dist = join(here, "dist");

/** Text as the build sees it: LF line ends, so the output is the same on every system. */
const text = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const json = (path) => JSON.parse(text(path));

/** The component files, in the order they go into dimfall.css. */
export const MODULES = [
  "jellyfin-vars",
  "base",
  "header",
  "cards",
  "home",
  "details",
  "controls",
  "dialogs",
  "login",
  "player",
  "tv",
  "plugins",
  "dashboard",
  "motion",
];

/** Jellyfin's own CJK faces, kept in the stacks so those scripts keep the font they had. */
const CJK =
  '"Noto Sans", "Noto Sans HK", "Noto Sans JP", "Noto Sans KR", "Noto Sans SC", "Noto Sans TC"';

/** px from the tokens as rem, so text follows Jellyfin's own size (and the TV layout's 125 %). */
export const rem = (px) => `${Number((Number.parseFloat(px) / 16).toFixed(4))}rem`;

/** The token families with Jellyfin's CJK faces before the system font. */
export const family = (stack) => stack.replace(/,\s*system-ui/, `, ${CJK}, system-ui`);

/** `#E9B65C` as `233 182 92`; null for anything that is not a six-digit hex colour. */
export const channels = (hex) =>
  /^#[0-9a-f]{6}$/i.test(hex)
    ? [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(" ")
    : null;

/** design/tokens as custom properties on :root. */
export function tokensCss(tokens, motion) {
  const lines = [];
  const add = (name, value) => lines.push(`  --df-${name}: ${value};`);
  for (const t of tokens.color.tokens) add(t.name, t.value.dark);
  // Solid colours also as channels (`233 182 92`), the form Jellyfin's MUI palette needs.
  for (const t of tokens.color.tokens) {
    const rgb = channels(t.value.dark);
    if (rgb) add(`${t.name}-rgb`, rgb);
  }
  for (const [k, v] of Object.entries(tokens.type.families)) add(`font-${k}`, family(v));
  // The display face runs condensed (wdth 82), as in the app's type utilities.
  add("display-stretch", "82%");
  for (const g of tokens.type.groups) {
    for (const s of g.styles) {
      add(
        `type-${s.name}`,
        `${s.fontWeight} ${rem(s.fontSize)}/${rem(s.lineHeight)} var(--df-font-${g.family})`,
      );
      if (s.letterSpacing) add(`tracking-${s.name}`, s.letterSpacing);
    }
  }
  for (const r of tokens.radius.tokens) add(r.name, r.value);
  for (const s of tokens.shadow.tokens) add(s.name, s.value);
  for (const s of tokens.spacing.tokens) add(s.name, rem(s.value));
  for (const s of tokens.size.tokens) add(s.name, s.value);
  for (const [k, v] of Object.entries(motion.duration)) add(`duration-${k}`, v);
  for (const [k, v] of Object.entries(motion.ease)) add(`ease-${k}`, v);
  return `:root {\n  color-scheme: dark;\n${lines.join("\n")}\n}`;
}

/**
 * One class more on every selector. Jellyfin loads its own theme stylesheet after the custom CSS,
 * so a rule with the same selector as Jellyfin's would lose; with `:not(.df-boost)` (which every
 * element matches) the theme's rule wins without !important, and the order of the theme's own
 * rules among themselves stays as written. Keyframes and font faces are left alone; selectors that
 * start with a pseudo-element (::selection) apply everywhere and need no boost. Rules that only set
 * the theme's own custom properties are left alone too: Jellyfin never sets them, and so a
 * `:root { --df-… }` after the import still overrides them.
 */
export const BOOST = ":not(.df-boost)";

/** Splits at commas outside parentheses. */
const splitTop = (s) => {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim());
};

/** A selector with the boost on its subject, before any pseudo-element. */
export function boostSelector(sel) {
  if (sel.startsWith("::")) return sel;
  const pseudo = sel.search(/::/);
  return pseudo < 0 ? `${sel}${BOOST}` : `${sel.slice(0, pseudo)}${BOOST}${sel.slice(pseudo)}`;
}

/** The boost applied to every style rule of a stylesheet (see BOOST). */
export function boost(css) {
  let out = "";
  let buf = "";
  const stack = [];
  for (let i = 0; i < css.length; ) {
    if (css.startsWith("/*", i)) {
      const end = css.indexOf("*/", i + 2) + 2;
      buf += css.slice(i, end);
      i = end;
      continue;
    }
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      const end = css.indexOf(ch, i + 1) + 1;
      buf += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "{") {
      // What came before the selector (whitespace, comments) stays as it is.
      const lastComment = buf.lastIndexOf("*/");
      const cut = lastComment < 0 ? 0 : lastComment + 2;
      const lead = buf.slice(0, cut) + (buf.slice(cut).match(/^\s*/)?.[0] ?? "");
      const prelude = buf.slice(lead.length).trim();
      const raw = stack.some((t) => t === "keyframes" || t === "fontface");
      // A style rule that only sets the theme's own properties (nothing nested in it).
      const close = css.indexOf("}", i);
      const nested = css.indexOf("{", i + 1);
      const onlyProps =
        (nested < 0 || nested > close) &&
        css
          .slice(i + 1, close)
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .split(";")
          .map((d) => d.trim())
          .filter(Boolean)
          .every((d) => d.startsWith("--df-"));
      let type = "rule";
      if (prelude.startsWith("@keyframes")) type = "keyframes";
      else if (prelude.startsWith("@font-face")) type = "fontface";
      else if (prelude.startsWith("@")) type = "at";
      const head =
        type === "rule" && !raw && !onlyProps
          ? splitTop(prelude)
              .map(boostSelector)
              .join(`,\n${lead.slice(lead.lastIndexOf("\n") + 1)}`)
          : prelude;
      out += `${lead}${head} {`;
      buf = "";
      stack.push(type);
      i++;
      continue;
    }
    if (ch === "}") {
      out += `${buf}}`;
      buf = "";
      stack.pop();
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  return out + buf;
}

/** The metric-matched fallback faces, taken from the app so the two never drift apart. */
export function fallbackFaces(appCss) {
  const faces = appCss.match(/@font-face\s*\{[^}]*Fallback[^}]*\}/g) ?? [];
  if (faces.length < 4)
    throw new Error("app.css no longer has the fallback faces this build copies");
  return faces.join("\n");
}

/** The web fonts this theme serves itself: which files, and their @font-face rules. */
function webFonts() {
  const require = createRequire(join(here, "package.json"));
  const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));
  const bricolage = pkgDir("@fontsource-variable/bricolage-grotesque");
  const atkinson = pkgDir("@fontsource/atkinson-hyperlegible-next");
  const files = new Map();
  const faces = [];
  const face = (lines) => faces.push(`@font-face {\n  ${lines.join("\n  ")}\n}`);
  for (const subset of ["latin-ext", "latin"]) {
    const name = `bricolage-grotesque-${subset}-wdth-normal.woff2`;
    files.set(`fonts/${name}`, readFileSync(join(bricolage, "files", name)));
    face([
      'font-family: "Bricolage Grotesque";',
      "font-style: normal;",
      "font-display: swap;",
      "font-weight: 200 800;",
      "font-stretch: 75% 100%;",
      `src: url("fonts/${name}") format("woff2-variations"), url("fonts/${name}") format("woff2");`,
      `unicode-range: ${json(join(bricolage, "unicode.json"))[subset]};`,
    ]);
    for (const weight of [400, 600, 700]) {
      const file = `atkinson-hyperlegible-next-${subset}-${weight}-normal.woff2`;
      files.set(`fonts/${file}`, readFileSync(join(atkinson, "files", file)));
      face([
        'font-family: "Atkinson Hyperlegible Next";',
        "font-style: normal;",
        "font-display: swap;",
        `font-weight: ${weight};`,
        `src: url("fonts/${file}") format("woff2");`,
        `unicode-range: ${json(join(atkinson, "unicode.json"))[subset]};`,
      ]);
    }
  }
  // The SIL Open Font License travels with the fonts.
  files.set("fonts/OFL-bricolage-grotesque.txt", text(join(bricolage, "LICENSE")));
  files.set("fonts/OFL-atkinson-hyperlegible-next.txt", text(join(atkinson, "LICENSE")));
  return { files, faces: faces.join("\n") };
}

/** Everything the build makes, as path in dist/ → contents. */
export async function build() {
  const pkg = json(join(here, "package.json"));
  const tokens = json(join(root, "design/tokens/tokens.json"));
  const motion = json(join(root, "design/tokens/motion.json"));
  const fonts = webFonts();
  const banner = [
    `/*! Dimfall theme for Jellyfin ${pkg.version} | MIT License | Not affiliated with or endorsed by Jellyfin.`,
    "    Fonts: Bricolage Grotesque and Atkinson Hyperlegible Next, SIL Open Font License 1.1 (fonts/).",
    "    Generated from the Dimfall design tokens; edit themes/jellyfin/src, never this file. */",
  ].join("\n");
  const section = (title, body) => `/* ${title} */\n${body.trim()}\n`;
  const parts = [
    banner,
    section("Fonts, served with the theme (no third party sees who loads them)", fonts.faces),
    section(
      "Fallback faces shaped like the web fonts, so text keeps its size while they load",
      fallbackFaces(text(join(root, "apps/web/src/styles/app.css"))),
    ),
    section("Design tokens (design/tokens)", tokensCss(tokens, motion)),
    ...MODULES.map((m) => section(`${m}.css`, boost(text(join(here, "src", `${m}.css`))))),
  ];
  const css = parts.join("\n");
  const out = new Map(fonts.files);
  out.set("dimfall.css", css);
  out.set("dimfall.min.css", (await transform(css, { loader: "css", minify: true })).code);
  const addons = join(here, "src/addons");
  for (const f of readdirSync(addons)
    .filter((f) => f.endsWith(".css"))
    .sort()) {
    out.set(`addons/${f}`, `${banner}\n${text(join(addons, f)).trim()}\n`);
  }
  return out;
}

/** Every file under a folder, as paths relative to it with forward slashes. */
function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll("\\", "/"));
}

const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

async function main() {
  const out = await build();
  if (process.argv.includes("--check")) {
    const problems = [];
    for (const [path, body] of out) {
      const file = join(dist, path);
      if (!existsSync(file)) problems.push(`missing: dist/${path}`);
      else if (!same(readFileSync(file), body)) problems.push(`stale: dist/${path}`);
    }
    for (const path of listFiles(dist)) {
      if (!out.has(path)) problems.push(`not made by the build: dist/${path}`);
    }
    if (problems.length) {
      console.error(`The built theme is out of date; run \`pnpm theme:build\` and commit dist/.`);
      for (const p of problems) console.error(`  ${p}`);
      process.exit(1);
    }
    console.log(`Theme up to date (${out.size} files).`);
    return;
  }
  rmSync(dist, { recursive: true, force: true });
  for (const [path, body] of out) {
    mkdirSync(dirname(join(dist, path)), { recursive: true });
    writeFileSync(join(dist, path), body);
  }
  console.log(`Built ${out.size} files into ${relative(root, dist)}.`);
}

if (import.meta.main) await main();
