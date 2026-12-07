// The upgrade test (engineering §5): the previous release starts on an empty data folder and
// is filled through the API, then this checkout starts on the same folder. It must start healthy,
// take the pre-update backup when there are migrations, apply every migration, and answer with
// the same data, also after `rebuild-derived` recomputed the derived tables (ADR 0004) and after
// `restore` put the pre-update backup back and the next start migrated it again. Both run
// from source, against the fake TMDB (scripts/fake-tmdb.mjs): no key, no internet, no web build.
//
//   node scripts/upgrade-test.mjs [<git ref>]
//
// The previous release is the newest stable release tag (vX.Y.Z) merged into HEAD. Until a release
// exists, it is BASELINE below, a fixed commit before the last migrations; in a repository that
// has neither (the public one before its first release), there is nothing to upgrade from and the
// test says so and passes. A ref on the command line (or UPGRADE_FROM) overrides both.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { compareVersions, versionOfTag } from "../packages/core/src/version.ts";

/** Before any release: the main branch on 2026-11-21, two app migrations before this change. */
export const BASELINE = "943517c";

const root = fileURLToPath(new URL("../", import.meta.url));
const PORT = Number(process.env.UPGRADE_PORT ?? 8097);
const TMDB_PORT = Number(process.env.UPGRADE_TMDB_PORT ?? 8098);
const BASE = `http://127.0.0.1:${PORT}`;
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const step = (text) => console.log(`\n==> ${text}`);

/** The newest stable release among the tags, or null. */
export function previousRelease(tags) {
  let best = null;
  for (const tag of tags) {
    const v = versionOfTag(tag);
    if (v && v.beta === null && (!best || compareVersions(v, best.v) > 0)) best = { tag, v };
  }
  return best?.tag ?? null;
}

/**
 * Whether every field the old answer had is still there with the same value. New fields are
 * fine (a newer version may say more); a changed or missing value is not.
 */
export function contains(old, now, path = "$") {
  if (old === null || typeof old !== "object") {
    return isDeepStrictEqual(old, now)
      ? []
      : [`${path}: ${JSON.stringify(old)} became ${JSON.stringify(now)}`];
  }
  if (now === null || typeof now !== "object" || Array.isArray(old) !== Array.isArray(now)) {
    return [`${path}: ${JSON.stringify(old)} became ${JSON.stringify(now)}`];
  }
  if (Array.isArray(old) && old.length !== now.length) {
    return [`${path}: ${old.length} items became ${now.length}`];
  }
  return Object.keys(old).flatMap((k) => contains(old[k], now[k], `${path}.${k}`));
}

function chooseBaseline() {
  const asked = process.argv[2] ?? process.env.UPGRADE_FROM;
  if (asked) return asked;
  const tag = previousRelease(git("tag", "--list", "v*", "--merged", "HEAD").split("\n"));
  if (tag) return tag;
  try {
    git("cat-file", "-e", `${BASELINE}^{commit}`);
    return BASELINE;
  } catch {
    return null;
  }
}

/** Every server started, so a failure halfway still stops them all. */
const servers = [];

function startProcess(cwd, dataDir, args = []) {
  const lines = [];
  const child = spawn(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", join(cwd, "apps/server/src/index.ts"), ...args],
    {
      cwd,
      env: {
        ...process.env,
        DATA_DIR: dataDir,
        PORT: String(PORT),
        WORKER: "off",
        LOG_LEVEL: "warn",
        TMDB_API_KEY: "upgrade-test-key",
        TMDB_API_BASE: `http://127.0.0.1:${TMDB_PORT}/3`,
        TVMAZE_API_BASE: `http://127.0.0.1:${TMDB_PORT}/tvmaze`,
        TMDB_IMAGE_BASE: `http://127.0.0.1:${TMDB_PORT}/t/p`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const s of [child.stdout, child.stderr]) {
    s.on("data", (c) => {
      for (const l of String(c).split("\n").filter(Boolean)) lines.push(l);
    });
  }
  const exited = new Promise((r) => child.on("exit", (code) => r(code)));
  const proc = { child, lines, exited };
  servers.push(proc);
  return proc;
}

async function waitReady(proc) {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    const done = await Promise.race([proc.exited, new Promise((r) => setTimeout(r, 250, "wait"))]);
    if (done !== "wait") throw new Error(`The server stopped (${done}):\n${proc.lines.join("\n")}`);
    try {
      if ((await fetch(`${BASE}/api/health/ready`)).ok) return;
    } catch {
      // Not listening yet.
    }
  }
  throw new Error(`The server did not get ready:\n${proc.lines.join("\n")}`);
}

async function stop(proc) {
  proc.child.kill("SIGTERM");
  const code = await Promise.race([proc.exited, new Promise((r) => setTimeout(r, 10_000, "late"))]);
  if (code === "late") {
    proc.child.kill("SIGKILL");
    await proc.exited;
  }
}

let token = "";
async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      origin: BASE,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  if (path.startsWith("/api/auth/")) token = res.headers.get("set-auth-token") ?? token;
  return res.status === 204 ? null : res.json();
}

const ADMIN = { name: "Upgrade", username: "upgrade", password: "upgrade-test-password" };
const signIn = () =>
  call("POST", "/api/auth/sign-in/username", {
    username: ADMIN.username,
    password: ADMIN.password,
  });

/** UUIDv7 for a time, with fixed random bits, so the seed is the same on every run. */
function uuid(ms, n) {
  const hex = ms.toString(16).padStart(12, "0");
  const tail = n.toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${tail}`;
}

async function seed(setupCode) {
  await call("POST", "/api/v1/setup", { ...ADMIN, code: setupCode });
  await signIn();
  const day = Date.UTC(2026, 9, 1, 20);
  const episodes = [900_101, 900_102, 900_103, 900_201];
  await call("POST", "/api/v1/events", {
    events: [
      ...episodes.map((episodeId, i) => ({
        id: uuid(day + i * 86_400_000, i + 1),
        titleKey: "tv:9001",
        episodeId,
        watchedAt: new Date(day + i * 86_400_000).toISOString(),
        precision: "exact",
      })),
      {
        id: uuid(day + 9 * 86_400_000, 9),
        titleKey: "movie:7001",
        episodeId: null,
        watchedAt: new Date(day + 9 * 86_400_000).toISOString(),
        precision: "day",
      },
      // A rewatch of the first episode, with no date.
      {
        id: uuid(day, 10),
        titleKey: "tv:9001",
        episodeId: 900_101,
        watchedAt: null,
        precision: "unknown",
      },
    ],
  });
  const at = new Date(day + 10 * 86_400_000).toISOString();
  await call("PATCH", "/api/v1/opinions/movie:7001", { titleKey: "movie:7001", at, rating: 4.5 });
  await call("PATCH", "/api/v1/opinions/episode:900101", {
    titleKey: "tv:9001",
    at,
    reaction: "loved",
  });
  const list = await call("POST", "/api/v1/lists", { name: "Upgrade test" });
  await call("POST", `/api/v1/lists/${list.id}/items`, { titleKey: "movie:7001" });
  await call("POST", `/api/v1/lists/${list.id}/items`, { titleKey: "tv:9001" });
}

/** What a person sees, through the API: every screen that reads the seeded data. */
async function snapshot() {
  const lists = await call("GET", "/api/v1/lists");
  return {
    upNext: await call("GET", "/api/v1/up-next"),
    library: await call("GET", "/api/v1/library/titles"),
    series: await call("GET", "/api/v1/library/titles/tv:9001"),
    film: await call("GET", "/api/v1/library/titles/movie:7001"),
    diary: await call("GET", "/api/v1/diary"),
    lists: await Promise.all(lists.items.map((l) => call("GET", `/api/v1/lists/${l.id}`))),
  };
}

const folders = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    : [];

/** Migrations of this checkout that the databases in `dataDir` have not recorded as applied. */
function unapplied(dataDir) {
  const missing = [];
  for (const [db, file] of [
    ["app", "app.db"],
    ["catalog", "catalog.db"],
  ]) {
    const sqlite = new DatabaseSync(join(dataDir, file), { readOnly: true });
    const applied = new Set(
      sqlite
        .prepare("SELECT name FROM __drizzle_migrations")
        .all()
        .map((r) => String(r.name)),
    );
    sqlite.close();
    for (const name of folders(join(root, "apps/server/migrations", db))) {
      if (!applied.has(name)) missing.push(`${db}/${name}`);
    }
  }
  return missing;
}

function check(problems, what) {
  if (problems.length) {
    throw new Error(`${what}:\n  ${problems.join("\n  ")}`);
  }
  console.log(`ok: ${what}`);
}

async function main() {
  const ref = chooseBaseline();
  if (!ref) {
    // A notice on the run in GitHub Actions, so the pass is not mistaken for a tested upgrade.
    const prefix = process.env.GITHUB_ACTIONS ? "::notice title=Upgrade test::" : "";
    console.log(
      `${prefix}No previous release and no baseline commit here: nothing to upgrade from yet.`,
    );
    return;
  }
  const work = mkdtempSync(join(tmpdir(), "dimfall-upgrade-"));
  const previous = join(work, "previous");
  const dataDir = join(work, "data");
  const tmdb = spawn(process.execPath, [join(root, "scripts/fake-tmdb.mjs")], {
    env: { ...process.env, FAKE_TMDB_PORT: String(TMDB_PORT) },
    stdio: "ignore",
  });
  const started = Date.now();
  try {
    step(`The previous release: ${ref} (${git("rev-parse", "--short", `${ref}^{commit}`).trim()})`);
    git("worktree", "add", "--detach", previous, ref);
    execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline", "--silent"], {
      cwd: previous,
      stdio: "inherit",
      shell: process.platform === "win32",
    });

    step("Start it on an empty data folder and fill it through the API");
    const old = startProcess(previous, dataDir);
    await waitReady(old);
    const code = /Setup code: (\S+)/.exec(old.lines.join("\n"))?.[1];
    if (!code) throw new Error(`No setup code in the log:\n${old.lines.join("\n")}`);
    await seed(code);
    const before = await snapshot();
    await stop(old);

    const oldMigrations = ["app", "catalog"].flatMap((db) =>
      folders(join(previous, "apps/server/migrations", db)).map((f) => `${db}/${f}`),
    );
    const newMigrations = ["app", "catalog"]
      .flatMap((db) => folders(join(root, "apps/server/migrations", db)).map((f) => `${db}/${f}`))
      .filter((m) => !oldMigrations.includes(m));
    console.log(
      `Migrations since then: ${newMigrations.length ? newMigrations.join(", ") : "none"}`,
    );

    step("Start this checkout on the same data folder");
    const backupsBefore = folders(join(dataDir, "backups"));
    const current = startProcess(root, dataDir);
    await waitReady(current);
    await signIn();
    const after = await snapshot();
    await stop(current);

    const backups = folders(join(dataDir, "backups")).filter(
      (b) => !backupsBefore.includes(b) && b.endsWith("-pre-update"),
    );
    check(
      newMigrations.length && backups.length !== 1
        ? [`expected one pre-update backup, found ${backups.length}`]
        : [],
      newMigrations.length
        ? `pre-update backup taken (${backups[0]})`
        : "no migrations, no backup needed",
    );
    for (const b of backups) {
      const files = readdirSync(join(dataDir, "backups", b)).sort();
      check(
        ["app.db", "avatars", "catalog.db", "secret.key"].filter((f) => !files.includes(f)),
        `the backup holds both databases, the key and the photos (${files.join(", ")})`,
      );
    }
    check(unapplied(dataDir), "every migration of this checkout is applied");
    check(contains(before, after), "the data reads the same after the upgrade");

    step("Recompute the derived tables from the watch events (rebuild-derived)");
    const rebuild = startProcess(root, dataDir, ["rebuild-derived"]);
    const rebuilt = await rebuild.exited;
    if (rebuilt !== 0) throw new Error(`rebuild-derived failed:\n${rebuild.lines.join("\n")}`);
    console.log(rebuild.lines.join("\n"));
    const again = startProcess(root, dataDir);
    await waitReady(again);
    await signIn();
    const recomputed = await snapshot();
    await stop(again);
    check(
      contains(after, recomputed),
      "rebuild-derived gives the same statuses, progress and Up Next",
    );

    if (backups.length) {
      step(`Restore the pre-update backup (restore ${backups[0]} --yes) and migrate it again`);
      const restore = startProcess(root, dataDir, ["restore", backups[0], "--yes"]);
      const restored = await restore.exited;
      if (restored !== 0) throw new Error(`restore failed:\n${restore.lines.join("\n")}`);
      console.log(restore.lines.join("\n"));
      check(
        folders(join(dataDir, "backups")).some((b) => b.endsWith("-before-restore"))
          ? []
          : ["no before-restore safety backup"],
        "the restore kept the state it replaced as a before-restore backup",
      );
      const back = startProcess(root, dataDir);
      await waitReady(back);
      await signIn();
      const afterRestore = await snapshot();
      await stop(back);
      check(unapplied(dataDir), "every migration is applied again after the restore");
      check(
        contains(before, afterRestore),
        "the restored data reads the same as before the upgrade",
      );
    }
    console.log(`\nUpgrade from ${ref} passed in ${Math.round((Date.now() - started) / 1000)} s.`);
  } finally {
    tmdb.kill();
    for (const p of servers) if (p.child.exitCode === null) p.child.kill("SIGKILL");
    try {
      git("worktree", "remove", "--force", previous);
    } catch {
      // Not created.
    }
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Windows keeps files of a server that just stopped locked; the OS cleans its temp folder.
    }
  }
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
