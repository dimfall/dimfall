import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Databases } from "../db/open.ts";
import { user } from "../db/schema/app.ts";

/** The app sends a square of about 256 pixels; anything much bigger is not a profile photo. */
export const MAX_AVATAR_BYTES = 512 * 1024;

/** The folder in the data directory that holds the photos; the backups copy it too. */
export const AVATARS_DIR = "avatars";

/** The upload is not an acceptable profile photo. */
export class AvatarRejected extends Error {}

/** What the bytes are, by their first bytes; the name or type a client claims is not trusted. */
export function sniffImage(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return "image/png";
  }
  if (
    b.length >= 12 &&
    String.fromCharCode(b[0] ?? 0, b[1] ?? 0, b[2] ?? 0, b[3] ?? 0) === "RIFF" &&
    String.fromCharCode(b[8] ?? 0, b[9] ?? 0, b[10] ?? 0, b[11] ?? 0) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * Profile photos: cropped and made small in the app, checked and kept here as files in the data
 * directory (in the backups with everything else). No image library on the server (ADR 0003).
 */
export function createAvatars(o: { dbs: Databases; dataDir: string; now: () => number }) {
  const dir = join(o.dataDir, AVATARS_DIR);
  const file = (userId: string) => join(dir, userId.replace(/[^A-Za-z0-9_-]/g, ""));

  function save(userId: string, bytes: Uint8Array): string {
    if (bytes.length === 0 || bytes.length > MAX_AVATAR_BYTES) {
      throw new AvatarRejected("The photo is too large");
    }
    if (!sniffImage(bytes)) throw new AvatarRejected("Not a JPEG, PNG or WebP image");
    mkdirSync(dir, { recursive: true });
    const target = file(userId);
    writeFileSync(`${target}.tmp`, bytes);
    renameSync(`${target}.tmp`, target);
    // The version in the address lets browsers keep it for long and still see a new one.
    const url = `/api/avatars/${userId}?v=${o.now()}`;
    o.dbs.appDb.update(user).set({ image: url }).where(eq(user.id, userId)).run();
    return url;
  }

  function remove(userId: string) {
    rmSync(file(userId), { force: true });
    o.dbs.appDb.update(user).set({ image: null }).where(eq(user.id, userId)).run();
  }

  function read(userId: string): { bytes: Buffer; type: string } | null {
    // Only an ID that is already safe as a file name: one that changes when cleaned would reach
    // another person's file under a name that is not theirs.
    if (!/^[A-Za-z0-9_-]+$/.test(userId)) return null;
    const f = file(userId);
    if (!existsSync(f)) return null;
    // An erased account's photo goes with it, whichever way the account was removed.
    if (!o.dbs.appDb.select({ id: user.id }).from(user).where(eq(user.id, userId)).get()) {
      rmSync(f, { force: true });
      return null;
    }
    const bytes = readFileSync(f);
    const type = sniffImage(bytes);
    return type ? { bytes, type } : null;
  }

  return { save, remove, read };
}

export type Avatars = ReturnType<typeof createAvatars>;
