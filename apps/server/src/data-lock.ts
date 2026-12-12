import {
  closeSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

/**
 * `DATA_DIR/dimfall.lock` (engineering §2): who is using the data folder right now, the server or
 * a restore. The holder touches the file every HEARTBEAT_MS. A lock counts as live while its
 * heartbeat is fresh, unless it was written on this machine by a process that no longer exists,
 * so a crashed server never blocks anything for long: on the same machine not at all, from
 * another container after STALE_MS.
 */
export const LOCK_FILE = "dimfall.lock";
/** How often the holder touches the lock. */
export const HEARTBEAT_MS = 10_000;
/** How old a heartbeat can be before the lock no longer counts. */
export const STALE_MS = 30_000;

/** What the lock file holds. */
export interface LockInfo {
  pid: number;
  host: string;
  kind: "server" | "restore";
  startedAt: number;
}

/** A restore is running, so the server must not start. */
export class RestoreRunningError extends Error {
  constructor(dataDir: string) {
    super(
      `A restore is running on ${dataDir}. Start the server again when it has finished ` +
        `(or, if it was interrupted, after ${STALE_MS / 1000} seconds).`,
    );
  }
}

/** Whether a process with this ID exists here; EPERM means it exists under another user. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The lock in the folder and when it was last touched, or null; an unreadable one counts as none. */
export function readLock(dataDir: string): { info: LockInfo; touchedAt: number } | null {
  const path = join(dataDir, LOCK_FILE);
  try {
    const info = JSON.parse(readFileSync(path, "utf8")) as LockInfo;
    if (typeof info?.pid !== "number" || typeof info.host !== "string") return null;
    return { info, touchedAt: statSync(path).mtimeMs };
  } catch {
    return null;
  }
}

/** True while the lock's holder is still alive. */
export function lockIsLive(
  lock: { info: LockInfo; touchedAt: number },
  o: { now?: number; host?: string; isAlive?: (pid: number) => boolean } = {},
): boolean {
  const now = o.now ?? Date.now();
  if (now - lock.touchedAt > STALE_MS) return false;
  if (lock.info.host === (o.host ?? hostname())) {
    // Our own process ID from an earlier life (a restarted container is PID 1 again) is stale.
    if (lock.info.pid === process.pid) return false;
    return (o.isAlive ?? pidAlive)(lock.info.pid);
  }
  return true;
}

/** A lock this process holds. */
export interface HeldLock {
  info: LockInfo;
  /** Whether the file still holds this lock (another process did not take it over). */
  stillOurs(): boolean;
  release(): void;
}

function hold(dataDir: string, info: LockInfo): HeldLock {
  const path = join(dataDir, LOCK_FILE);
  const timer = setInterval(() => {
    try {
      const t = new Date();
      utimesSync(path, t, t);
    } catch {
      // Gone: release() or someone removed it; nothing to keep fresh.
    }
  }, HEARTBEAT_MS);
  timer.unref();
  const stillOurs = () => {
    const now = readLock(dataDir)?.info;
    return (
      !!now && now.pid === info.pid && now.host === info.host && now.startedAt === info.startedAt
    );
  };
  return {
    info,
    stillOurs,
    release() {
      clearInterval(timer);
      if (stillOurs()) rmSync(path, { force: true });
    },
  };
}

/**
 * Another live server's lock, left as it is. When that lock goes stale (its server stopped or
 * crashed while this one runs on), this process writes its own and keeps it fresh from then on.
 */
function borrowed(dataDir: string): HeldLock {
  const path = join(dataDir, LOCK_FILE);
  let own: HeldLock | null = null;
  const timer = setInterval(() => {
    const now = readLock(dataDir);
    if (now && lockIsLive(now)) return;
    clearInterval(timer);
    try {
      const info = newInfo("server");
      writeFileSync(path, JSON.stringify(info), { mode: 0o600 });
      own = hold(dataDir, info);
    } catch {
      // The data folder is gone or read-only: nothing to hold.
    }
  }, HEARTBEAT_MS);
  timer.unref();
  return {
    get info() {
      return own?.info ?? readLock(dataDir)?.info ?? newInfo("server");
    },
    stillOurs: () => own?.stillOurs() ?? false,
    release() {
      clearInterval(timer);
      own?.release();
    },
  };
}

function newInfo(kind: LockInfo["kind"]): LockInfo {
  return { pid: process.pid, host: hostname(), kind, startedAt: Date.now() };
}

/**
 * The server's lock. It refuses only a live restore. A live lock of a server that is running is
 * left alone: a command started beside it (`reset-admin`, `rebuild-derived`) opens the databases
 * too, but must not take the running server's lock and remove it when it is done, or a restore
 * would no longer see that server. A stale lock is taken over.
 */
export function acquireServerLock(dataDir: string): HeldLock {
  const existing = readLock(dataDir);
  if (existing && lockIsLive(existing)) {
    if (existing.info.kind === "restore") throw new RestoreRunningError(dataDir);
    return borrowed(dataDir);
  }
  const info = newInfo("server");
  const fd = openSync(join(dataDir, LOCK_FILE), "w", 0o600);
  try {
    writeSync(fd, JSON.stringify(info));
  } finally {
    closeSync(fd);
  }
  return hold(dataDir, info);
}

/**
 * A restore's lock, or `busy` when a live lock (a running server or another restore) is in the
 * way. `stale` is a dead holder's lock that was cleared.
 */
export function acquireRestoreLock(
  dataDir: string,
): { held: HeldLock; stale: LockInfo | null } | { busy: LockInfo } {
  const path = join(dataDir, LOCK_FILE);
  const existing = readLock(dataDir);
  if (existing && lockIsLive(existing)) return { busy: existing.info };
  if (existing) rmSync(path, { force: true });
  const info = newInfo("restore");
  let fd: number;
  try {
    // Exclusive create: a server that started in the meantime wins.
    fd = openSync(path, "wx", 0o600);
  } catch {
    const now = readLock(dataDir);
    return { busy: now?.info ?? info };
  }
  try {
    writeSync(fd, JSON.stringify(info));
  } finally {
    closeSync(fd);
  }
  const held = hold(dataDir, info);
  return { held, stale: existing?.info ?? null };
}
