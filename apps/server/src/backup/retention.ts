/** Which backups to keep and which to delete, per the retention settings (engineering §2). */

/** Why a backup was made. */
export type BackupKind = "nightly" | "manual" | "pre-update" | "before-restore";

/** A backup folder as listed on disk. */
export interface BackupEntry {
  name: string;
  kind: BackupKind;
  createdAt: number;
}

/** How many backups of each kind to keep. */
export interface Retention {
  nightly: number;
  weekly: number;
  preUpdate: number;
  /** Safety backups the restore command takes of the state it replaces (engineering §2). */
  beforeRestore: number;
  manual: number;
}

/**
 * Engineering §2: 7 nightly, 4 weekly, 3 pre-update and 3 before a restore; manual backups
 * ("Run backup now") keep 3.
 */
export const DEFAULT_RETENTION: Retention = {
  nightly: 7,
  weekly: 4,
  preUpdate: 3,
  manual: 3,
  beforeRestore: 3,
};

/** Monday 00:00 UTC of the week that contains `ms`. */
function weekStart(ms: number): number {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}

/**
 * Which backups to delete. Kept: the newest `nightly` nightly backups; then, going further back,
 * the newest nightly backup of each of the next `weekly` weeks not yet covered; and the newest
 * `preUpdate` pre-update, `manual` manual and `beforeRestore` safety backups, each counted on
 * their own.
 */
export function backupsToDelete(
  entries: BackupEntry[],
  r: Retention = DEFAULT_RETENTION,
): string[] {
  const newestFirst = [...entries].sort((a, b) => b.createdAt - a.createdAt);
  const ofKind = (k: BackupKind) => newestFirst.filter((e) => e.kind === k);
  const nightly = ofKind("nightly");
  const recent = nightly.slice(0, r.nightly);
  const keep = new Set<string>(recent.map((e) => e.name));
  const covered = new Set(recent.map((e) => weekStart(e.createdAt)));
  let weekly = 0;
  for (const e of nightly.slice(r.nightly)) {
    if (weekly >= r.weekly) break;
    const w = weekStart(e.createdAt);
    if (covered.has(w)) continue;
    covered.add(w);
    keep.add(e.name);
    weekly++;
  }
  for (const e of ofKind("pre-update").slice(0, r.preUpdate)) keep.add(e.name);
  for (const e of ofKind("manual").slice(0, r.manual)) keep.add(e.name);
  for (const e of ofKind("before-restore").slice(0, r.beforeRestore)) keep.add(e.name);
  return newestFirst.filter((e) => !keep.has(e.name)).map((e) => e.name);
}

/** The next 03:00 server-local time after `now`; the default nightly backup time. */
export function nextNightly(now: number, hour = 3): number {
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}
