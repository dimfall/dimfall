// Spike S4: node:sqlite + Drizzle. Usage: node spike.mjs <dir>
import { DatabaseSync, backup } from "node:sqlite";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";
import { rmSync, mkdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = isMainThread ? (process.argv[2] ?? "./data") : workerData.dir;
const APP = join(DIR, "app.db");
const CAT = join(DIR, "catalog.db");
const USERS = 10_000, SHOWS = 2_000, EPS_PER_SHOW = 100, EVENTS_PER_USER = 100, IMPORT = 20_000;

function open(path, { readOnly = false } = {}) {
  const db = new DatabaseSync(path, { readOnly });
  db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
  if (!readOnly) db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
  return db;
}
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
const rss = () => mb(process.memoryUsage().rss);
const size = (p) => (existsSync(p) ? mb(statSync(p).size) : "0");
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]?.toFixed(2); };
const tick = () => new Promise((r) => setImmediate(r));

// ---- worker: import in its own connection ----
if (!isMainThread) {
  const db = open(APP);
  const ins = db.prepare("INSERT INTO watch_event(user_id, episode_id, watched_at, source) VALUES (?,?,?,?)");
  const t = performance.now();
  for (let i = 0; i < IMPORT; i += workerData.chunk) {
    db.exec("BEGIN IMMEDIATE");
    for (let j = i; j < Math.min(IMPORT, i + workerData.chunk); j++) ins.run(workerData.user, (j % (SHOWS * EPS_PER_SHOW)) + 1, Date.now() - j * 1000, "import");
    db.exec("COMMIT");
  }
  parentPort.postMessage(performance.now() - t);
  db.close();
} else {
  rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true });
  const out = [];
  const log = (...a) => { console.log(...a); out.push(a.join(" ")); };
  log(`node ${process.version}, sqlite ${process.versions.sqlite}, platform ${process.platform}`);

  // ---- A. seed ----
  let t = performance.now();
  const cat = open(CAT);
  cat.exec(`CREATE TABLE show(id INTEGER PRIMARY KEY, tmdb_id INTEGER UNIQUE, name TEXT, status TEXT);
    CREATE TABLE episode(id INTEGER PRIMARY KEY, show_id INTEGER REFERENCES show(id), season INTEGER, number INTEGER, air_date INTEGER, name TEXT);
    CREATE INDEX episode_show ON episode(show_id, season, number);`);
  cat.exec("BEGIN");
  const iS = cat.prepare("INSERT INTO show VALUES (?,?,?,?)"), iE = cat.prepare("INSERT INTO episode(show_id,season,number,air_date,name) VALUES (?,?,?,?,?)");
  for (let s = 1; s <= SHOWS; s++) { iS.run(s, 100000 + s, `Show ${s}`, "Returning"); for (let e = 0; e < EPS_PER_SHOW; e++) iE.run(s, 1 + Math.floor(e / 10), 1 + (e % 10), Date.now() - e * 864e5, `Episode ${e}`); }
  cat.exec("COMMIT"); cat.close();
  const app = open(APP);
  app.exec(`CREATE TABLE user(id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT);
    CREATE TABLE watch_event(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES user(id), episode_id INTEGER NOT NULL, watched_at INTEGER NOT NULL, source TEXT);
    CREATE INDEX watch_user_time ON watch_event(user_id, watched_at DESC);
    CREATE INDEX watch_user_ep ON watch_event(user_id, episode_id);`);
  app.exec("BEGIN");
  const iU = app.prepare("INSERT INTO user VALUES (?,?,?)"), iW = app.prepare("INSERT INTO watch_event(user_id,episode_id,watched_at,source) VALUES (?,?,?,?)");
  for (let u = 1; u <= USERS; u++) { iU.run(u, `u${u}@x.test`, `User ${u}`); for (let k = 0; k < EVENTS_PER_USER; k++) iW.run(u, ((u * 7919 + k) % (SHOWS * EPS_PER_SHOW)) + 1, Date.now() - k * 36e5, "manual"); }
  app.exec("COMMIT");
  app.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  log(`A seed ${USERS} users, ${USERS * EVENTS_PER_USER} events, ${SHOWS * EPS_PER_SHOW} episodes: ${(performance.now() - t).toFixed(0)} ms; app.db ${size(APP)}, catalog.db ${size(CAT)}, rss ${rss()}`);

  // ---- B. ATTACH + Drizzle ----
  app.exec(`ATTACH DATABASE '${CAT.replaceAll("\\", "/")}' AS catalog`);
  const { drizzle } = await import("drizzle-orm/node-sqlite");
  const { sqliteTable, integer, text } = await import("drizzle-orm/sqlite-core");
  const { eq, desc } = await import("drizzle-orm");
  const watchEvent = sqliteTable("watch_event", { id: integer().primaryKey(), userId: integer("user_id"), episodeId: integer("episode_id"), watchedAt: integer("watched_at"), source: text() });
  const db = drizzle({ client: app });
  t = performance.now();
  const rows = db.select().from(watchEvent).where(eq(watchEvent.userId, 42)).orderBy(desc(watchEvent.watchedAt)).limit(50).all();
  log(`B drizzle select (sync .all()): ${rows.length} rows in ${(performance.now() - t).toFixed(2)} ms`);
  const history = app.prepare(`SELECT w.watched_at, e.season, e.number, s.name FROM watch_event w
    JOIN catalog.episode e ON e.id = w.episode_id JOIN catalog.show s ON s.id = e.show_id
    WHERE w.user_id = ? ORDER BY w.watched_at DESC LIMIT 50`);
  const lat = []; for (let i = 0; i < 2000; i++) { const s = performance.now(); history.all(1 + (i * 37) % USERS); lat.push(performance.now() - s); }
  log(`B cross-db history query (ATTACH join), idle: p50 ${pct(lat, .5)} ms, p95 ${pct(lat, .95)} ms, max ${pct(lat, 1)} ms`);

  // ---- C. import in main thread, chunked, with interleaved reads ----
  async function mainImport(chunk, user) {
    const h = monitorEventLoopDelay({ resolution: 1 }); h.enable();
    const reads = []; let stop = false;
    (async () => { while (!stop) { const s = performance.now(); history.all(1 + Math.floor(Math.random() * USERS)); reads.push(performance.now() - s); await new Promise((r) => setTimeout(r, 2)); } })();
    const t0 = performance.now();
    for (let i = 0; i < IMPORT; i += chunk) {
      app.exec("BEGIN IMMEDIATE");
      for (let j = i; j < Math.min(IMPORT, i + chunk); j++) iW.run(user, (j % (SHOWS * EPS_PER_SHOW)) + 1, Date.now() - j * 1000, "import");
      app.exec("COMMIT");
      await tick();
    }
    const dt = performance.now() - t0; stop = true; await new Promise((r) => setTimeout(r, 5)); h.disable();
    log(`C main-thread import ${IMPORT} events, chunk ${chunk}: ${dt.toFixed(0)} ms; event-loop delay p99 ${(h.percentile(99) / 1e6).toFixed(1)} ms, max ${(h.max / 1e6).toFixed(1)} ms; ${reads.length} reads interleaved, read p95 ${pct(reads, .95)} ms; wal ${size(APP + "-wal")}; rss ${rss()}`);
  }
  for (const [chunk, user] of [[20_000, 1], [1_000, 2], [200, 3]]) await mainImport(chunk, user);

  // ---- D. import in a worker thread, reads on main ----
  {
    const h = monitorEventLoopDelay({ resolution: 1 }); h.enable();
    const reads = []; let done = false;
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { dir: DIR, chunk: 1000, user: 4 } });
    const wt = new Promise((r) => w.once("message", r));
    w.once("exit", () => { done = true; });
    while (!done) { const s = performance.now(); history.all(1 + Math.floor(Math.random() * USERS)); reads.push(performance.now() - s); await new Promise((r) => setTimeout(r, 2)); }
    h.disable();
    log(`D worker-thread import ${IMPORT} events, chunk 1000: ${(await wt).toFixed(0)} ms; main event-loop delay p99 ${(h.percentile(99) / 1e6).toFixed(1)} ms; ${reads.length} reads, read p95 ${pct(reads, .95)} ms`);
  }

  // ---- E. online backup during writes ----
  {
    let writing = true, n = 0;
    (async () => { while (writing) { app.exec("BEGIN IMMEDIATE"); for (let j = 0; j < 100; j++) iW.run(5, j + 1, Date.now(), "manual"); app.exec("COMMIT"); n += 100; await tick(); } })();
    const t0 = performance.now();
    await backup(app, join(DIR, "backup-app.db"), { rate: 1000 });
    writing = false;
    const b = new DatabaseSync(join(DIR, "backup-app.db"), { readOnly: true });
    const ok = b.prepare("PRAGMA integrity_check").get();
    const cnt = b.prepare("SELECT count(*) c FROM watch_event").get();
    b.close();
    log(`E backup() during writes: ${(performance.now() - t0).toFixed(0)} ms, ${size(join(DIR, "backup-app.db"))}, integrity ${Object.values(ok)[0]}, ${cnt.c} events in copy, ${n} events written meanwhile`);
    t = performance.now(); app.exec(`VACUUM INTO '${join(DIR, "vacuum-app.db").replaceAll("\\", "/")}'`);
    log(`E VACUUM INTO (alternative): ${(performance.now() - t).toFixed(0)} ms, ${size(join(DIR, "vacuum-app.db"))}`);
  }

  // ---- F. WAL / checkpoint ----
  log(`F wal before checkpoint ${size(APP + "-wal")}`);
  t = performance.now(); const cp = app.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
  log(`F wal_checkpoint(TRUNCATE) ${(performance.now() - t).toFixed(0)} ms ${JSON.stringify(cp)}, wal after ${size(APP + "-wal")}`);

  // ---- G. memory ----
  global.gc?.();
  log(`G final rss ${rss()}, heapUsed ${mb(process.memoryUsage().heapUsed)}`);
  app.close();
}
