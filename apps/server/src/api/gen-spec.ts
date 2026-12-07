import { writeFileSync } from "node:fs";
import { buildSpec } from "./app.ts";

const out = process.argv[2];
if (!out) throw new Error("Usage: gen-spec.ts <output.json>");
writeFileSync(out, `${JSON.stringify(buildSpec(), null, 2)}\n`);
