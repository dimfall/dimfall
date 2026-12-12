/**
 * Pictures the person picks (a profile photo): read its size, and cut a square out of it at a
 * fixed size, in the browser. The server keeps the result and never decodes images (ADR 0003).
 */
export interface Picked {
  /** For an <img>: revoke with `release` when done. */
  url: string;
  width: number;
  height: number;
  source: Blob;
}

/** Decodes the picked file just far enough to know its size, and gives an object URL for preview. */
export async function pickImage(file: Blob): Promise<Picked> {
  const bitmap = await createImageBitmap(file);
  const picked = {
    url: URL.createObjectURL(file),
    width: bitmap.width,
    height: bitmap.height,
    source: file,
  };
  bitmap.close();
  return picked;
}

/** Frees the object URL of a picked image. */
export function release(p: Picked | null): void {
  if (p) URL.revokeObjectURL(p.url);
}

/** The square at (x, y) of `size` source pixels, drawn at `out` pixels: WebP, else JPEG. */
export async function cropSquare(
  p: Picked,
  rect: { x: number; y: number; size: number },
  out = 256,
): Promise<Blob> {
  const bitmap = await createImageBitmap(p.source);
  const canvas = document.createElement("canvas");
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, rect.x, rect.y, rect.size, rect.size, 0, 0, out, out);
  bitmap.close();
  const encode = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await encode("image/webp", 0.85);
  // Some browsers cannot write WebP and give a PNG instead; JPEG is smaller then.
  if (webp && webp.type === "image/webp") return webp;
  const jpeg = await encode("image/jpeg", 0.88);
  if (!jpeg) throw new Error("The photo could not be made");
  return jpeg;
}
