import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { findMigrationsDir } from "../src/main.ts";

/**
 * SQLite cannot alter a column in place, so drizzle-kit rebuilds a table: create a copy, drop the
 * original, rename. With foreign keys on, the drop cascades into every table that references it
 * and silently deletes their rows on upgrade. Migrations must be additive (ADD COLUMN, CREATE
 * INDEX, CREATE TABLE); a rebuild has to be written by hand with that in mind and marked
 * `-- allow-rebuild`.
 */
test("migrations never drop tables unless marked", () => {
  const root = findMigrationsDir();
  for (const db of ["app", "catalog"]) {
    for (const name of readdirSync(join(root, db))) {
      const file = join(root, db, name, "migration.sql");
      let sql: string;
      try {
        sql = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      if (/DROP TABLE/i.test(sql)) expect(sql, `${db}/${name}`).toContain("-- allow-rebuild");
    }
  }
});
