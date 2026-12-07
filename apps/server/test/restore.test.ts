import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { BACKUP_DIR, listBackups, runBackup } from "../src/backup/backup.ts";
import { type RestoreIo, restoreCommand } from "../src/backup/restore.ts";
import { loadConfig } from "../src/config.ts";
import { LOCK_FILE, RestoreRunningError } from "../src/data-lock.ts";
import { findMigrationsDir, start } from "../src/main.ts";
import { setSetting } from "../src/settings.ts";
import { tempDir } from "./helpers.ts";

const cfg = (dir: string) => loadConfig({ DATA_DIR: dir, WORKER: "off" });
const T0 = Date.UTC(2026, 10, 20, 3);

/** A started-and-stopped instance with a marker setting, and backups of it with other markers. */
async function instance(
  backups: { kind: "nightly" | "manual" | "pre-update"; marker: string; at: number }[] = [],
) {
  const dir = tempDir();
  const core = await start(cfg(dir));
  const names: string[] = [];
  for (const b of backups) {
    setSetting(core.dbs.appDb, "marker", b.marker);
    mkdirSync(join(dir, "avatars"), { recursive: true });
    writeFileSync(join(dir, "avatars", "photo.webp"), `photo ${b.marker}`);
    names.push(await runBackup(core.dbs, dir, b.kind, b.at));
  }
  setSetting(core.dbs.appDb, "marker", "current");
  writeFileSync(join(dir, "avatars", "photo.webp"), "photo current");
  await core.stop();
  return { dir, names };
}

function marker(dir: string): string | undefined {
  const db = new DatabaseSync(join(dir, "app.db"));
  try {
    const row = db.prepare("SELECT value FROM instance_settings WHERE key = 'marker'").get() as
      | { value: string }
      | undefined;
    return row ? (JSON.parse(row.value) as string) : undefined;
  } finally {
    db.close();
  }
}

function fakeIo(o: { tty?: boolean; answer?: string; uid?: number | null } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const io: RestoreIo = {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    isTTY: o.tty ?? false,
    ask: async (q) => {
      asked.push(q);
      return o.answer ?? "";
    },
    uid: o.uid ?? null,
  };
  return { io, out, err, asked, text: () => [...out, ...err].join("\n") };
}

const run = (dir: string, args: string[], x = fakeIo()) =>
  restoreCommand(args, { dataDir: dir, migrationsDir: findMigrationsDir(), io: x.io });

test("without a name it lists the backups, newest first, and changes nothing", async () => {
  const { dir, names } = await instance([
    { kind: "nightly", marker: "a", at: T0 },
    { kind: "manual", marker: "b", at: T0 + 60_000 },
  ]);
  // An incomplete folder is listed as such.
  rmSync(join(dir, BACKUP_DIR, names[0] as string, "secret.key"));
  const x = fakeIo();
  expect(await run(dir, [], x)).toBe(0);
  const text = x.text();
  expect(text.indexOf(names[1] as string)).toBeLessThan(text.indexOf(names[0] as string));
  expect(text).toMatch(/manual/);
  expect(text).toMatch(/incomplete/i);
  expect(marker(dir)).toBe("current");
  expect(listBackups(dir)).toHaveLength(2);
});

test("restore latest puts back the newest backup, its photos and its key", async () => {
  const { dir, names } = await instance([
    { kind: "nightly", marker: "old", at: T0 },
    { kind: "manual", marker: "newest", at: T0 + 60_000 },
  ]);
  // A different key in the backup proves the key is restored.
  writeFileSync(join(dir, BACKUP_DIR, names[1] as string, "secret.key"), "ab".repeat(32));
  // A WAL file of the current database must not survive (it would be replayed into the backup).
  writeFileSync(join(dir, "app.db-wal"), "stale");
  writeFileSync(join(dir, "catalog.db-shm"), "stale");
  const x = fakeIo();
  expect(await run(dir, ["latest", "--yes"], x)).toBe(0);
  expect(marker(dir)).toBe("newest");
  expect(readFileSync(join(dir, "secret.key"), "utf8")).toBe("ab".repeat(32));
  expect(readFileSync(join(dir, "avatars", "photo.webp"), "utf8")).toBe("photo newest");
  expect(existsSync(join(dir, "catalog.db-shm"))).toBe(false);
  // No staging folders or lock left behind.
  expect(readdirSync(dir).filter((f) => f.startsWith(".restore") || f === LOCK_FILE)).toEqual([]);
  // The server starts on the restored data.
  const core = await start(cfg(dir));
  await core.stop();
});

test("restore by name, and the safety backup undoes it", async () => {
  const { dir, names } = await instance([
    { kind: "nightly", marker: "first", at: T0 },
    { kind: "nightly", marker: "second", at: T0 + 60_000 },
  ]);
  expect(await run(dir, [names[0] as string, "--yes"])).toBe(0);
  expect(marker(dir)).toBe("first");
  const safety = listBackups(dir).filter((b) => b.kind === "before-restore");
  expect(safety).toHaveLength(1);

  // `latest` skips the safety backup: it means the newest regular backup.
  expect(await run(dir, ["latest", "--yes"])).toBe(0);
  expect(marker(dir)).toBe("second");

  // The first safety backup undoes both restores: back to the state before any of them.
  expect(await run(dir, [safety[0]?.name as string, "--yes"])).toBe(0);
  expect(marker(dir)).toBe("current");
  expect(readFileSync(join(dir, "avatars", "photo.webp"), "utf8")).toBe("photo current");
});

test("the safety backup holds the state from just before the restore", async () => {
  const { dir, names } = await instance([{ kind: "manual", marker: "backup", at: T0 }]);
  expect(await run(dir, [names[0] as string, "--yes"])).toBe(0);
  const safety = listBackups(dir).find((b) => b.kind === "before-restore");
  expect(safety).toBeDefined();
  expect(marker(join(dir, BACKUP_DIR, safety?.name as string))).toBe("current");
});

test("--from restores a backup folder from elsewhere into an empty data folder", async () => {
  const { dir, names } = await instance([{ kind: "nightly", marker: "moved", at: T0 }]);
  const target = join(tempDir(), "new-data");
  const x = fakeIo();
  expect(await run(target, ["--from", join(dir, BACKUP_DIR, names[0] as string), "--yes"], x)).toBe(
    0,
  );
  expect(marker(target)).toBe("moved");
  expect(readFileSync(join(target, "avatars", "photo.webp"), "utf8")).toBe("photo moved");
  // Nothing to keep aside on an empty folder.
  expect(listBackups(target)).toEqual([]);
});

test("refuses while a server holds the lock, and names the stop commands", async () => {
  const { dir } = await instance([{ kind: "nightly", marker: "x", at: T0 }]);
  // Another live process on this machine.
  writeFileSync(
    join(dir, LOCK_FILE),
    JSON.stringify({ pid: process.ppid, host: hostname(), kind: "server", startedAt: Date.now() }),
  );
  const x = fakeIo();
  expect(await run(dir, ["latest", "--yes"], x)).toBe(1);
  expect(x.text()).toMatch(/running/i);
  expect(x.text()).toContain("docker compose stop");
  expect(x.text()).toContain("systemctl stop dimfall");
  expect(marker(dir)).toBe("current");

  // A server in another container: only the heartbeat tells, and it is fresh.
  writeFileSync(
    join(dir, LOCK_FILE),
    JSON.stringify({ pid: 1, host: "other-container", kind: "server", startedAt: Date.now() }),
  );
  expect(await run(dir, ["latest", "--yes"])).toBe(1);
  expect(marker(dir)).toBe("current");
});

test("a stale lock is ignored: a dead process here, or an old heartbeat elsewhere", async () => {
  const { dir } = await instance([{ kind: "nightly", marker: "x", at: T0 }]);
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  writeFileSync(
    join(dir, LOCK_FILE),
    JSON.stringify({ pid: dead, host: hostname(), kind: "server", startedAt: Date.now() }),
  );
  expect(await run(dir, ["latest", "--yes"])).toBe(0);
  expect(marker(dir)).toBe("x");

  writeFileSync(
    join(dir, LOCK_FILE),
    JSON.stringify({ pid: 1, host: "other-container", kind: "server", startedAt: 0 }),
  );
  const old = new Date(Date.now() - 5 * 60_000);
  utimesSync(join(dir, LOCK_FILE), old, old);
  expect(await run(dir, ["latest", "--yes"])).toBe(0);
});

test("the server takes the lock while it runs and will not start during a restore", async () => {
  const dir = tempDir();
  const core = await start(cfg(dir));
  const lock = JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8"));
  expect(lock).toMatchObject({ pid: process.pid, kind: "server" });
  await core.stop();
  expect(existsSync(join(dir, LOCK_FILE))).toBe(false);

  writeFileSync(
    join(dir, LOCK_FILE),
    JSON.stringify({ pid: process.ppid, host: hostname(), kind: "restore", startedAt: Date.now() }),
  );
  await expect(start(cfg(dir))).rejects.toBeInstanceOf(RestoreRunningError);
});

test("refuses a backup made by a newer version", async () => {
  const { dir, names } = await instance([{ kind: "nightly", marker: "future", at: T0 }]);
  const db = new DatabaseSync(join(dir, BACKUP_DIR, names[0] as string, "app.db"));
  const cols = (db.prepare("PRAGMA table_info(__drizzle_migrations)").all() as { name: string }[])
    .map((c) => c.name)
    .filter((c) => c !== "id");
  db.prepare(
    `INSERT INTO __drizzle_migrations (${cols.join(", ")}) SELECT ${cols
      .map((c) => (c === "name" ? "'29991231000000_from_the_future'" : c))
      .join(", ")} FROM __drizzle_migrations ORDER BY rowid DESC LIMIT 1`,
  ).run();
  db.close();
  const x = fakeIo();
  expect(await run(dir, ["latest", "--yes"], x)).toBe(1);
  expect(x.text()).toMatch(/newer version/i);
  expect(marker(dir)).toBe("current");
  expect(listBackups(dir).filter((b) => b.kind === "before-restore")).toEqual([]);
});

test("refuses an incomplete or damaged backup and leaves the data alone", async () => {
  const { dir, names } = await instance([
    { kind: "nightly", marker: "a", at: T0 },
    { kind: "nightly", marker: "b", at: T0 + 60_000 },
  ]);
  rmSync(join(dir, BACKUP_DIR, names[0] as string, "catalog.db"));
  const x = fakeIo();
  expect(await run(dir, [names[0] as string, "--yes"], x)).toBe(1);
  expect(x.text()).toMatch(/catalog\.db/);

  writeFileSync(join(dir, BACKUP_DIR, names[1] as string, "app.db"), "not a database at all");
  const y = fakeIo();
  expect(await run(dir, [names[1] as string, "--yes"], y)).toBe(1);
  expect(y.text()).toMatch(/app\.db/);

  expect(await run(dir, ["no-such-backup", "--yes"])).toBe(1);
  expect(marker(dir)).toBe("current");
  expect(readdirSync(dir).filter((f) => f.startsWith(".restore"))).toEqual([]);
});

test("asks on a terminal, and refuses without --yes when there is none", async () => {
  const { dir, names } = await instance([{ kind: "nightly", marker: "asked", at: T0 }]);
  const noTty = fakeIo();
  expect(await run(dir, [names[0] as string], noTty)).toBe(1);
  expect(noTty.text()).toContain("--yes");
  expect(marker(dir)).toBe("current");

  const no = fakeIo({ tty: true, answer: "n" });
  expect(await run(dir, [names[0] as string], no)).toBe(1);
  expect(no.asked).toHaveLength(1);
  expect(marker(dir)).toBe("current");

  const yes = fakeIo({ tty: true, answer: "yes" });
  expect(await run(dir, [names[0] as string], yes)).toBe(0);
  expect(yes.text()).toMatch(/app\.db/);
  expect(marker(dir)).toBe("asked");
});

test("as root it refuses unless the data folder belongs to root", async () => {
  const { dir } = await instance([{ kind: "nightly", marker: "r", at: T0 }]);
  const x = fakeIo({ uid: 0 });
  const code = await restoreCommand(["latest", "--yes"], {
    dataDir: dir,
    migrationsDir: findMigrationsDir(),
    io: x.io,
    ownerOf: () => 1000,
  });
  expect(code).toBe(1);
  expect(x.text()).toContain("runuser -u dimfall");
  expect(marker(dir)).toBe("current");
});

test("unknown options are a usage error", async () => {
  const dir = tempDir();
  expect(await run(dir, ["--frobnicate"])).toBe(2);
  expect(await run(dir, ["a", "b"])).toBe(2);
});
