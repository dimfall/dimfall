import { statfsSync } from "node:fs";
import { join } from "node:path";
import { and, count, eq, isNotNull, isNull, lt, or, sum } from "drizzle-orm";
import { AVATARS_DIR } from "../account/avatars.ts";
import { BACKUP_DIR, diskBytes } from "../backup/backup.ts";
import { APP_DB, CATALOG_DB, type Databases } from "../db/open.ts";
import { imageCache, jobs } from "../db/schema/catalog.ts";

/** A job that is this late past its time while the loop runs means the loop is behind. */
const OVERDUE_MS = 5 * 60_000;
/** At most this many failing jobs are listed; the count says how many there are. */
const LIST_LIMIT = 50;

/** A database file with its write-ahead log, which holds recent writes until a checkpoint. */
const dbBytes = (dataDir: string, file: string) =>
  diskBytes(join(dataDir, file)) + diskBytes(join(dataDir, `${file}-wal`));

/**
 * The server's health for its admin (engineering §8): version, uptime,
 * storage, the job loop and jobs that fail. Nothing about anyone's history: a job is shown by its
 * kind and error, never by whose it is.
 */
export function createSystem(o: {
  dbs: Databases;
  dataDir: string;
  version: string;
  startedAt: number;
  /** False with `WORKER=off`: the jobs wait until a process with the loop runs. */
  jobLoop: boolean;
  /** Job kinds that reschedule themselves. */
  periodic: (kind: string) => boolean;
  now: () => number;
}) {
  const { dbs, dataDir, now } = o;

  function disk(): { freeBytes: number; totalBytes: number } | null {
    try {
      const s = statfsSync(dataDir);
      return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
    } catch {
      return null;
    }
  }

  function status() {
    const t = now();
    const images =
      dbs.catalogDb
        .select({ bytes: sum(imageCache.bytes) })
        .from(imageCache)
        .get()?.bytes ?? 0;
    const waiting =
      dbs.catalogDb.select({ n: count() }).from(jobs).where(isNull(jobs.failedAt)).get()?.n ?? 0;
    const overdue =
      dbs.catalogDb
        .select({ n: count() })
        .from(jobs)
        .where(and(isNull(jobs.failedAt), lt(jobs.runAt, t - OVERDUE_MS)))
        .get()?.n ?? 0;
    const failingWhere = or(isNotNull(jobs.failedAt), isNotNull(jobs.lastError));
    const failingCount =
      dbs.catalogDb.select({ n: count() }).from(jobs).where(failingWhere).get()?.n ?? 0;
    const failing = dbs.catalogDb
      .select({
        id: jobs.id,
        kind: jobs.kind,
        lastError: jobs.lastError,
        failedAt: jobs.failedAt,
        runAt: jobs.runAt,
        attempts: jobs.attempts,
      })
      .from(jobs)
      .where(failingWhere)
      .orderBy(jobs.id)
      .limit(LIST_LIMIT)
      .all()
      .map((j) => ({
        id: j.id,
        kind: j.kind,
        error: j.lastError ?? "",
        // Stopped for good, or still retrying (a periodic job always tries again at its time).
        stopped: j.failedAt !== null,
        failedAt: j.failedAt,
        nextAt: j.failedAt === null ? j.runAt : null,
        periodic: o.periodic(j.kind),
      }));
    return {
      version: o.version,
      startedAt: o.startedAt,
      uptimeMs: Math.max(0, t - o.startedAt),
      dataDir,
      disk: disk(),
      storage: {
        appDb: dbBytes(dataDir, APP_DB),
        catalogDb: dbBytes(dataDir, CATALOG_DB),
        images: Number(images),
        avatars: diskBytes(join(dataDir, AVATARS_DIR)),
        backups: diskBytes(join(dataDir, BACKUP_DIR)),
      },
      jobs: {
        loop: o.jobLoop,
        waiting,
        // Only meaningful while the loop runs; with it off, everything waits.
        overdue: o.jobLoop ? overdue : 0,
        failingCount,
        failing,
      },
    };
  }

  /** "Retry job": runs a job again now. Returns false when there is no such job to retry. */
  function retry(id: number): boolean {
    const row = dbs.catalogDb.select().from(jobs).where(eq(jobs.id, id)).get();
    if (!row || (row.failedAt === null && row.lastError === null)) return false;
    const t = now();
    // A job that is running right now keeps its lease.
    if (row.lockedUntil !== null && row.lockedUntil > t) return true;
    dbs.catalogDb
      .update(jobs)
      .set({ failedAt: null, attempts: 0, lockedUntil: null, runAt: t })
      .where(eq(jobs.id, id))
      .run();
    return true;
  }

  return { status, retry };
}

export type System = ReturnType<typeof createSystem>;
