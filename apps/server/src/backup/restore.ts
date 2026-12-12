import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { AVATARS_DIR } from "../account/avatars.ts";
import { acquireRestoreLock, type HeldLock, type LockInfo, STALE_MS } from "../data-lock.ts";
import { APP_DB, CATALOG_DB, openDatabases } from "../db/open.ts";
import { SECRET_KEY_FILE } from "../secret-key.ts";
import { BACKUP_DIR, diskBytes, listBackups, runBackup } from "./backup.ts";

/**
 * `restore` (engineering §2): puts a backup back into the data folder while the server is
 * stopped. It checks the backup first, keeps the current state as a `before-restore` backup,
 * then swaps the files in by renaming them within the data folder.
 */

/** What the restore command needs from the terminal and the system, replaceable in tests. */
export interface RestoreIo {
  out(line: string): void;
  err(line: string): void;
  /** Whether a person can answer the confirmation question. */
  isTTY: boolean;
  ask(question: string): Promise<string>;
  /** The effective user ID, or null where there is none (Windows). */
  uid: number | null;
}

/** Where the data and migrations are, and the I/O to use. */
export interface RestoreOptions {
  dataDir: string;
  migrationsDir: string;
  io: RestoreIo;
  now?: () => number;
  /** Tests: the owner of a path, as `statSync(path).uid`. */
  ownerOf?: (path: string) => number;
}

const USAGE = `Usage:
  restore                       list the backups
  restore <backup>|latest [--yes] [--no-safety-backup]
  restore --from <folder> [--yes] [--no-safety-backup]

Run it while the server is stopped, as the user the server runs as.`;

const STOP_HELP = [
  "Stop the server first:",
  "  Docker:   docker compose stop app",
  "  Proxmox:  systemctl stop dimfall",
];

/** The files a backup must hold; `avatars/` is optional (older backups may lack it). */
const REQUIRED = [APP_DB, CATALOG_DB, SECRET_KEY_FILE];

class Refusal extends Error {}

interface Args {
  name: string | null;
  from: string | null;
  yes: boolean;
  safety: boolean;
}

function parseArgs(args: string[]): Args | string {
  const a: Args = { name: null, from: null, yes: false, safety: true };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--yes" || arg === "-y") a.yes = true;
    else if (arg === "--no-safety-backup") a.safety = false;
    else if (arg === "--from") {
      const v = args[++i];
      if (!v) return "--from needs a folder";
      a.from = v;
    } else if (arg.startsWith("-")) return `Unknown option ${arg}`;
    else if (a.name) return "Give one backup";
    else a.name = arg;
  }
  if (a.name && a.from) return "Give a backup name or --from, not both";
  return a;
}

function human(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  return `${u === 0 ? n : n.toFixed(1)} ${units[u]}`;
}

function when(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function missing(dir: string): string[] {
  return REQUIRED.filter((f) => !existsSync(join(dir, f)));
}

function backupsNewestFirst(dataDir: string) {
  return listBackups(dataDir)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((b) => {
      const dir = join(dataDir, BACKUP_DIR, b.name);
      return { ...b, dir, complete: missing(dir).length === 0 };
    });
}

function list(dataDir: string, io: RestoreIo): number {
  const all = backupsNewestFirst(dataDir);
  if (all.length === 0) {
    io.out(`No backups in ${join(dataDir, BACKUP_DIR)}.`);
    return 0;
  }
  io.out(`Backups in ${join(dataDir, BACKUP_DIR)}, newest first:`);
  const rows = all.map((b) => [
    b.name,
    b.kind,
    when(b.createdAt),
    human(diskBytes(b.dir)),
    b.complete ? "" : `incomplete (no ${missing(b.dir).join(", ")})`,
  ]);
  const widths = [0, 1, 2, 3].map((i) => Math.max(...rows.map((r) => (r[i] as string).length)));
  for (const r of rows) {
    io.out(
      `  ${r
        .map((c, i) => (i < 4 ? c.padEnd(widths[i] as number) : c))
        .join("  ")
        .trimEnd()}`,
    );
  }
  io.out("");
  io.out("Restore one with: restore <backup> (or restore latest for the newest regular backup).");
  return 0;
}

/** The backup folder and how to name it in messages. */
function resolveSource(
  dataDir: string,
  a: Args,
): { dir: string; label: string; createdAt: number | null } {
  if (a.from) {
    const dir = resolve(a.from);
    if (!existsSync(dir) || !statSync(dir).isDirectory())
      throw new Refusal(`${dir} is not a folder.`);
    return { dir, label: dir, createdAt: null };
  }
  const all = backupsNewestFirst(dataDir);
  if (a.name === "latest") {
    // The newest regular backup; a safety backup is restored only by its name.
    const b = all.find((x) => x.complete && x.kind !== "before-restore");
    if (!b) throw new Refusal(`No complete backup in ${join(dataDir, BACKUP_DIR)}.`);
    return { dir: b.dir, label: b.name, createdAt: b.createdAt };
  }
  const b = all.find((x) => x.name === a.name);
  if (!b) {
    throw new Refusal(
      `There is no backup named "${a.name}". Run restore without a name to list them.`,
    );
  }
  return { dir: b.dir, label: b.name, createdAt: b.createdAt };
}

/** Migration names recorded in a database; null when it has no migration table. */
function appliedMigrations(db: DatabaseSync): string[] | null {
  const has = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get();
  if (!has) return null;
  return db
    .prepare("SELECT name FROM __drizzle_migrations")
    .all()
    .map((r) => String(r.name));
}

/** Checks a staged database: readable, intact, and not migrated beyond this build. */
function checkDatabase(path: string, file: string, migrationsFolder: string) {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(path);
  } catch (e) {
    throw new Refusal(`${file} in the backup cannot be opened: ${(e as Error).message}`);
  }
  try {
    let result: string;
    try {
      const rows = db.prepare("PRAGMA integrity_check").all();
      result = rows.map((r) => String(Object.values(r)[0])).join("; ");
    } catch (e) {
      throw new Refusal(`${file} in the backup is damaged: ${(e as Error).message}`);
    }
    if (result !== "ok") throw new Refusal(`${file} in the backup is damaged: ${result}`);
    const applied = appliedMigrations(db);
    if (!applied) throw new Refusal(`${file} in the backup is not a Dimfall database.`);
    const known = new Set(readMigrationFiles({ migrationsFolder }).map((m) => m.name));
    const unknown = applied.filter((n) => !known.has(n));
    if (unknown.length > 0) {
      throw new Refusal(
        `This backup was made by a newer version of the server (${file} has migrations this ` +
          `version does not know: ${unknown.join(", ")}). Update the server first, then restore.`,
      );
    }
  } finally {
    db.close();
  }
}

function checkKey(path: string) {
  const key = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/i.test(key)) {
    throw new Refusal(`${SECRET_KEY_FILE} in the backup is not a valid key.`);
  }
}

/** Copies the backup into a staging folder inside the data folder and checks the copies. */
function stage(source: string, staging: string, migrationsDir: string) {
  const gone = missing(source);
  if (gone.length > 0) {
    throw new Refusal(`The backup is incomplete: ${gone.join(", ")} missing in ${source}.`);
  }
  mkdirSync(staging, { recursive: true });
  for (const f of REQUIRED) copyFileSync(join(source, f), join(staging, f));
  const avatars = join(source, AVATARS_DIR);
  if (existsSync(avatars)) cpSync(avatars, join(staging, AVATARS_DIR), { recursive: true });
  else mkdirSync(join(staging, AVATARS_DIR));
  checkKey(join(staging, SECRET_KEY_FILE));
  checkDatabase(join(staging, APP_DB), APP_DB, join(migrationsDir, "app"));
  checkDatabase(join(staging, CATALOG_DB), CATALOG_DB, join(migrationsDir, "catalog"));
  // Opening the copies may leave a WAL behind; the copies themselves are complete.
  for (const db of [APP_DB, CATALOG_DB]) {
    rmSync(join(staging, `${db}-wal`), { force: true });
    rmSync(join(staging, `${db}-shm`), { force: true });
  }
  for (const f of REQUIRED) chmodSync(join(staging, f), 0o600);
}

/** Moves the staged files into place, after removing the replaced databases' WAL files. */
function swap(dataDir: string, staging: string) {
  for (const db of [APP_DB, CATALOG_DB]) {
    rmSync(join(dataDir, `${db}-wal`), { force: true });
    rmSync(join(dataDir, `${db}-shm`), { force: true });
  }
  for (const f of REQUIRED) renameSync(join(staging, f), join(dataDir, f));
  const avatars = join(dataDir, AVATARS_DIR);
  if (existsSync(avatars)) renameSync(avatars, join(staging, "avatars.old"));
  renameSync(join(staging, AVATARS_DIR), avatars);
}

async function confirm(a: Args, io: RestoreIo, dataDir: string, label: string): Promise<void> {
  io.out(
    `This replaces ${APP_DB}, ${CATALOG_DB}, ${SECRET_KEY_FILE} and ${AVATARS_DIR}/ in ${dataDir}`,
  );
  io.out(`with ${label}. Everything changed since that backup is lost.`);
  if (a.yes) return;
  if (!io.isTTY) {
    throw new Refusal("Not asking without a terminal: add --yes to restore.");
  }
  const answer = (await io.ask("Type yes to restore: ")).trim().toLowerCase();
  if (answer !== "yes" && answer !== "y") throw new Refusal("Nothing restored.");
}

function describeLock(l: LockInfo): string {
  return l.kind === "restore"
    ? `Another restore is running on this data folder (process ${l.pid} on ${l.host}).`
    : `The server is running on this data folder (process ${l.pid} on ${l.host}).`;
}

/** Runs `restore` and returns the exit code. */
export async function restoreCommand(args: string[], o: RestoreOptions): Promise<number> {
  const { io } = o;
  const now = o.now ?? Date.now;
  const a = parseArgs(args);
  if (args.includes("--help") || args.includes("-h")) {
    io.out(USAGE);
    return 0;
  }
  if (typeof a === "string") {
    io.err(a);
    io.err(USAGE);
    return 2;
  }
  const dataDir = resolve(o.dataDir);
  if (!a.name && !a.from) return list(dataDir, io);

  let lock: HeldLock | null = null;
  let safety: string | null = null;
  const staging = join(dataDir, `.restore-${now()}`);
  try {
    mkdirSync(dataDir, { recursive: true });
    if (io.uid === 0 && (o.ownerOf ?? ((p) => statSync(p).uid))(dataDir) !== 0) {
      throw new Refusal(
        "Do not run restore as root: the restored files would belong to root and the server could " +
          "not open them. Run it as the server's user:\n" +
          "  Proxmox:  cd /opt/dimfall && runuser -u dimfall -- env DATA_DIR=/var/lib/dimfall node server.mjs restore …\n" +
          "  Docker:   docker compose run --rm --no-deps app node server.mjs restore …",
      );
    }
    const source = resolveSource(dataDir, a);

    const got = acquireRestoreLock(dataDir);
    if ("busy" in got) {
      throw new Refusal(
        [
          describeLock(got.busy),
          ...STOP_HELP,
          `If it is already stopped, it did not shut down cleanly; try again in ${STALE_MS / 1000} seconds.`,
        ].join("\n"),
      );
    }
    lock = got.held;
    if (got.stale)
      io.out(`Ignoring a stale lock from process ${got.stale.pid} on ${got.stale.host}.`);

    // Leftovers of an interrupted restore.
    for (const f of readdirSync(dataDir)) {
      if (f.startsWith(".restore-")) rmSync(join(dataDir, f), { recursive: true, force: true });
    }
    io.out(`Checking ${source.label}${source.createdAt ? ` (${when(source.createdAt)})` : ""}…`);
    stage(source.dir, staging, o.migrationsDir);
    io.out("The backup is complete and intact.");

    await confirm(a, io, dataDir, source.label);

    if (existsSync(join(dataDir, APP_DB)) && a.safety) {
      io.out("Keeping the current state as a backup first…");
      let dbs: ReturnType<typeof openDatabases> | null = null;
      try {
        dbs = openDatabases(dataDir);
        safety = await runBackup(dbs, dataDir, "before-restore", now());
      } catch (e) {
        throw new Refusal(
          `The current state could not be backed up: ${(e as Error).message}\n` +
            "Nothing was restored. If the current data is damaged and you accept losing it, run " +
            "the same command with --no-safety-backup.",
        );
      } finally {
        // Closing the last connection also checkpoints and removes the WAL.
        dbs?.close();
      }
      io.out(`Kept as ${safety}. To undo this restore: restore ${safety}`);
    } else if (existsSync(join(dataDir, APP_DB))) {
      io.out("Not keeping the current state (--no-safety-backup).");
    }

    if (!lock.stillOurs()) {
      throw new Refusal("The server or another restore started meanwhile. Nothing was replaced.");
    }
    try {
      swap(dataDir, staging);
    } catch (e) {
      throw new Refusal(
        `Replacing the files failed halfway: ${(e as Error).message}\n` +
          (safety
            ? `The state from before is in ${safety}: restore ${safety}`
            : "Restore a backup again before starting the server."),
      );
    }
    io.out(
      `Restored ${source.label}. Start the server again; it migrates an older backup on start.`,
    );
    return 0;
  } catch (e) {
    if (e instanceof Refusal) {
      io.err(e.message);
      return 1;
    }
    io.err(`Restore failed: ${(e as Error).message}`);
    return 1;
  } finally {
    rmSync(staging, { recursive: true, force: true });
    lock?.release();
  }
}

/** The real terminal, for the command line. */
export function processIo(): RestoreIo {
  return {
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    isTTY: !!process.stdin.isTTY && !!process.stdout.isTTY,
    async ask(q) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await rl.question(q);
      } finally {
        rl.close();
      }
    },
    uid: typeof process.getuid === "function" ? process.getuid() : null,
  };
}
