import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";

/** File names of the two databases in the data folder (ADR 0003). */
export const APP_DB = "app.db";
export const CATALOG_DB = "catalog.db";

/** Pragmas from ADR 0003 and spike S4: WAL, one writer, short transactions, 5 s busy timeout. */
function openFile(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  // The history of everyone here: the owner reads it, nobody else (SQLite gives the WAL files
  // the mode of this one). Best effort: some file systems have no modes. Existing WAL files are
  // chmodded too, for installs that started before this.
  for (const file of [path, `${path}-wal`, `${path}-shm`]) {
    try {
      chmodSync(file, 0o600);
    } catch {
      // Not there yet, or no modes on this file system.
    }
  }
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;",
  );
  return db;
}

export type Databases = ReturnType<typeof openDatabases>;

/**
 * Opens both files of ADR 0003. `app` has `catalog.db` attached as `catalog` for joins;
 * `catalog` is its own connection for catalog writes and the job queue.
 */
export function openDatabases(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const catalogPath = join(dataDir, CATALOG_DB);
  const catalog = openFile(catalogPath);
  const app = openFile(join(dataDir, APP_DB));
  const attach = app.prepare("ATTACH DATABASE ? AS catalog");
  attach.run(catalogPath);
  return {
    app,
    catalog,
    appDb: drizzle({ client: app }),
    catalogDb: drizzle({ client: catalog }),
    close() {
      app.close();
      catalog.close();
    },
  };
}
