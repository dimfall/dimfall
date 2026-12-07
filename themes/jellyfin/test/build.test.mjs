// The theme's build and its rules: the hand-written CSS uses only the tokens for colour and motion,
// animates only transform and opacity, and the build turns every token into a property.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { boost, build, channels, family, MODULES, rem, tokensCss } from "../build.mjs";

const here = fileURLToPath(new URL("../", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const tokens = JSON.parse(readFileSync(join(root, "design/tokens/tokens.json"), "utf8"));
const motion = JSON.parse(readFileSync(join(root, "design/tokens/motion.json"), "utf8"));

/** Every hand-written file, with its CSS and the comments taken out. */
const sources = [
  ...MODULES.map((m) => `src/${m}.css`),
  ...readdirSync(join(here, "src/addons")).map((f) => `src/addons/${f}`),
].map((path) => ({
  path,
  css: readFileSync(join(here, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""),
}));

test("every module listed exists and every module file is listed", () => {
  const files = readdirSync(join(here, "src")).filter((f) => f.endsWith(".css"));
  assert.deepEqual(files.sort(), MODULES.map((m) => `${m}.css`).sort());
});

test("the hand-written CSS has no colour of its own: only the tokens", () => {
  for (const { path, css } of sources) {
    const literal = css.match(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|oklab|lab|lch)\(/gi);
    assert.equal(literal, null, `${path} has a colour literal: ${literal}`);
  }
});

test("durations and easings come from the motion tokens", () => {
  for (const { path, css } of sources) {
    const time = css.match(/(?<![\w-])\d*\.?\d+m?s\b/g);
    assert.equal(time, null, `${path} has a literal duration: ${time}`);
    const ease = css.match(/cubic-bezier|\b(ease|ease-in|ease-out|ease-in-out|linear)\b(?!-)/g);
    assert.equal(ease, null, `${path} has a literal easing: ${ease}`);
  }
});

test("only transform and opacity are animated", () => {
  for (const { path, css } of sources) {
    for (const [, body] of css.matchAll(/@keyframes [\w-]+\s*\{([\s\S]*?\n)\}/g)) {
      const props = [...body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
      for (const p of props) assert.ok(["opacity", "transform"].includes(p), `${path}: ${p}`);
    }
    for (const [, value] of css.matchAll(/\btransition(?:-property)?\s*:\s*([^;]+);/g)) {
      const first = value.split(",").map((part) => part.trim().split(/\s+/)[0]);
      for (const p of first) {
        assert.ok(
          [
            "opacity",
            "transform",
            "color",
            "background-color",
            "border-color",
            "outline-color",
          ].includes(p),
          `${path} transitions ${p}`,
        );
      }
    }
  }
});

test("every token becomes a custom property", () => {
  const css = tokensCss(tokens, motion);
  for (const t of tokens.color.tokens) assert.match(css, new RegExp(`--df-${t.name}: `));
  for (const t of tokens.radius.tokens)
    assert.match(css, new RegExp(`--df-${t.name}: ${t.value};`));
  for (const k of Object.keys(motion.duration))
    assert.match(css, new RegExp(`--df-duration-${k}: `));
  for (const k of Object.keys(motion.ease)) assert.match(css, new RegExp(`--df-ease-${k}: `));
  assert.match(css, /--df-accent-rgb: 233 182 92;/);
  assert.match(css, /--df-type-large-title: 750 2\.125rem\/2\.125rem var\(--df-font-display\);/);
});

test("helpers", () => {
  assert.equal(rem("17px"), "1.0625rem");
  assert.equal(channels("#1B1C20"), "27 28 32");
  assert.equal(channels("rgba(0,0,0,0.5)"), null);
  assert.equal(
    family('"A", "B Fallback", system-ui, sans-serif'),
    '"A", "B Fallback", "Noto Sans", "Noto Sans HK", "Noto Sans JP", "Noto Sans KR", "Noto Sans SC", "Noto Sans TC", system-ui, sans-serif',
  );
});

test("the build makes the theme, the minified copy, the add-ons and the fonts with their licence", async () => {
  const out = await build();
  const css = String(out.get("dimfall.css"));
  assert.match(
    css,
    /^\/\*! Dimfall theme for Jellyfin \d+\.\d+\.\d+ \| MIT License \| Not affiliated/,
  );
  // Fonts come from the theme's own folder, never from a font service.
  assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic|https?:\/\//);
  for (const [, file] of css.matchAll(/url\("([^"]+)"\)/g)) assert.ok(out.has(file), file);
  assert.ok(out.has("fonts/OFL-bricolage-grotesque.txt"));
  assert.ok(out.has("fonts/OFL-atkinson-hyperlegible-next.txt"));
  // The same fallback faces as the app.
  assert.match(css, /font-family: "Bricolage Fallback Arial";/);
  assert.ok(String(out.get("dimfall.min.css")).length < css.length);
  assert.ok(out.has("addons/up-next.css"));
  assert.ok(out.has("addons/system-fonts.css"));
  assert.ok(out.has("addons/library-names.css"));
  assert.ok(out.has("addons/amber-logo.css"));
});

test("every rule gets one class more, so it wins over Jellyfin's theme that loads after it", () => {
  const css = `/* a, b { */
.a,
.b:hover::after {
  color: red;
}
@media (x) {
  html .c:not(.d, .e) {
    color: blue;
  }
}
@keyframes k {
  from {
    opacity: 0;
  }
}
::selection {
  color: x;
}
`;
  assert.equal(
    boost(css),
    `/* a, b { */
.a:not(.df-boost),
.b:hover:not(.df-boost)::after {
  color: red;
}
@media (x) {
  html .c:not(.d, .e):not(.df-boost) {
    color: blue;
  }
}
@keyframes k {
  from {
    opacity: 0;
  }
}
::selection {
  color: x;
}
`,
  );
});

test("rules that only set the theme's own properties stay as written, so a user's :root wins", () => {
  const css = `:root {
  /* the hero */
  --df-hero: 1px;
}
html:root {
  --jf-palette-primary-main: x;
}
.a {
  --df-x: 1;
  color: red;
}
`;
  assert.equal(
    boost(css),
    `:root {
  /* the hero */
  --df-hero: 1px;
}
html:root:not(.df-boost) {
  --jf-palette-primary-main: x;
}
.a:not(.df-boost) {
  --df-x: 1;
  color: red;
}
`,
  );
});
