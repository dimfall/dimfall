import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Databases } from "../db/open.ts";
import { jobs } from "../db/schema/catalog.ts";
import { getSetting, setSetting } from "../settings.ts";
import {
  BACKUP_DIR,
  type BackupStep,
  diskBytes,
  listBackups,
  pruneBackups,
  runBackup,
} from "./backup.ts";
import { type BackupKind, DEFAULT_RETENTION, nextNightly, type Retention } from "./retention.ts";

/**
 * Backups as the admin sees them (engineering §2): the schedule and retention stored as an
 * instance setting, "Run backup now", one backup at a time, and the result of the last one.
 * The pre-update backups keep their own fixed "last three"; the admin does not change it.
 */

/** The job kind of the scheduled backup. */
export const NIGHTLY_JOB = "backup.nightly";
const SETTINGS_KEY = "backups";
const LAST_KEY = "backupLast";

/** The backup schedule and retention an admin can set. */
export const backupSettingsSchema = z.object({
  /** Server-local hour of the scheduled backup. */
  hour: z.number().int().min(0).max(23),
  nightly: z.number().int().min(1).max(30),
  weekly: z.number().int().min(0).max(12),
  manual: z.number().int().min(1).max(10),
});
export type BackupSettings = z.infer<typeof backupSettingsSchema>;

/** The backup settings before an admin changes them. */
export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  hour: 3,
  nightly: DEFAULT_RETENTION.nightly,
  weekly: DEFAULT_RETENTION.weekly,
  manual: DEFAULT_RETENTION.manual,
};

/** The result of the most recent backup. */
export interface LastBackup {
  kind: BackupKind;
  /** When it finished (or failed). */
  at: number;
  ok: boolean;
  /** The backup's folder name when it worked. */
  name: string | null;
  error: string | null;
  durationMs: number;
}

/** A backup in progress. */
export interface RunningBackup {
  kind: BackupKind;
  step: BackupStep;
  startedAt: number;
}

/** A backup is already running. */
export class BackupBusy extends Error {
  constructor() {
    super("A backup is already running");
  }
}

/** The stored settings, or the defaults; a broken stored value never stops a backup. */
export function readBackupSettings(dbs: Databases): BackupSettings {
  const parsed = backupSettingsSchema.safeParse({
    ...DEFAULT_BACKUP_SETTINGS,
    ...(getSetting<Partial<BackupSettings>>(dbs.appDb, SETTINGS_KEY) ?? {}),
  });
  return parsed.success ? parsed.data : DEFAULT_BACKUP_SETTINGS;
}

/** The retention counts that go with the settings. */
export function retentionOf(s: BackupSettings): Retention {
  return {
    nightly: s.nightly,
    weekly: s.weekly,
    manual: s.manual,
    preUpdate: DEFAULT_RETENTION.preUpdate,
    beforeRestore: DEFAULT_RETENTION.beforeRestore,
  };
}

/**
 * The retention to prune with before the migrations have run: the stored one when it can be
 * read, and otherwise only the pre-update rule, so a backup the admin chose to keep is never
 * removed because the settings table was not there yet.
 */
export function safeRetention(dbs: Databases): Retention {
  try {
    return retentionOf(readBackupSettings(dbs));
  } catch {
    return {
      nightly: Number.POSITIVE_INFINITY,
      weekly: Number.POSITIVE_INFINITY,
      manual: Number.POSITIVE_INFINITY,
      preUpdate: DEFAULT_RETENTION.preUpdate,
      beforeRestore: DEFAULT_RETENTION.beforeRestore,
    };
  }
}

export function createBackups(o: {
  dbs: Databases;
  dataDir: string;
  now: () => number;
  log?: (line: string) => void;
}) {
  const { dbs, dataDir, now } = o;
  let running: (RunningBackup & { done: Promise<unknown> }) | null = null;

  const settings = () => readBackupSettings(dbs);
  const last = () => getSetting<LastBackup>(dbs.appDb, LAST_KEY) ?? null;

  function begin(kind: BackupKind): Promise<string> {
    const startedAt = now();
    const state: RunningBackup = { kind, step: "app", startedAt };
    const done = (async () => {
      try {
        const name = await runBackup(dbs, dataDir, kind, startedAt, (step) => {
          state.step = step;
        });
        pruneBackups(dataDir, retentionOf(settings()));
        setSetting(dbs.appDb, LAST_KEY, {
          kind,
          at: now(),
          ok: true,
          name,
          error: null,
          durationMs: now() - startedAt,
        } satisfies LastBackup);
        return name;
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        try {
          setSetting(dbs.appDb, LAST_KEY, {
            kind,
            at: now(),
            ok: false,
            name: null,
            error,
            durationMs: now() - startedAt,
          } satisfies LastBackup);
        } catch {
          // The database itself is the problem; the job keeps the error.
        }
        o.log?.(`Backup (${kind}) failed: ${error}`);
        throw e;
      } finally {
        running = null;
      }
    })();
    running = Object.assign(state, { done });
    return done;
  }

  /** The next time the scheduled backup runs, from the job row. */
  function nextAt(): number | null {
    const row = dbs.catalogDb
      .select({ runAt: jobs.runAt })
      .from(jobs)
      .where(eq(jobs.key, NIGHTLY_JOB))
      .get();
    return row?.runAt ?? null;
  }

  return {
    settings,
    /** When the scheduled backup runs after `t`, at the stored hour. */
    nextScheduled: (t: number) => nextNightly(t, settings().hour),
    configure(patch: Partial<BackupSettings>): BackupSettings {
      const before = settings();
      const after = backupSettingsSchema.parse({ ...before, ...patch });
      setSetting(dbs.appDb, SETTINGS_KEY, after, now());
      if (after.hour !== before.hour) {
        // Move the waiting job to the new time; a run in progress reschedules itself after.
        dbs.catalogDb
          .update(jobs)
          .set({ runAt: nextNightly(now(), after.hour) })
          .where(and(eq(jobs.key, NIGHTLY_JOB), isNull(jobs.lockedUntil)))
          .run();
      }
      // Fewer to keep takes effect now, not only after the next backup.
      if (!running) pruneBackups(dataDir, retentionOf(after));
      return after;
    },
    list() {
      return listBackups(dataDir)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((b) => ({ ...b, bytes: diskBytes(join(dataDir, BACKUP_DIR, b.name)) }));
    },
    status() {
      const r = running;
      return {
        running: r ? { kind: r.kind, step: r.step, startedAt: r.startedAt } : null,
        last: last(),
        nextAt: nextAt(),
      };
    },
    /** "Run backup now": starts in the background; refuses while another backup runs. */
    startManual() {
      if (running) throw new BackupBusy();
      begin("manual").catch(() => {});
    },
    /**
     * For the scheduled job: waits for a backup that is already running (a manual one), then
     * makes its own. A failure is thrown, so the job keeps the error.
     */
    async run(kind: BackupKind): Promise<string> {
      while (running) await running.done.catch(() => {});
      return begin(kind);
    },
    /** Resolves when no backup is running (tests, shutdown). */
    async idle() {
      while (running) await running.done.catch(() => {});
    },
  };
}

export type Backups = ReturnType<typeof createBackups>;
