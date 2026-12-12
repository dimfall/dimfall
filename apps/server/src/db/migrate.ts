import type { DatabaseSync } from "node:sqlite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { migrate } from "drizzle-orm/node-sqlite/migrator";

const TABLE = "__drizzle_migrations";

/** Names of the migrations in `folder` that `db` has not applied yet. */
export function pendingMigrations(db: DatabaseSync, folder: string): string[] {
  const local = readMigrationFiles({ migrationsFolder: folder }).map((m) => m.name);
  const hasTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(TABLE);
  if (!hasTable) return local;
  const applied = new Set(
    db
      .prepare(`SELECT name FROM ${TABLE}`)
      .all()
      .map((r) => String(r.name)),
  );
  return local.filter((name) => !applied.has(name));
}

/** A database and the folder of migrations it is migrated from. */
export interface MigrationTarget {
  client: DatabaseSync;
  db: NodeSQLiteDatabase;
  folder: string;
}

/**
 * Applies pending migrations to both databases. When an existing installation has pending
 * migrations, `beforeMigrate` runs first (the pre-update backup). A fresh install
 * (no migrations applied anywhere yet) skips it: there is nothing to protect.
 */
export async function migrateAll(
  targets: MigrationTarget[],
  beforeMigrate: () => Promise<void>,
): Promise<string[]> {
  const pending = targets.map((t) => pendingMigrations(t.client, t.folder));
  const all = pending.flat();
  if (all.length === 0) return [];
  const fresh = targets.every(
    (t, i) => pending[i]?.length === readMigrationFiles({ migrationsFolder: t.folder }).length,
  );
  if (!fresh) await beforeMigrate();
  for (const t of targets) migrate(t.db, { migrationsFolder: t.folder });
  return all;
}
