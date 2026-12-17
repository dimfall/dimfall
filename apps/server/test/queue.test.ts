import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { beforeEach, describe, expect, test } from "vitest";
import { openDatabases } from "../src/db/open.ts";
import { jobs } from "../src/db/schema/catalog.ts";
import { backoffMs, createQueue, RescheduleJob } from "../src/jobs/queue.ts";
import { tempDir } from "./helpers.ts";

let clock = 0;
const now = () => clock;

function setup() {
  const dbs = openDatabases(tempDir());
  migrate(dbs.catalogDb, { migrationsFolder: "migrations/catalog" });
  return { dbs, q: createQueue(dbs.catalogDb, { now, maxAttempts: 3, leaseMs: 1000 }) };
}

beforeEach(() => {
  clock = 1_000_000;
});

describe("job queue", () => {
  test("runs due jobs in order and removes them", async () => {
    const { dbs, q } = setup();
    const seen: string[] = [];
    q.register("t", (job) => {
      seen.push(String(job.payload));
    });
    q.enqueue("t", "b", { runAt: clock - 1 });
    q.enqueue("t", "a", { runAt: clock - 2 });
    q.enqueue("t", "later", { runAt: clock + 10 });
    while (await q.runOne()) {}
    expect(seen).toEqual(["a", "b"]);
    expect(dbs.catalogDb.select().from(jobs).all()).toHaveLength(1);
    dbs.close();
  });

  test("a job that asks to wait comes back later without using an attempt", async () => {
    const { dbs, q } = setup();
    let runs = 0;
    q.register("t", () => {
      runs += 1;
      if (runs <= 5) throw new RescheduleJob("busy", 30_000);
    });
    q.enqueue("t", null, { runAt: clock - 1 });
    for (let i = 0; i < 5; i++) {
      await q.runOne();
      clock += 30_000;
    }
    const row = dbs.catalogDb.select().from(jobs).get();
    expect(row).toMatchObject({ attempts: 0, failedAt: null, lastError: "busy" });
    await q.runOne();
    expect(dbs.catalogDb.select().from(jobs).all()).toEqual([]);
  });

  test("a key allows only one job", () => {
    const { dbs, q } = setup();
    q.enqueue("p", null, { key: "nightly" });
    q.enqueue("p", null, { key: "nightly" });
    expect(dbs.catalogDb.select().from(jobs).all()).toHaveLength(1);
    dbs.close();
  });

  test("periodic jobs reschedule themselves", async () => {
    const { dbs, q } = setup();
    q.register("p", () => {}, { next: (t) => t + 500 });
    q.enqueue("p", null, { key: "p" });
    expect(await q.runOne()).toBe(true);
    expect(await q.runOne()).toBe(false);
    clock += 500;
    expect(await q.runOne()).toBe(true);
    expect(dbs.catalogDb.select().from(jobs).all()[0]?.attempts).toBe(0);
    dbs.close();
  });

  test("failures retry with backoff, then stop after maxAttempts", async () => {
    const { dbs, q } = setup();
    q.register("f", () => {
      throw new Error("boom");
    });
    q.enqueue("f");
    for (let i = 1; i <= 3; i++) {
      expect(await q.runOne()).toBe(true);
      expect(await q.runOne()).toBe(false);
      clock += backoffMs(i);
    }
    expect(await q.runOne()).toBe(false);
    const row = dbs.catalogDb.select().from(jobs).all()[0];
    expect(row).toMatchObject({ attempts: 3, lastError: "boom" });
    expect(row?.failedAt).not.toBeNull();
    dbs.close();
  });

  test("a periodic job that runs out of attempts moves to its next run instead of stopping", async () => {
    const { dbs, q } = setup();
    q.register(
      "p",
      () => {
        throw new Error("disk full");
      },
      { next: (t) => t + 86_400_000 },
    );
    q.enqueue("p", null, { key: "p" });
    for (let i = 1; i <= 3; i++) {
      await q.runOne();
      clock += backoffMs(i);
    }
    const row = dbs.catalogDb.select().from(jobs).all()[0];
    expect(row).toMatchObject({ attempts: 0, lastError: "disk full", failedAt: null });
    expect(row?.runAt).toBeGreaterThan(clock);
    dbs.close();
  });

  test("a job that keeps crashing the process is not run again", async () => {
    const { dbs, q } = setup();
    let runs = 0;
    q.register("crash", () => {
      runs++;
    });
    q.enqueue("crash");
    // Simulate three claims whose process died before the handler finished.
    dbs.catalogDb.update(jobs).set({ attempts: 3 }).run();
    expect(await q.runOne()).toBe(true);
    expect(runs).toBe(0);
    expect(dbs.catalogDb.select().from(jobs).all()[0]?.failedAt).not.toBeNull();
    dbs.close();
  });

  test("a job whose lease ran out is claimed again", async () => {
    const { dbs, q } = setup();
    const seen: number[] = [];
    q.register("t", (job) => {
      seen.push(job.attempts);
    });
    q.enqueue("t");
    dbs.catalogDb
      .update(jobs)
      .set({ lockedUntil: clock + 1000, attempts: 1 })
      .run();
    expect(await q.runOne()).toBe(false);
    clock += 1000;
    expect(await q.runOne()).toBe(true);
    expect(seen).toEqual([2]);
    dbs.close();
  });

  test("an error in the loop itself is reported and polling goes on", async () => {
    const { dbs } = setup();
    const errors: unknown[] = [];
    const q2 = createQueue(dbs.catalogDb, { now, onError: (e) => errors.push(e) });
    dbs.catalog.exec("DROP TABLE jobs");
    const stop = q2.start(5);
    await new Promise((r) => setTimeout(r, 30));
    await stop();
    expect(errors.length).toBeGreaterThan(1);
    dbs.close();
  });

  test("unknown job kinds fail instead of disappearing", async () => {
    const { dbs, q } = setup();
    q.enqueue("nobody");
    await q.runOne();
    expect(dbs.catalogDb.select().from(jobs).all()[0]?.lastError).toMatch(/No handler/);
    dbs.close();
  });

  test("a claimed job is not claimed again while its lease runs", async () => {
    const { dbs, q } = setup();
    let release = () => {};
    q.register("slow", () => new Promise<void>((r) => (release = r)));
    q.enqueue("slow");
    const first = q.runOne();
    expect(await q.runOne()).toBe(false);
    release();
    await first;
    dbs.close();
  });

  test("a keyed job that failed for good can be replaced, a pending one is kept", async () => {
    const { dbs, q } = setup();
    const seen: string[] = [];
    q.register("t", (job) => {
      seen.push(String(job.payload));
      if (job.payload === "bad") throw new Error("no");
    });
    q.enqueue("t", "bad", { key: "k", runAt: clock });
    for (let i = 0; i < 3; i++) {
      clock += 60 * 60_000;
      await q.runOne();
    }
    // Failed for good: without the option the key stays taken.
    q.enqueue("t", "plain", { key: "k", runAt: clock });
    expect(await q.runOne()).toBe(false);
    q.enqueue("t", "good", { key: "k", runAt: clock, replaceFailed: true });
    expect(await q.runOne()).toBe(true);
    expect(seen.at(-1)).toBe("good");
    // A pending one is not replaced: the newer enqueue merges into it.
    q.enqueue("t", "first", { key: "p", runAt: clock + 10 });
    q.enqueue("t", "second", { key: "p", runAt: clock + 10, replaceFailed: true });
    clock += 20;
    await q.runOne();
    expect(seen.at(-1)).toBe("first");
    expect(dbs.catalogDb.select().from(jobs).all()).toHaveLength(0);
  });

  test("backoff grows and is capped at one hour", () => {
    expect(backoffMs(1)).toBe(30_000);
    expect(backoffMs(2)).toBe(60_000);
    expect(backoffMs(20)).toBe(3_600_000);
  });
});
