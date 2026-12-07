// Initial JS budget: the scripts the HTML loads at start must stay under 200 kB gzip.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const BUDGET = 200 * 1024;
const dist = new URL("../dist/", import.meta.url);
const html = readFileSync(new URL("index.html", dist), "utf8");
const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (files.length === 0) throw new Error("No script found in dist/index.html; run the build first");

let total = 0;
for (const f of files) {
  const size = gzipSync(readFileSync(new URL(f, dist))).length;
  total += size;
  console.log(`${f}: ${(size / 1024).toFixed(1)} kB gzip`);
}
console.log(`initial JS: ${(total / 1024).toFixed(1)} kB of ${BUDGET / 1024} kB`);
if (total > BUDGET) {
  console.error("Over the initial JS budget.");
  process.exit(1);
}
