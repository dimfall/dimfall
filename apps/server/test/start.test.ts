import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { listBackups, runBackup } from "../src/backup/backup.ts";
import { loadConfig } from "../src/config.ts";
import { findMigrationsDir, start } from "../src/main.ts";
import { MissingSecretKeyError } from "../src/secret-key.ts";
import { publicUrl, setSetting, trustedProxies } from "../src/settings.ts";
import { tempDir } from "./helpers.ts";

const cfg = (dir: string, env: Record<string, string> = {}) =>
  loadConfig({ DATA_DIR: dir, WORKER: "off", ...env });

test("a fresh start creates both databases and the key, migrates, and makes no backup", async () => {
  const dir = tempDir();
  const app = await start(cfg(dir));
  expect(app.applied.length).toBeGreaterThan(0);
  for (const f of ["app.db", "catalog.db", "secret.key"])
    expect(existsSync(join(dir, f))).toBe(true);
  expect(listBackups(dir)).toEqual([]);
  // catalog.db is attached to app.db for joins; the nightly backup job is scheduled.
  expect(app.dbs.app.prepare("SELECT kind FROM catalog.jobs ORDER BY kind").all()).toEqual([
    { kind: "accounts.erase-due" },
    { kind: "accounts.purge-unconfirmed" },
    { kind: "airtimes.refresh" },
    { kind: "arr.available" },
    { kind: "backup.nightly" },
    { kind: "catalog.changes" },
    { kind: "catalog.refresh" },
    { kind: "comments.sweep" },
    { kind: "media.catalog" },
    { kind: "media.news" },
    { kind: "media.poll" },
    { kind: "notifications.run" },
    { kind: "notifications.year-review" },
    { kind: "people.follows" },
    { kind: "ratings.refresh" },
    { kind: "tracking.sweep" },
    { kind: "updates.check" },
  ]);
  await app.stop();

  const again = await start(cfg(dir));
  expect(again.applied).toEqual([]);
  expect(again.dbs.app.prepare("SELECT count(*) AS n FROM catalog.jobs").get()).toEqual({ n: 17 });
  await again.stop();
});

test("pending migrations on an existing install take a pre-update backup first", async () => {
  const dir = tempDir();
  // An older release: the same migrations without the newest app migration.
  const old = join(tempDir(), "migrations");
  cpSync(findMigrationsDir(), old, { recursive: true });
  const newest = readdirSync(join(old, "app")).sort().at(-1) ?? "";
  rmSync(join(old, "app", newest), { recursive: true });
  const first = await start(cfg(dir), { migrationsDir: old });
  await first.stop();
  expect(listBackups(dir)).toEqual([]);

  const second = await start(cfg(dir));
  expect(second.applied).toEqual([newest]);
  const backups = listBackups(dir);
  expect(backups.map((b) => b.kind)).toEqual(["pre-update"]);
  const files = readdirSync(join(dir, "backups", backups[0]?.name ?? "")).sort();
  expect(files).toEqual(["app.db", "avatars", "catalog.db", "secret.key"]);
  await second.stop();
});

test("a backup is a consistent copy of the data", async () => {
  const dir = tempDir();
  const app = await start(cfg(dir));
  setSetting(app.dbs.appDb, "publicUrl", "https://tv.example.test");
  const name = await runBackup(app.dbs, dir, "manual");
  await app.stop();
  const copy = new DatabaseSync(join(dir, "backups", name, "app.db"), { readOnly: true });
  expect(copy.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  const row = copy.prepare("SELECT value FROM instance_settings WHERE key = 'publicUrl'").get();
  expect(JSON.parse(String(row?.value))).toBe("https://tv.example.test");
  copy.close();
});

test("a backup holds the profile photos, without one still being written", async () => {
  const dir = tempDir();
  const app = await start(cfg(dir));
  mkdirSync(join(dir, "avatars"));
  writeFileSync(join(dir, "avatars", "user1"), "photo of user 1");
  writeFileSync(join(dir, "avatars", "user2.tmp"), "half a photo");
  const name = await runBackup(app.dbs, dir, "manual");
  await app.stop();
  const copy = join(dir, "backups", name, "avatars");
  expect(readdirSync(copy)).toEqual(["user1"]);
  expect(readFileSync(join(copy, "user1"), "utf8")).toBe("photo of user 1");
});

test("a backup without any profile photos still has an empty avatars folder", async () => {
  const dir = tempDir();
  const app = await start(cfg(dir));
  const name = await runBackup(app.dbs, dir, "manual");
  await app.stop();
  expect(readdirSync(join(dir, "backups", name, "avatars"))).toEqual([]);
});

test("environment overrides win over stored settings", async () => {
  const dir = tempDir();
  const app = await start(cfg(dir));
  const db = app.dbs.appDb;
  setSetting(db, "publicUrl", "https://stored.example.test");
  setSetting(db, "trustedProxies", ["10.0.0.9"]);
  expect(publicUrl(db, cfg(dir))).toEqual({ value: "https://stored.example.test", fromEnv: false });
  expect(publicUrl(db, cfg(dir, { PUBLIC_URL: "https://env.example.test" }))).toEqual({
    value: "https://env.example.test",
    fromEnv: true,
  });
  expect(trustedProxies(db, cfg(dir))).toEqual({ value: ["10.0.0.9"], fromEnv: false });
  await app.stop();
});

test("an existing install whose secret.key is gone does not start", async () => {
  const dir = tempDir();
  await (await start(cfg(dir))).stop();
  rmSync(join(dir, "secret.key"));
  await expect(start(cfg(dir))).rejects.toThrow(MissingSecretKeyError);
});

test("start-up removes folders of interrupted backups", async () => {
  const dir = tempDir();
  mkdirSync(join(dir, "backups", "20261012T030000000Z-nightly.partial"), { recursive: true });
  const app = await start(cfg(dir));
  expect(readdirSync(join(dir, "backups"))).toEqual([]);
  await app.stop();
});

test("the nightly job backs up, prunes and schedules the next night", async () => {
  const dir = tempDir();
  let clock = new Date(2026, 9, 12, 12, 0).getTime();
  const app = await start(cfg(dir), { now: () => clock });
  clock = new Date(2026, 9, 13, 3, 0).getTime();
  // Everything due runs; the catalog jobs fail quietly here (no TMDB key) and back off.
  while (await app.queue.runOne()) {}
  expect(listBackups(dir).map((b) => b.kind)).toEqual(["nightly"]);
  const row = app.dbs.catalog
    .prepare("SELECT run_at FROM jobs WHERE kind = 'backup.nightly'")
    .get();
  expect(Number(row?.run_at)).toBe(new Date(2026, 9, 14, 3, 0).getTime());
  await app.stop();
});

test("migrations are found next to the bundle or one level up from src", () => {
  const root = tempDir();
  mkdirSync(join(root, "migrations", "app"), { recursive: true });
  mkdirSync(join(root, "src"));
  const fromBundle = findMigrationsDir(pathToFileURL(join(root, "server.mjs")));
  const fromSource = findMigrationsDir(pathToFileURL(join(root, "src", "main.ts")));
  expect(fromBundle).toBe(fromSource);
});
