import { uuidv7 } from "../tracking/uuid.ts";

/** A small 128-bit hash (cyrb128): not for secrets, only to make the same input give the same ID. */
function hash128(text: string): Uint8Array<ArrayBuffer> {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  const out = new Uint8Array(16);
  const view = new DataView(out.buffer);
  for (const [i, h] of [h1 ^ h2 ^ h3 ^ h4, h2 ^ h1, h3 ^ h1, h4 ^ h1].entries()) {
    view.setUint32(i * 4, h >>> 0);
  }
  return out;
}

/**
 * The ID of an imported viewing: a valid UUIDv7 (the server asks for one), made from where it came
 * from, its own reference there and its time, so importing the same file twice makes no copies
 * (ADR 0004: creates are idempotent). The time part is the watch time; undated entries use 0.
 */
export function importId(source: string, ref: string, at: number | null): string {
  const bytes = hash128(`${source}\u0000${ref}\u0000${at ?? "none"}`);
  return uuidv7(at ?? 0, (b) => {
    b.set(bytes);
    return b;
  });
}

/**
 * The same viewing's ID for one person: two people on one server who import the same viewing (the
 * same episode on the same day) must not get the same ID, or the second import is refused. Still
 * the same for one person every time, so a second run adds nothing.
 */
export function importIdFor(userId: string, id: string, watchedAt: string | null): string {
  const at = watchedAt === null ? null : Date.parse(watchedAt);
  return importId(`user:${userId}`, id, Number.isNaN(at) ? null : at);
}
