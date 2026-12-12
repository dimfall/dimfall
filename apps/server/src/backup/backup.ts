import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { backup } from "node:sqlite";
import { AVATARS_DIR } from "../account/avatars.ts";
import type { Databases } from "../db/open.ts";
import { APP_DB, CATALOG_DB } from "../db/open.ts";
import { SECRET_KEY_FILE } from "../secret-key.ts";
import { type BackupEntry, type BackupKind, backupsToDelete, type Retention } from "./retention.ts";

/** Folder inside the data folder that holds the backups. */
export const BACKUP_DIR = "backups";

/** What a running backup is copying, for the progress on the System page. */
export type BackupStep = "app" | "catalog" | "files";
const NAME = /^(\d{8}T\d{6}\d{3}Z)-(nightly|manual|pre-update|before-restore)$/;

function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:.]/g, "");
}

function parseStamp(s: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(s);
  if (!m) return Number.NaN;
  const [, y, mo, d, h, mi, se, ms] = m.map(Number) as number[];
  return Date.UTC(y as number, (mo as number) - 1, d, h, mi, se, ms);
}

/**
 * Online backup of both databases and the secret key (engineering §2, ADR 0003) into
 * `DATA_DIR/backups/<timestamp>-<kind>/`. The app keeps running while it copies.
 */
export async function runBackup(
  dbs: Databases,
  dataDir: string,
  kind: BackupKind,
  now = Date.now(),
  onStep: (step: BackupStep) => void = () => {},
): Promise<string> {
  const name = `${stamp(now)}-${kind}`;
  const dir = join(dataDir, BACKUP_DIR, name);
  const tmp = `${dir}.partial`;
  // A backup holds everything, the key included: private to the server's user, like the data.
  mkdirSync(join(dataDir, BACKUP_DIR), { recursive: true, mode: 0o700 });
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  try {
    chmodSync(join(dataDir, BACKUP_DIR), 0o700);
    onStep("app");
    await backup(dbs.app, join(tmp, APP_DB));
    onStep("catalog");
    await backup(dbs.catalog, join(tmp, CATALOG_DB));
    onStep("files");
    copyFileSync(join(dataDir, SECRET_KEY_FILE), join(tmp, SECRET_KEY_FILE));
    const avatars = join(dataDir, AVATARS_DIR);
    if (existsSync(avatars)) {
      // A `.tmp` file is a photo being written right now; the finished one is in the next backup.
      cpSync(avatars, join(tmp, AVATARS_DIR), {
        recursive: true,
        filter: (src) => !src.endsWith(".tmp"),
      });
    } else {
      mkdirSync(join(tmp, AVATARS_DIR));
    }
    makePrivate(tmp);
    // A backup only appears under its final name once it is complete.
    renameSync(tmp, dir);
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  return name;
}

/** Folders 0700 and files 0600, all the way down; a file system without modes is left as it is. */
function makePrivate(path: string) {
  try {
    if (statSync(path).isDirectory()) {
      chmodSync(path, 0o700);
      for (const name of readdirSync(path)) makePrivate(join(path, name));
    } else {
      chmodSync(path, 0o600);
    }
  } catch {
    // Not supported here.
  }
}

/** Bytes of a file or of everything under a folder; 0 when it does not exist. */
export function diskBytes(path: string): number {
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(path);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const name of readdirSync(path)) total += diskBytes(join(path, name));
  return total;
}

/** The names in the backups folder; none when it is missing or not a folder. */
function backupNames(dataDir: string): string[] {
  try {
    return readdirSync(join(dataDir, BACKUP_DIR));
  } catch {
    return [];
  }
}

/** The backups found in the data folder. */
export function listBackups(dataDir: string): BackupEntry[] {
  return backupNames(dataDir).flatMap((name) => {
    const m = NAME.exec(name);
    if (!m) return [];
    return [{ name, kind: m[2] as BackupKind, createdAt: parseStamp(m[1] as string) }];
  });
}

/**
 * Deletes backups beyond the retention, and `.partial` folders left by a backup that was
 * interrupted (a crash or kill mid-copy). Returns the deleted backup names.
 */
export function pruneBackups(dataDir: string, retention?: Retention): string[] {
  const dir = join(dataDir, BACKUP_DIR);
  for (const name of backupNames(dataDir)) {
    if (name.endsWith(".partial")) rmSync(join(dir, name), { recursive: true, force: true });
  }
  const doomed = backupsToDelete(listBackups(dataDir), retention);
  for (const name of doomed)
    rmSync(join(dataDir, BACKUP_DIR, name), { recursive: true, force: true });
  return doomed;
}
