import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { listBackups } from "../src/backup/backup.ts";
import { nextNightly } from "../src/backup/retention.ts";
import { NIGHTLY_JOB } from "../src/backup/service.ts";
import { ConfigError, loadConfig } from "../src/config.ts";
import { jobs } from "../src/db/schema/catalog.ts";
import { boot as bootPublic } from "./public-instance.ts";
import { boot } from "./tracking-app.ts";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 10, 27, 12);

const nightlyRow = (t: Awaited<ReturnType<typeof boot>>) =>
  t.core.dbs.catalogDb.select().from(jobs).where(eq(jobs.key, NIGHTLY_JOB)).get();

describe("WORKER", () => {
  test("takes only `off`; `only` stops the server with a clear message", () => {
    expect(loadConfig({ WORKER: "off" }).WORKER).toBe("off");
    expect(loadConfig({}).WORKER).toBeUndefined();
    expect(() => loadConfig({ WORKER: "only" })).toThrow(ConfigError);
    expect(() => loadConfig({ WORKER: "only" })).toThrow(/WORKER/);
  });
});

describe("the System page", () => {
  test("is for admins: version, uptime, storage and the paused job loop", async () => {
    const t = await boot(START, { updates: { version: "1.2.3" } });
    const member = await t.addFriend("sam");
    expect((await member.get("/instance/system")).status).toBe(403);
    t.tick(90_000);
    const s = await t.me.get("/instance/system");
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({
      version: "1.2.3",
      uptimeMs: 90_000,
      dataDir: t.dataDir,
      jobs: { loop: false, overdue: 0, failingCount: 0, failing: [] },
    });
    expect(s.body.storage.appDb).toBeGreaterThan(0);
    expect(s.body.storage.catalogDb).toBeGreaterThan(0);
    expect(s.body.jobs.waiting).toBeGreaterThan(0);
    await t.core.stop();
  });

  test("lists a failing job by kind and error, never by whose it is, and retries it", async () => {
    const t = await boot(START);
    t.core.dbs.catalogDb
      .insert(jobs)
      .values({
        kind: "import.run",
        user: "someone",
        runAt: START - HOUR,
        attempts: 5,
        lastError: "Out of disk",
        failedAt: START - HOUR,
      })
      .run();
    const s = (await t.me.get("/instance/system")).body;
    expect(s.jobs.failingCount).toBe(1);
    const [job] = s.jobs.failing;
    expect(job).toMatchObject({ kind: "import.run", error: "Out of disk", stopped: true });
    expect(JSON.stringify(job)).not.toContain("someone");

    expect((await t.me.post(`/instance/jobs/${job.id}/retry`, {})).status).toBe(204);
    const row = t.core.dbs.catalogDb.select().from(jobs).where(eq(jobs.id, job.id)).get();
    expect(row).toMatchObject({ failedAt: null, attempts: 0, runAt: START });
    // A healthy job, or none at all, has nothing to retry.
    expect((await t.me.post(`/instance/jobs/${nightlyRow(t)?.id}/retry`, {})).status).toBe(404);
    expect((await t.me.post("/instance/jobs/999999/retry", {})).status).toBe(404);
    await t.core.stop();
  });
});

describe("backups on the System page", () => {
  test("start with the defaults of engineering §2 and are admin only", async () => {
    const t = await boot(START);
    const member = await t.addFriend("sam");
    expect((await member.get("/instance/backups")).status).toBe(403);
    expect((await member.post("/instance/backups", {})).status).toBe(403);
    const b = (await t.me.get("/instance/backups")).body;
    expect(b).toMatchObject({
      settings: { hour: 3, nightly: 7, weekly: 4, manual: 3 },
      preUpdateKept: 3,
      running: null,
      last: null,
      backups: [],
      nextAt: nextNightly(START, 3),
    });
    expect(typeof b.timeZone).toBe("string");
    await t.core.stop();
  });

  test("Run backup now runs in the background, one at a time, and records the result", async () => {
    const t = await boot(START);
    const started = await t.me.post("/instance/backups", {});
    expect(started.status).toBe(202);
    expect(started.body.running).toMatchObject({ kind: "manual", startedAt: START });
    const again = await t.me.post("/instance/backups", {});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("backup_running");
    await t.core.backups.idle();
    const b = (await t.me.get("/instance/backups")).body;
    expect(b.running).toBeNull();
    expect(b.last).toMatchObject({ kind: "manual", ok: true, error: null });
    expect(b.backups).toHaveLength(1);
    expect(b.backups[0]).toMatchObject({ kind: "manual", createdAt: START, name: b.last.name });
    expect(b.backups[0].bytes).toBeGreaterThan(0);
    await t.core.stop();
  });

  test("a failed backup keeps its error for the page", async () => {
    const t = await boot(START);
    // A file where the backups folder should be: the copy cannot be written.
    writeFileSync(join(t.dataDir, "backups"), "not a folder");
    expect((await t.me.post("/instance/backups", {})).status).toBe(202);
    await t.core.backups.idle();
    const b = (await t.me.get("/instance/backups")).body;
    expect(b.last).toMatchObject({ kind: "manual", ok: false, name: null });
    expect(b.last.error).toBeTruthy();
    await t.core.stop();
  });

  test("settings are validated, stored, and fewer to keep prunes at once", async () => {
    const t = await boot(START);
    for (const bad of [
      { hour: 24 },
      { nightly: 0 },
      { weekly: 13 },
      { manual: 11 },
      { hour: 1.5 },
    ]) {
      expect((await t.me.patch("/instance/backups", bad)).status).toBe(422);
    }
    for (let i = 0; i < 3; i++) {
      await t.me.post("/instance/backups", {});
      await t.core.backups.idle();
      t.tick(60_000);
    }
    expect((await t.me.get("/instance/backups")).body.backups).toHaveLength(3);
    const r = await t.me.patch("/instance/backups", { manual: 1, nightly: 14 });
    expect(r.status).toBe(200);
    expect(r.body.settings).toEqual({ hour: 3, nightly: 14, weekly: 4, manual: 1 });
    expect(r.body.backups).toHaveLength(1);
    // The newest one stays.
    expect(r.body.backups[0].createdAt).toBe(START + 2 * 60_000);
    await t.core.stop();
  });

  test("the pre-update backups keep their own last three, whatever the settings", async () => {
    const t = await boot(START);
    const dir = join(t.dataDir, "backups");
    for (let i = 1; i <= 5; i++) {
      mkdirSync(join(dir, `2026010${i}T000000000Z-pre-update`), { recursive: true });
    }
    await t.me.patch("/instance/backups", { manual: 1 });
    await t.me.post("/instance/backups", {});
    await t.core.backups.idle();
    const kinds = listBackups(t.dataDir).map((b) => b.kind);
    expect(kinds.filter((k) => k === "pre-update")).toHaveLength(3);
    expect(kinds.filter((k) => k === "manual")).toHaveLength(1);
    expect(readdirSync(dir)).toContain("20260105T000000000Z-pre-update");
    await t.core.stop();
  });

  test("the scheduled backup moves to the chosen hour and keeps it", async () => {
    const t = await boot(START);
    expect(nightlyRow(t)?.runAt).toBe(nextNightly(START, 3));
    const r = await t.me.patch("/instance/backups", { hour: 22 });
    expect(r.body.nextAt).toBe(nextNightly(START, 22));
    expect(nightlyRow(t)?.runAt).toBe(nextNightly(START, 22));
    // At that time the job makes a scheduled backup and plans the next one for the same hour.
    const at = nextNightly(START, 22);
    t.tick(at - START);
    // Other periodic jobs are due too; run them until the backup job has had its turn.
    for (let i = 0; i < 50 && nightlyRow(t)?.runAt === at; i++) await t.core.queue.runOne();
    const b = (await t.me.get("/instance/backups")).body;
    expect(b.backups.map((x: { kind: string }) => x.kind)).toEqual(["nightly"]);
    expect(b.last).toMatchObject({ kind: "nightly", ok: true });
    expect(nightlyRow(t)?.runAt).toBe(nextNightly(at, 22));
    await t.core.stop();
  });
});

describe("on a public instance", () => {
  test("the operator sees service health, but no backups: the operator runs them", async () => {
    const h = await bootPublic();
    const auth = await h.operatorAuth();
    expect((await h.call("GET", "/api/v1/instance/system", undefined, auth)).status).toBe(200);
    expect((await h.call("GET", "/api/v1/instance/backups", undefined, auth)).status).toBe(404);
    expect((await h.call("POST", "/api/v1/instance/backups", {}, auth)).status).toBe(404);
    await h.core.stop();
  });
});
