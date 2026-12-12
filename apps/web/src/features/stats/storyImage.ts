import { PRODUCT_NAME } from "@dimfall/core";
import { imageUrl } from "../../ui/Poster.tsx";
import type { StoryCard } from "./story.ts";

/**
 * A story card as a 1080 × 1920 PNG (9:16, for Instagram and WhatsApp stories). Drawn by hand on a
 * canvas from the same model as the screen, with the colours and fonts of the design tokens.
 */

const W = 1080;
const H = 1920;
const PAD = 96;

const token = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

function load(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Words onto lines no wider than `width`; at most `max` lines, the last one cut with "…". */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, max: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1] ?? "";
  while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
  kept[max - 1] = `${last}…`;
  return kept;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Cover-fits an image into a box. */
function cover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** Draws a story card as a PNG for sharing. */
export async function storyImage(card: StoryCard, period: string): Promise<Blob> {
  const ground = token("--c-ground", "#1B1C20");
  const surface = token("--c-surface-card", "#24252A");
  const raised = token("--c-raised", "#2C2D33");
  const ink = token("--c-ink", "#EFEDE8");
  const muted = token("--c-ink-muted", "#A9A7A0");
  const accent = token("--c-accent", "#E9B65C");
  const display = token("--font-display", "system-ui, sans-serif");
  const body = token("--font-body", "system-ui, sans-serif");
  await Promise.all([
    document.fonts?.load(`700 120px ${display}`).catch(() => undefined),
    document.fonts?.load(`400 48px ${body}`).catch(() => undefined),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");

  // The ground with a warm glow at the top, as on screen.
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.3, 0, 0, W * 0.3, 0, H * 0.7);
  glow.addColorStop(0, `${accent}55`);
  glow.addColorStop(1, `${ground}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  let y = 220;
  ctx.textBaseline = "top";
  ctx.fillStyle = accent;
  ctx.font = `700 44px ${body}`;
  ctx.fillText(card.eyebrow.toUpperCase(), PAD, y, W - 2 * PAD);
  y += 90;

  ctx.fillStyle = ink;
  ctx.font = `800 112px ${display}`;
  for (const line of wrap(ctx, card.headline, W - 2 * PAD, 3)) {
    ctx.fillText(line, PAD, y);
    y += 124;
  }
  y += 40;

  const posters = await Promise.all(card.posters.map((p) => load(imageUrl(p.path, "w780"))));
  if (posters.length === 1) {
    const w = 600;
    const h = 900;
    const x = (W - w) / 2;
    ctx.save();
    roundRect(ctx, x, y, w, h, 24);
    ctx.clip();
    ctx.fillStyle = raised;
    ctx.fillRect(x, y, w, h);
    if (posters[0]) cover(ctx, posters[0], x, y, w, h);
    ctx.restore();
    y += h + 64;
  } else if (posters.length > 1) {
    const w = 300;
    const h = 450;
    const gap = 36;
    const total = posters.length * w + (posters.length - 1) * gap;
    posters.forEach((img, i) => {
      const x = (W - total) / 2 + i * (w + gap);
      const dy = i === 1 ? -40 : 0;
      ctx.save();
      roundRect(ctx, x, y + dy + 40, w, h, 20);
      ctx.clip();
      ctx.fillStyle = raised;
      ctx.fillRect(x, y + dy + 40, w, h);
      if (img) cover(ctx, img, x, y + dy + 40, w, h);
      ctx.restore();
    });
    y += h + 120;
  }

  const faces = await Promise.all(card.faces.map((f) => load(imageUrl(f.path, "w185"))));
  if (faces.length) {
    const size = 200;
    const gap = 32;
    const total = faces.length * size + (faces.length - 1) * gap;
    faces.forEach((img, i) => {
      const x = (W - total) / 2 + i * (size + gap);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = raised;
      ctx.fillRect(x, y, size, size);
      if (img) cover(ctx, img, x, y, size, size);
      ctx.restore();
    });
    y += size + 64;
  }

  if (card.bars.length) {
    const h = 360;
    const max = Math.max(1, ...card.bars);
    const gap = 16;
    const bw = (W - 2 * PAD - gap * (card.bars.length - 1)) / card.bars.length;
    card.bars.forEach((v, i) => {
      const bh = (v / max) * h;
      const x = PAD + i * (bw + gap);
      ctx.fillStyle = v ? accent : surface;
      roundRect(ctx, x, y + h - Math.max(bh, 8), bw, Math.max(bh, 8), 10);
      ctx.fill();
    });
    y += h + 64;
  }

  ctx.fillStyle = muted;
  ctx.font = `400 48px ${body}`;
  for (const line of card.lines) {
    for (const l of wrap(ctx, line, W - 2 * PAD, 2)) {
      ctx.fillText(l, PAD, y);
      y += 64;
    }
  }

  ctx.fillStyle = ink;
  ctx.font = `800 52px ${display}`;
  ctx.fillText(PRODUCT_NAME, PAD, H - 160);
  ctx.fillStyle = muted;
  ctx.font = `400 40px ${body}`;
  ctx.textAlign = "right";
  ctx.fillText(period, W - PAD, H - 150);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No image"))), "image/png"),
  );
}
