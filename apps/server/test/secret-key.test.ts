import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { decrypt, encrypt, ensureSecretKey, MissingSecretKeyError } from "../src/secret-key.ts";
import { tempDir } from "./helpers.ts";

test("creates the key once and reuses it", () => {
  const dir = tempDir();
  const a = ensureSecretKey(dir, { fresh: true });
  const b = ensureSecretKey(dir, { fresh: true });
  expect(a.length).toBe(32);
  expect(b.equals(a)).toBe(true);
  expect(readFileSync(join(dir, "secret.key"), "utf8")).toHaveLength(64);
});

test("encrypt/decrypt round trip; tampering and a wrong key are detected", () => {
  const key = ensureSecretKey(tempDir(), { fresh: true });
  const sealed = encrypt(key, "jellyfin-token");
  expect(sealed).toMatch(/^v1:/);
  expect(sealed).not.toContain("jellyfin-token");
  expect(decrypt(key, sealed)).toBe("jellyfin-token");

  const raw = Buffer.from(sealed.slice(3), "base64");
  raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1;
  expect(() => decrypt(key, `v1:${raw.toString("base64")}`)).toThrow();
  expect(() => decrypt(ensureSecretKey(tempDir(), { fresh: true }), sealed)).toThrow();
});

test("an existing install without its key refuses to start instead of making a new one", () => {
  const dir = tempDir();
  expect(() => ensureSecretKey(dir, { fresh: false })).toThrow(MissingSecretKeyError);
  expect(existsSync(join(dir, "secret.key"))).toBe(false);
});
