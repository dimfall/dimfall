import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** `DATA_DIR/secret.key` (engineering §1.1): created on first start, readable only by the app user. */
export const SECRET_KEY_FILE = "secret.key";

/** The secret key file is gone while encrypted data exists. */
export class MissingSecretKeyError extends Error {}

/**
 * Loads the key, creating it only on a fresh install. On an existing install a missing key means
 * stored credentials can no longer be decrypted, so start-up stops instead of silently making a
 * new one: the key should be restored from a backup.
 */
export function ensureSecretKey(dataDir: string, { fresh }: { fresh: boolean }): Buffer {
  const path = join(dataDir, SECRET_KEY_FILE);
  if (!existsSync(path)) {
    if (!fresh) {
      throw new MissingSecretKeyError(
        `${path} is missing, but this installation already has data. Restore secret.key from a ` +
          "backup (each backup folder contains it). Without it, stored integration credentials " +
          "cannot be decrypted.",
      );
    }
    // Write to a temporary file and rename, so a crash never leaves an empty key behind.
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, randomBytes(32).toString("hex"), { mode: 0o600 });
    renameSync(tmp, path);
  }
  const key = Buffer.from(readFileSync(path, "utf8").trim(), "hex");
  if (key.length !== 32) throw new Error(`${path} is not a valid 32-byte key`);
  return key;
}

const VERSION = "v1";

/** AES-256-GCM. Output: `v1:<base64 iv|tag|ciphertext>`. */
export function encrypt(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64")}`;
}

/** Reads a value sealed by `encrypt`. */
export function decrypt(key: Buffer, sealed: string): string {
  const [version, body] = sealed.split(":");
  if (version !== VERSION || !body) throw new Error("Unknown ciphertext format");
  const raw = Buffer.from(body, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}
