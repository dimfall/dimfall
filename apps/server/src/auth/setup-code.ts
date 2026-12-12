import { createHash, randomInt, timingSafeEqual } from "node:crypto";

/** No 0/O, 1/I: easy to read from a log and to type. 32 symbols, 12 of them: 60 bits. */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** A one-time setup code like `K7QM-2XRA-9PTD` (ADR 0009). */
export function generateSetupCode(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

/** Case, spaces and dashes do not matter when the code is typed in. */
export function normalizeSetupCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

/** The stored form of a setup code. */
export function hashSetupCode(code: string): string {
  return createHash("sha256").update(normalizeSetupCode(code)).digest("hex");
}

/** Compares a typed code with the stored hash in constant time. */
export function verifySetupCode(input: string, storedHash: string): boolean {
  const a = Buffer.from(hashSetupCode(input), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
