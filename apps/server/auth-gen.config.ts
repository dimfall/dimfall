import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";
import { createAuth } from "./src/auth/auth.ts";
import { loadConfig } from "./src/config.ts";

export const auth = createAuth({
  config: loadConfig({}),
  db: drizzle({ client: new DatabaseSync(":memory:") }),
  secretKey: Buffer.alloc(32),
  // With a public address every plugin is on (passkeys need one), so the schema has every table.
  publicUrl: "https://example.test",
});
