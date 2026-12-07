// Generated artwork for the theme's test library (engineering §15): posters, backdrops, title logos,
// episode stills and portraits, drawn as SVG and photographed by a headless browser. Every image is
// made here from shapes, gradients and the theme's own fonts, so the screenshots never show a real
// poster or a real face.
//
// A scene is a sky in three colours, a sun or moon with its glow, a landscape (sea, ridges, a city,
// a forest, dunes, a planet, an aurora or a radio mast) and a film grain; a seed makes each image
// its own. Logos are the title set in Bricolage Grotesque on a transparent background.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("../", import.meta.url));

/** A small seeded random generator (mulberry32), so the same library comes out every time. */
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** `#rrggbb` mixed with another by t (0 = a, 1 = b). */
export function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x
    .map((v, i) => Math.round(v + (y[i] - v) * t))
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Whether a colour is dark (for text set in it). */
const dark = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
};

/** A ridge line across the width: midpoint displacement, smoothed. */
function ridge(rnd, w, base, rough, steps = 7) {
  let pts = [
    [0, base + (rnd() - 0.5) * rough],
    [w, base + (rnd() - 0.5) * rough],
  ];
  let amp = rough;
  for (let s = 0; s < steps; s++) {
    const next = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      next.push(pts[i], [(x1 + x2) / 2, (y1 + y2) / 2 + (rnd() - 0.5) * amp]);
    }
    next.push(pts.at(-1));
    pts = next;
    amp *= 0.52;
  }
  return pts;
}

const fillBelow = (pts, w, h) =>
  `M0 ${h} ${pts.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")} L${w} ${h} Z`;

/**
 * One scene as SVG. `look` is the title's palette and landscape; `seed` varies the details, `time`
 * (0 to 1) moves the sun along its arc, for episode stills.
 */
export function scene(w, h, look, seed = 1, { time = 0.5, grain = true } = {}) {
  const rnd = random(seed * 9973 + look.seed);
  const { sky, glow, land, kind } = look;
  const horizon = h * (look.horizon ?? 0.64);
  const sunX = w * (0.18 + 0.64 * time + (rnd() - 0.5) * 0.08);
  const sunY = horizon - h * (0.08 + 0.22 * Math.sin(Math.PI * Math.min(1, Math.max(0, time))));
  const sunR = Math.min(w, h) * (look.sun ?? 0.075);
  const s = Math.min(w, h);
  const id = `s${seed}`;
  const layers = [];

  // The sky, its glow around the sun, and stars where the sky is dark.
  layers.push(`<rect width="${w}" height="${h}" fill="url(#${id}sky)"/>`);
  layers.push(
    `<ellipse cx="${sunX}" cy="${sunY}" rx="${s * 0.95}" ry="${s * 0.6}" fill="url(#${id}glow)"/>`,
  );
  if (look.stars) {
    for (let i = 0; i < 140; i++) {
      const y = rnd() * horizon * 0.8;
      layers.push(
        `<circle cx="${(rnd() * w).toFixed(1)}" cy="${y.toFixed(1)}" r="${(rnd() * s * 0.0022 + 0.4).toFixed(2)}" fill="#fff" opacity="${(0.25 + rnd() * 0.6 * (1 - y / horizon)).toFixed(2)}"/>`,
      );
    }
  }
  if (kind === "aurora") {
    for (let i = 0; i < 3; i++) {
      const y0 = h * (0.18 + i * 0.08);
      const d = `M${-w * 0.1} ${y0 + h * 0.1} C ${w * 0.25} ${y0 - h * 0.12}, ${w * 0.55} ${y0 + h * 0.16}, ${w * 1.1} ${y0 - h * 0.04}`;
      layers.push(
        `<path d="${d}" stroke="${i === 1 ? look.accent : glow}" stroke-width="${s * (0.09 - i * 0.02)}" fill="none" opacity="${0.42 - i * 0.1}" filter="url(#${id}blur)"/>`,
      );
    }
  }
  if (kind === "planet") {
    const px = w * (0.62 + (rnd() - 0.5) * 0.2);
    const py = h * 0.36;
    const pr = s * 0.32;
    layers.push(
      `<circle cx="${px}" cy="${py}" r="${pr}" fill="url(#${id}planet)"/>`,
      `<ellipse cx="${px}" cy="${py}" rx="${pr * 1.75}" ry="${pr * 0.32}" fill="none" stroke="${glow}" stroke-width="${s * 0.012}" opacity="0.55" transform="rotate(-14 ${px} ${py})"/>`,
    );
  } else {
    // Sun or moon: a disc with a soft halo.
    layers.push(
      `<circle cx="${sunX}" cy="${sunY}" r="${sunR * 2.4}" fill="${glow}" opacity="0.18" filter="url(#${id}blur)"/>`,
      `<circle cx="${sunX}" cy="${sunY}" r="${sunR}" fill="${look.disc ?? mix(glow, "#ffffff", 0.55)}"/>`,
    );
  }

  // The land, far to near, each layer darker and less hazy.
  const far = mix(sky[2], land, 0.35);
  if (kind === "sea" || kind === "lighthouse" || kind === "ferry") {
    layers.push(
      `<rect y="${horizon}" width="${w}" height="${h - horizon}" fill="url(#${id}sea)"/>`,
    );
    layers.push(
      `<ellipse cx="${sunX}" cy="${horizon + (h - horizon) * 0.42}" rx="${sunR * 1.1}" ry="${(h - horizon) * 0.46}" fill="${glow}" opacity="0.45" filter="url(#${id}blur)"/>`,
    );
    for (let i = 0; i < 26; i++) {
      const y = horizon + (h - horizon) * rnd() ** 1.6;
      const len = w * (0.02 + rnd() * 0.08);
      const x = sunX + (rnd() - 0.5) * w * 0.32;
      layers.push(
        `<rect x="${(x - len / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${len.toFixed(1)}" height="${Math.max(1, s * 0.003).toFixed(1)}" fill="${mix(glow, "#ffffff", 0.4)}" opacity="${(0.15 + rnd() * 0.35).toFixed(2)}"/>`,
      );
    }
    const isle = ridge(rnd, w, horizon - s * 0.02, s * 0.05, 6).map(([x, y]) => [
      x,
      Math.min(horizon, y + (Math.abs(x - w * 0.8) > w * 0.25 ? s * 0.06 : 0)),
    ]);
    layers.push(`<path d="${fillBelow(isle, w, horizon + 1)}" fill="${far}"/>`);
    if (kind === "lighthouse") {
      const lx = w * 0.78;
      const top = horizon - s * 0.2;
      layers.push(
        `<path d="M${lx} ${top + s * 0.01} L${lx - w * 0.9} ${top - s * 0.1} L${lx - w * 0.9} ${top + s * 0.08} Z" fill="url(#${id}beam)" opacity="0.5"/>`,
        `<path d="M${lx - s * 0.018} ${horizon} L${lx - s * 0.011} ${top} L${lx + s * 0.011} ${top} L${lx + s * 0.018} ${horizon} Z" fill="${mix(land, "#000000", 0.2)}"/>`,
        `<circle cx="${lx}" cy="${top}" r="${s * 0.012}" fill="${mix(glow, "#ffffff", 0.7)}"/>`,
        `<path d="M${lx - s * 0.12} ${horizon + 2} Q ${lx} ${horizon - s * 0.06} ${lx + s * 0.14} ${horizon + 2} Z" fill="${land}"/>`,
      );
    }
    if (kind === "ferry") {
      const fx = w * 0.3;
      const fy = horizon + (h - horizon) * 0.18;
      layers.push(
        `<path d="M${fx - s * 0.16} ${fy} L${fx + s * 0.16} ${fy} L${fx + s * 0.13} ${fy + s * 0.035} L${fx - s * 0.13} ${fy + s * 0.035} Z" fill="${land}"/>`,
        `<rect x="${fx - s * 0.08}" y="${fy - s * 0.04}" width="${s * 0.14}" height="${s * 0.04}" fill="${land}"/>`,
      );
      for (let i = 0; i < 7; i++) {
        layers.push(
          `<rect x="${fx - s * 0.07 + i * s * 0.018}" y="${fy - s * 0.028}" width="${s * 0.008}" height="${s * 0.01}" fill="${mix(glow, "#ffffff", 0.6)}"/>`,
        );
      }
    }
  } else if (kind === "city") {
    layers.push(
      `<path d="${fillBelow(ridge(rnd, w, horizon, s * 0.04, 5), w, h)}" fill="${far}"/>`,
    );
    let x = -s * 0.02;
    while (x < w) {
      const bw = s * (0.05 + rnd() * 0.08);
      const bh = s * (0.08 + rnd() ** 2 * 0.42);
      const y = horizon + s * 0.06 - bh;
      layers.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(h - y).toFixed(1)}" fill="${land}"/>`,
      );
      for (let wy = y + s * 0.02; wy < horizon; wy += s * 0.022) {
        for (let wx = x + s * 0.012; wx < x + bw - s * 0.012; wx += s * 0.016) {
          if (rnd() < 0.32) {
            layers.push(
              `<rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="${(s * 0.007).toFixed(1)}" height="${(s * 0.009).toFixed(1)}" fill="${rnd() < 0.7 ? glow : look.accent}" opacity="${(0.5 + rnd() * 0.5).toFixed(2)}"/>`,
            );
          }
        }
      }
      x += bw + s * 0.004;
    }
    layers.push(
      `<rect y="${horizon + s * 0.06}" width="${w}" height="${h}" fill="${mix(land, "#000000", 0.25)}"/>`,
    );
  } else if (kind === "forest") {
    for (let layer = 0; layer < 3; layer++) {
      const col = mix(far, land, layer / 2);
      const base = horizon + layer * s * 0.08;
      const trees = [];
      for (let x = -s * 0.05; x < w + s * 0.05; x += s * (0.025 + rnd() * 0.03)) {
        const th = s * (0.12 + rnd() * 0.16) * (1 + layer * 0.35);
        const tw = th * 0.32;
        trees.push(`M${x - tw / 2} ${base} L${x} ${base - th} L${x + tw / 2} ${base} Z`);
      }
      layers.push(
        `<path d="${trees.join(" ")}" fill="${col}"/>`,
        `<rect y="${base - 1}" width="${w}" height="${h}" fill="${col}"/>`,
      );
    }
  } else if (kind === "dunes") {
    for (let layer = 0; layer < 4; layer++) {
      const base = horizon + layer * s * 0.07;
      const pts = [];
      const phase = rnd() * Math.PI * 2;
      for (let x = 0; x <= w; x += w / 60) {
        pts.push([x, base + Math.sin(x / (w * (0.18 + layer * 0.05)) + phase) * s * 0.035]);
      }
      layers.push(`<path d="${fillBelow(pts, w, h)}" fill="${mix(far, land, layer / 3)}"/>`);
    }
  } else if (kind === "mast") {
    layers.push(`<path d="${fillBelow(ridge(rnd, w, horizon, s * 0.08), w, h)}" fill="${far}"/>`);
    const mx = w * 0.66;
    const top = h * 0.16;
    const lines = [];
    for (let y = top; y < horizon; y += s * 0.03) {
      const half = s * 0.004 + ((y - top) / (horizon - top)) * s * 0.05;
      lines.push(
        `M${mx - half} ${y} L${mx + half} ${y + s * 0.03}`,
        `M${mx + half} ${y} L${mx - half} ${y + s * 0.03}`,
      );
    }
    layers.push(
      `<path d="M${mx} ${top} L${mx - s * 0.054} ${horizon} M${mx} ${top} L${mx + s * 0.054} ${horizon} ${lines.join(" ")}" stroke="${land}" stroke-width="${s * 0.004}" fill="none"/>`,
      `<circle cx="${mx}" cy="${top}" r="${s * 0.01}" fill="${look.accent}"/>`,
      `<circle cx="${mx}" cy="${top}" r="${s * 0.05}" fill="${look.accent}" opacity="0.35" filter="url(#${id}blur)"/>`,
    );
    for (let i = 0; i < 3; i++) {
      layers.push(
        `<rect y="${horizon - s * (0.12 - i * 0.05)}" width="${w}" height="${s * 0.05}" fill="${mix(sky[2], "#ffffff", 0.15)}" opacity="0.16" filter="url(#${id}blur)"/>`,
      );
    }
  } else {
    // Ridges: mountains, and the default for planets and auroras.
    for (let layer = 0; layer < 3; layer++) {
      const base = horizon - s * (0.12 - layer * 0.07);
      const pts = ridge(rnd, w, base, s * (0.34 - layer * 0.08));
      layers.push(`<path d="${fillBelow(pts, w, h)}" fill="${mix(far, land, layer / 2)}"/>`);
    }
  }

  const defs = `<defs>
    <linearGradient id="${id}sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${sky[0]}"/><stop offset="0.55" stop-color="${sky[1]}"/><stop offset="${look.horizon ?? 0.64}" stop-color="${sky[2]}"/><stop offset="1" stop-color="${sky[2]}"/>
    </linearGradient>
    <radialGradient id="${id}glow"><stop offset="0" stop-color="${glow}" stop-opacity="0.55"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(sky[2], land, 0.45)}"/><stop offset="1" stop-color="${mix(land, "#000000", 0.35)}"/></linearGradient>
    <linearGradient id="${id}beam" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="${mix(glow, "#ffffff", 0.6)}" stop-opacity="0.9"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></linearGradient>
    <radialGradient id="${id}planet" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="${mix(glow, "#ffffff", 0.35)}"/><stop offset="0.6" stop-color="${mix(sky[1], land, 0.3)}"/><stop offset="1" stop-color="${land}"/></radialGradient>
    <radialGradient id="${id}vignette" cx="0.5" cy="0.45" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.5"/></radialGradient>
    <filter id="${id}blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${s * 0.03}"/></filter>
    <filter id="${id}grain"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seed}" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.09 0"/></filter>
  </defs>`;
  const finish = [`<rect width="${w}" height="${h}" fill="url(#${id}vignette)"/>`];
  if (grain) finish.push(`<rect width="${w}" height="${h}" filter="url(#${id}grain)"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defs}${layers.join("")}${finish.join("")}</svg>`;
}

/** The ways a title is set, as a logo and on its poster. */
const SETTINGS = [
  { case: "upper", wdth: 75, wght: 800, track: "-0.01em", size: 1 },
  { case: "upper", wdth: 100, wght: 300, track: "0.32em", size: 0.62 },
  { case: "none", wdth: 82, wght: 750, track: "-0.02em", size: 1.05 },
  { case: "upper", wdth: 90, wght: 600, track: "0.12em", size: 0.78 },
  { case: "none", wdth: 100, wght: 200, track: "0.02em", size: 1 },
];

/** A title set in type: one or two lines, with "The" made small when it leads. */
function titleType(title, setting, colour, px) {
  const [first, ...rest] = title.split(" ");
  const small = first.toLowerCase() === "the" && rest.length > 0;
  const body = small ? rest.join(" ") : title;
  const words = body.split(" ");
  const lines =
    body.length > 13 && words.length > 1
      ? [
          words.slice(0, Math.ceil(words.length / 2)).join(" "),
          words.slice(Math.ceil(words.length / 2)).join(" "),
        ]
      : [body];
  const style = `font-family:'Bricolage Grotesque';font-variation-settings:'wdth' ${setting.wdth},'wght' ${setting.wght};letter-spacing:${setting.track};text-transform:${setting.case === "upper" ? "uppercase" : "none"};`;
  const size = px * setting.size;
  return `<div style="${style}color:${colour};line-height:0.92;text-align:center;">
    ${small ? `<div style="font-size:${size * 0.32}px;letter-spacing:0.4em;margin-bottom:${size * 0.08}px;font-variation-settings:'wdth' 100,'wght' 500;">THE</div>` : ""}
    ${lines.map((l) => `<div style="font-size:${size}px;white-space:nowrap;">${esc(l)}</div>`).join("")}
  </div>`;
}

/** A portrait: a figure in silhouette under a studio light, in the person's own colours. */
export function portrait(w, h, look, seed) {
  const rnd = random(seed * 7919 + 13);
  const { bg, light, skin } = look;
  const cx = w * (0.5 + (rnd() - 0.5) * 0.08);
  const headR = w * (0.19 + rnd() * 0.03);
  const headY = h * 0.42;
  const hair = rnd();
  const id = `p${seed}`;
  // Hair sits behind the face: short (a cap), long (to the shoulders) or tied up (a bun).
  const hairShape =
    hair < 0.33
      ? `<ellipse cx="${cx}" cy="${headY - headR * 0.3}" rx="${headR * 0.96}" ry="${headR * 0.98}" fill="${look.hair}"/>`
      : hair < 0.66
        ? `<path d="M${cx - headR * 1.05} ${headY + headR * 1.5} Q ${cx - headR * 1.25} ${headY - headR * 1.45} ${cx} ${headY - headR * 1.22} Q ${cx + headR * 1.25} ${headY - headR * 1.45} ${cx + headR * 1.05} ${headY + headR * 1.5} Z" fill="${look.hair}"/>`
        : `<ellipse cx="${cx}" cy="${headY - headR * 0.3}" rx="${headR * 0.94}" ry="${headR * 0.96}" fill="${look.hair}"/><circle cx="${cx + headR * 0.2}" cy="${headY - headR * 1.25}" r="${headR * 0.42}" fill="${look.hair}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <radialGradient id="${id}bg" cx="${0.3 + rnd() * 0.4}" cy="0.32" r="0.9"><stop offset="0" stop-color="${light}"/><stop offset="0.55" stop-color="${bg}"/><stop offset="1" stop-color="${mix(bg, "#000000", 0.55)}"/></radialGradient>
    <linearGradient id="${id}skin" x1="0" y1="0" x2="1" y2="0.3"><stop offset="0" stop-color="${mix(skin, "#ffffff", 0.18)}"/><stop offset="1" stop-color="${mix(skin, "#000000", 0.45)}"/></linearGradient>
    <linearGradient id="${id}coat" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${look.coat}"/><stop offset="1" stop-color="${mix(look.coat, "#000000", 0.5)}"/></linearGradient>
    <filter id="${id}grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.08 0"/></filter>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#${id}bg)"/>
  <path d="M${cx - w * 0.46} ${h} C ${cx - w * 0.44} ${h * 0.74}, ${cx - w * 0.2} ${h * 0.68}, ${cx} ${h * 0.68} C ${cx + w * 0.2} ${h * 0.68}, ${cx + w * 0.44} ${h * 0.74}, ${cx + w * 0.46} ${h} Z" fill="url(#${id}coat)"/>
  <rect x="${cx - headR * 0.38}" y="${headY + headR * 0.6}" width="${headR * 0.76}" height="${h * 0.14}" rx="${headR * 0.3}" fill="${mix(skin, "#000000", 0.35)}"/>
  ${hairShape}
  <ellipse cx="${cx}" cy="${headY + headR * 0.08}" rx="${headR * 0.84}" ry="${headR}" fill="url(#${id}skin)"/>
  <path d="M${cx - headR * 0.9} ${headY - headR * 0.1} C ${cx - headR * 0.95} ${headY - headR * 1.25}, ${cx + headR * 0.95} ${headY - headR * 1.25}, ${cx + headR * 0.9} ${headY - headR * 0.1} C ${cx + headR * 0.55} ${headY - headR * 0.55}, ${cx - headR * 0.25} ${headY - headR * 0.6}, ${cx - headR * 0.9} ${headY - headR * 0.1} Z" fill="${look.hair}"/>
  <ellipse cx="${cx - headR * 0.3}" cy="${headY - headR * 0.25}" rx="${headR * 0.3}" ry="${headR * 0.4}" fill="#ffffff" opacity="0.07"/>
  <rect width="${w}" height="${h}" filter="url(#${id}grain)"/>
</svg>`;
}

/** The poster: the scene in portrait, the title set over it, a credit line at the foot. */
export function poster(w, h, look, title, setting, { credit = "", kicker = "", seed = 1 } = {}) {
  const typeAt = look.titleAt ?? "top";
  return `<div style="position:relative;width:${w}px;height:${h}px;overflow:hidden;">
    ${scene(w, h, look, seed, { time: look.time ?? 0.5 })}
    <div style="position:absolute;inset:0;background:linear-gradient(${typeAt === "top" ? "180deg" : "0deg"},${dark(look.ink) ? "rgba(255,248,236,0.4),rgba(255,248,236,0)" : "rgba(0,0,0,0.45),rgba(0,0,0,0)"} 42%);"></div>
    <div style="position:absolute;left:0;right:0;${typeAt === "top" ? `top:${h * 0.075}px` : `bottom:${h * 0.13}px`};display:flex;flex-direction:column;align-items:center;gap:${h * 0.02}px;padding:0 ${w * 0.06}px;">
      ${kicker ? `<div style="font-family:'Atkinson Hyperlegible Next';font-weight:700;font-size:${w * 0.045}px;letter-spacing:0.3em;color:${look.ink};opacity:0.85;text-transform:uppercase;">${esc(kicker)}</div>` : ""}
      ${titleType(title, setting, look.ink, w * 0.15)}
    </div>
    ${credit ? `<div style="position:absolute;left:0;right:0;bottom:${h * 0.035}px;text-align:center;font-family:'Bricolage Grotesque';font-variation-settings:'wdth' 75,'wght' 500;font-size:${w * 0.026}px;letter-spacing:0.08em;color:${look.ink};opacity:0.55;text-transform:uppercase;">${esc(credit)}</div>` : ""}
  </div>`;
}

/** The title logo (clear art): the title alone, light on transparent. */
export function logo(title, setting, look) {
  return `<div id="logo" style="display:inline-block;padding:12px 20px;filter:drop-shadow(0 2px 10px rgba(0,0,0,0.35));">
    ${titleType(title, setting, dark(look.ink) ? "#F7F1E8" : look.ink, 150)}
  </div>`;
}

/** The fonts as data URLs, so the blank page the art is drawn on needs no files. */
function fontFaces() {
  const require = createRequire(join(here, "package.json"));
  const dir = (name) => dirname(require.resolve(`${name}/package.json`));
  const data = (file) => `data:font/woff2;base64,${readFileSync(file).toString("base64")}`;
  const bricolage = join(
    dir("@fontsource-variable/bricolage-grotesque"),
    "files/bricolage-grotesque-latin-wdth-normal.woff2",
  );
  const faces = [
    `@font-face{font-family:'Bricolage Grotesque';src:url(${data(bricolage)}) format('woff2');font-weight:200 800;font-stretch:75% 100%;}`,
  ];
  for (const weight of [400, 700]) {
    const file = join(
      dir("@fontsource/atkinson-hyperlegible-next"),
      `files/atkinson-hyperlegible-next-latin-${weight}-normal.woff2`,
    );
    faces.push(
      `@font-face{font-family:'Atkinson Hyperlegible Next';src:url(${data(file)}) format('woff2');font-weight:${weight};}`,
    );
  }
  return faces.join("\n");
}

/**
 * A browser page to draw on. `draw(html, file, { width, height, type })` writes one image: a
 * JPEG of the whole frame, or a tightly cropped transparent PNG of `#logo`.
 */
export async function artist() {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.setContent(
    `<!doctype html><html><head><style>${fontFaces()} html,body{margin:0;background:transparent;}</style></head><body><div id="frame"></div></body></html>`,
  );
  return {
    async draw(html, file, { width, height, type = "jpeg" }) {
      await page.setViewportSize({ width, height });
      await page.evaluate((h) => {
        document.getElementById("frame").innerHTML = h;
      }, html);
      await page.evaluate(() => document.fonts.ready);
      if (type === "png") {
        await page.locator("#logo").screenshot({ path: file, omitBackground: true });
      } else {
        await page.screenshot({ path: file, type: "jpeg", quality: 86 });
      }
    },
    close: () => browser.close(),
  };
}

export { SETTINGS };
