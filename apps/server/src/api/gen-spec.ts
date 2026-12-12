import { writeFileSync } from "node:fs";
import { buildSpec } from "./app.ts";

/** Writes the OpenAPI spec to the file given as argument (`pnpm gen:api`). */

const out = process.argv[2];
if (!out) throw new Error("Usage: gen-spec.ts <output.json>");
writeFileSync(out, `${JSON.stringify(buildSpec(), null, 2)}\n`);
