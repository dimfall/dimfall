import { and, asc, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { jobs } from "../db/schema/catalog.ts";

/**
 * Thrown by a handler that must wait for something outside its control (a server busy importing):
 * the job runs again after `delayMs`, and the wait does not use up an attempt.
 */
export class RescheduleJob extends Error {
  readonly delayMs: number;
  constructor(message: string, delayMs: number) {
    super(message);
    this.name = "RescheduleJob";
    this.delayMs = delayMs;
  }
}

/** A row of the jobs table. */
export type Job = typeof jobs.$inferSelect;
/** Runs one job; throwing counts as a failed attempt. */
export type JobHandler = (job: Job) => Promise<void> | void;

/** How a job kind is run. */
export interface HandlerOptions {
  /**
   * Makes the job periodic: after a run, successful or out of attempts, the row moves to
   * `next(now)` instead of being removed or marked failed. A periodic job never stops for good.
   */
  next?: (now: number) => number;
}

/** When and how a new job runs. */
export interface EnqueueOptions {
  runAt?: number;
  user?: string;
  /** At most one job per key. Enqueueing an existing key is a no-op. */
  key?: string;
  /** With `key`: a row with that key that failed for good is replaced instead of kept. */
  replaceFailed?: boolean;
}

/** The database, clock and logging the queue uses. */
export interface QueueOptions {
  now?: () => number;
  /** How long a claimed job stays locked before another claim may take it. */
  leaseMs?: number;
  maxAttempts?: number;
  /** Errors of the loop itself (e.g. a full disk); the loop keeps polling. */
  onError?: (e: unknown) => void;
}

const MINUTE = 60_000;

/** Retry delay: 30 s, 1 min, 2 min, … capped at 1 h. */
export function backoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 60 * MINUTE);
}

/**
 * The job queue of ADR 0003: rows in `catalog.db`, one process, one job at a time. Periodic jobs
 * are rows that reschedule themselves.
 */
export function createQueue(db: NodeSQLiteDatabase, opts: QueueOptions = {}) {
  const now = opts.now ?? Date.now;
  const leaseMs = opts.leaseMs ?? 10 * MINUTE;
  const maxAttempts = opts.maxAttempts ?? 5;
  const onError = opts.onError ?? ((e: unknown) => console.error("Job loop error:", e));
  const handlers = new Map<string, { run: JobHandler } & HandlerOptions>();

  function enqueue(kind: string, payload?: unknown, o: EnqueueOptions = {}) {
    // A keyed job that failed for good would hold its key for ever: a new one replaces it.
    if (o.key && o.replaceFailed) {
      db.delete(jobs)
        .where(and(eq(jobs.key, o.key), isNotNull(jobs.failedAt)))
        .run();
    }
    db.insert(jobs)
      .values({ kind, payload: payload ?? null, runAt: o.runAt ?? now(), user: o.user, key: o.key })
      .onConflictDoNothing({ target: jobs.key })
      .run();
  }

  /** Takes the next due job and increments its attempts before it runs. */
  function claim(): Job | undefined {
    const t = now();
    const next = db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          isNull(jobs.failedAt),
          lte(jobs.runAt, t),
          or(isNull(jobs.lockedUntil), lte(jobs.lockedUntil, t)),
        ),
      )
      .orderBy(asc(jobs.runAt), asc(jobs.id))
      .limit(1)
      .get();
    if (!next) return undefined;
    return db
      .update(jobs)
      .set({ lockedUntil: t + leaseMs, attempts: sql`${jobs.attempts} + 1` })
      .where(eq(jobs.id, next.id))
      .returning()
      .get();
  }

  function reschedule(job: Job, runAt: number, lastError: string | null) {
    db.update(jobs)
      .set({ runAt, attempts: 0, lockedUntil: null, lastError })
      .where(eq(jobs.id, job.id))
      .run();
  }

  function fail(job: Job, message: string) {
    const periodic = handlers.get(job.kind)?.next;
    if (job.attempts >= maxAttempts) {
      if (periodic) return reschedule(job, periodic(now()), message);
      db.update(jobs)
        .set({ lockedUntil: null, lastError: message, failedAt: now() })
        .where(eq(jobs.id, job.id))
        .run();
      return;
    }
    db.update(jobs)
      .set({ lockedUntil: null, lastError: message, runAt: now() + backoffMs(job.attempts) })
      .where(eq(jobs.id, job.id))
      .run();
  }

  /** Runs at most one due job. Returns false when nothing was due. */
  async function runOne(): Promise<boolean> {
    const job = claim();
    if (!job) return false;
    // A job past its attempts here never reached its catch: it crashed the process or hung
    // beyond its lease. Do not run it again.
    if (job.attempts > maxAttempts) {
      fail({ ...job, attempts: maxAttempts }, job.lastError ?? "Crashed or timed out");
      return true;
    }
    const handler = handlers.get(job.kind);
    try {
      if (!handler) throw new Error(`No handler for job kind "${job.kind}"`);
      await handler.run(job);
      if (handler.next) reschedule(job, handler.next(now()), null);
      else db.delete(jobs).where(eq(jobs.id, job.id)).run();
    } catch (e) {
      if (e instanceof RescheduleJob) reschedule(job, now() + e.delayMs, e.message);
      else fail(job, e instanceof Error ? e.message : String(e));
    }
    return true;
  }

  return {
    register(kind: string, run: JobHandler, o: HandlerOptions = {}) {
      handlers.set(kind, { run, ...o });
    },
    enqueue,
    runOne,
    /** Whether jobs of this kind reschedule themselves (the System page says so). */
    isPeriodic: (kind: string) => Boolean(handlers.get(kind)?.next),
    /** Polls for due jobs until the returned stop function is called. */
    start(intervalMs = 1000) {
      let stopped = false;
      let current: Promise<unknown> = Promise.resolve();
      let timer: NodeJS.Timeout | undefined;
      const loop = async () => {
        try {
          while (!stopped && (await runOne())) {
            // Yield between jobs so HTTP requests are served (spike S4).
            await new Promise((r) => setImmediate(r));
          }
        } catch (e) {
          onError(e);
        }
        if (!stopped) timer = setTimeout(() => (current = loop()), intervalMs);
      };
      current = loop();
      return async () => {
        stopped = true;
        clearTimeout(timer);
        await current;
      };
    },
  };
}

export type Queue = ReturnType<typeof createQueue>;
