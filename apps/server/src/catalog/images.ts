// The poster and backdrop cache: TMDB images are downloaded once, kept on disk and served from there.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { imageCache } from "../db/schema/catalog.ts";
import { TMDB_IMAGES } from "./tmdb.ts";

/** Only the sizes the UI uses (ADR 0005); anything else is refused, so this is no open proxy. */
export const IMAGE_SIZES = ["w92", "w185", "w342", "w780", "w1280"] as const;
/** One of the allowed image sizes. */
export type ImageSize = (typeof IMAGE_SIZES)[number];
const FILE = /^[A-Za-z0-9_-]{8,64}\.(jpg|png)$/;
/** Touching the LRU row on every hit would turn reads into writes; once a minute is enough. */
const TOUCH_EVERY_MS = 60_000;

/** True for a size and file name the cache is willing to serve. */
export function isValidImage(size: string, file: string): size is ImageSize {
  return (IMAGE_SIZES as readonly string[]).includes(size) && FILE.test(file);
}

/** What the cache needs: the database index, a directory and a size limit. */
export interface ImageCacheOptions {
  db: NodeSQLiteDatabase;
  dir: string;
  maxBytes: number;
  fetch?: typeof fetch;
  now?: () => number;
  /** Overrides the TMDB image address (tests and mirrors). */
  baseUrl?: string;
}

/** TMDB has no such image. */
export class ImageNotFound extends Error {}

const MISS_TTL_MS = 10 * 60_000;
const MAX_MISSES = 2000;
const MAX_DOWNLOADS = 6;
/** No poster is near this; a larger answer is not one and is not kept. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** The body, read no further than `cap` bytes; a longer one is an error. */
async function readCapped(res: Response, cap: number): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > cap) throw new Error("The image is too large");
  if (!res.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > cap) {
      await reader.cancel();
      throw new Error("The image is too large");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * Posters and backdrops as TMDB delivers them, cached on disk with an LRU size limit. No resizing
 * and no image library (ADR 0003, ADR 0005).
 */
export function createImageCache(o: ImageCacheOptions) {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const now = o.now ?? Date.now;
  const inflight = new Map<string, Promise<Buffer>>();
  // Paths TMDB said 404 to: asking again within ten minutes costs nothing.
  const misses = new Map<string, number>();
  let downloading = 0;
  const waiting: (() => void)[] = [];
  const slot = async () => {
    if (downloading >= MAX_DOWNLOADS) await new Promise<void>((r) => waiting.push(r));
    downloading++;
  };
  const release = () => {
    downloading--;
    waiting.shift()?.();
  };

  function evict() {
    let total = Number(
      o.db
        .select({ n: sql<number>`coalesce(sum(${imageCache.bytes}), 0)`.mapWith(Number) })
        .from(imageCache)
        .get()?.n ?? 0,
    );
    while (total > o.maxBytes) {
      const oldest = o.db
        .select()
        .from(imageCache)
        .orderBy(asc(imageCache.lastUsedAt))
        .limit(20)
        .all();
      if (oldest.length === 0) break;
      for (const row of oldest) {
        rmSync(join(o.dir, row.path), { force: true });
        o.db.delete(imageCache).where(eq(imageCache.path, row.path)).run();
        total -= row.bytes;
        if (total <= o.maxBytes) break;
      }
    }
  }

  async function download(size: ImageSize, file: string, rel: string): Promise<Buffer> {
    await slot();
    let body: Buffer;
    try {
      const res = await f(`${o.baseUrl ?? TMDB_IMAGES}/${size}/${file}`, {
        signal: AbortSignal.timeout(15_000),
        // An image host has no reason to send us elsewhere: a redirect is a failure.
        redirect: "error",
      });
      if (res.status === 404) {
        if (misses.size >= MAX_MISSES) misses.delete(misses.keys().next().value as string);
        misses.set(rel, now());
        throw new ImageNotFound(rel);
      }
      if (!res.ok) throw new Error(`Image ${rel} answered ${res.status}`);
      if (!res.headers.get("content-type")?.toLowerCase().startsWith("image/")) {
        throw new Error(`Image ${rel} is not an image`);
      }
      body = await readCapped(res, MAX_IMAGE_BYTES);
    } finally {
      release();
    }
    const path = join(o.dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, body);
    renameSync(tmp, path);
    o.db
      .insert(imageCache)
      .values({ path: rel, bytes: body.length, lastUsedAt: now() })
      .onConflictDoUpdate({
        target: imageCache.path,
        set: { bytes: body.length, lastUsedAt: now() },
      })
      .run();
    evict();
    return body;
  }

  async function get(size: ImageSize, file: string): Promise<{ body: Buffer; type: string }> {
    const rel = `${size}/${file}`;
    const type = file.endsWith(".png") ? "image/png" : "image/jpeg";
    const path = join(o.dir, rel);
    if (existsSync(path)) {
      const row = o.db.select().from(imageCache).where(eq(imageCache.path, rel)).get();
      if (!row) {
        o.db
          .insert(imageCache)
          .values({ path: rel, bytes: statSync(path).size, lastUsedAt: now() })
          .run();
      } else if (now() - row.lastUsedAt > TOUCH_EVERY_MS) {
        o.db.update(imageCache).set({ lastUsedAt: now() }).where(eq(imageCache.path, rel)).run();
      }
      return { body: readFileSync(path), type };
    }
    const missedAt = misses.get(rel);
    if (missedAt !== undefined && now() - missedAt < MISS_TTL_MS) throw new ImageNotFound(rel);
    let p = inflight.get(rel);
    if (!p) {
      p = download(size, file, rel).finally(() => inflight.delete(rel));
      inflight.set(rel, p);
    }
    return { body: await p, type };
  }

  return { get, evict };
}

export type ImageCache = ReturnType<typeof createImageCache>;
