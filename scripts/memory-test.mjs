// Spike S4 on Linux: the release image in a container limited to 512 MB, as on the smallest LXC.
// Measures the server's memory at idle and while a 20,000-viewing import goes in through the API
// (as the browser sends one: batches of 1,000), and the answer times of Up Next, statistics and a
// title page and the diary afterwards. TMDB is a fake started here: 200 series of 100 episodes each.
//
//   node scripts/memory-test.mjs <image> [--out <summary.md>]
//
// Needs Docker. The container runs with --memory=512m --memory-swap=512m on the host network, its
// TMDB pointed at the fake. Fails when the container is killed for memory, when its peak resident
// memory passes the budget. The answer times are reported, not judged: over HTTP on a shared runner
// they are noisy, and the performance budget is held by the in-process test (`pnpm test:perf`).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const image = process.argv[2];
const outIndex = process.argv.indexOf("--out");
const out = outIndex > 0 ? process.argv[outIndex + 1] : undefined;
if (!image) {
  console.error("Usage: node scripts/memory-test.mjs <image> [--out <summary.md>]");
  process.exit(1);
}

const NAME = "dimfall-memory";
const PORT = 8180;
const TMDB_PORT = 8181;
const BASE = `http://127.0.0.1:${PORT}`;
const SERIES = 200;
const SEASONS = 5;
const PER_SEASON = 20;
/** The container's limit is 512 MB; the server must stay well under it. */
const RSS_BUDGET_MB = 300;

// The fake TMDB: series 1 to 200, each with five seasons of twenty episodes.
const episodeId = (show, season, n) => 10_000_000 + show * 1000 + season * 100 + n;
const season = (show, n) => ({
  id: 80_000_000 + show * 10 + n,
  season_number: n,
  name: `Season ${n}`,
  air_date: `2020-0${n}-01`,
  episode_count: PER_SEASON,
  poster_path: null,
  episodes: Array.from({ length: PER_SEASON }, (_, i) => ({
    id: episodeId(show, n, i + 1),
    season_number: n,
    episode_number: i + 1,
    name: `Episode ${i + 1}`,
    overview: "Something happens.",
    air_date: `2020-0${n}-${String(i + 1).padStart(2, "0")}`,
    runtime: 45,
    still_path: null,
  })),
});
const tv = (show, q) => {
  const body = {
    id: show,
    name: `Series ${show}`,
    original_name: `Series ${show}`,
    original_language: "en",
    overview: "A series made up for the memory test.",
    tagline: "",
    first_air_date: "2020-01-01",
    last_air_date: "2020-05-20",
    next_episode_to_air: null,
    status: "Ended",
    genres: [{ id: 18 }],
    episode_run_time: [45],
    number_of_seasons: SEASONS,
    poster_path: null,
    backdrop_path: null,
    vote_average: 7.5,
    vote_count: 100,
    seasons: Array.from({ length: SEASONS }, (_, i) => {
      const { episodes, ...rest } = season(show, i + 1);
      return rest;
    }),
  };
  for (const a of (q.get("append_to_response") ?? "").split(",").filter(Boolean)) {
    if (a === "credits") body.credits = { cast: [], crew: [] };
    else if (a === "watch/providers") body["watch/providers"] = { results: {} };
    else if (a === "external_ids") body.external_ids = { imdb_id: null, tvdb_id: null };
    else if (a.startsWith("season/")) body[a] = season(show, Number(a.slice(7)));
  }
  return body;
};
const json = (res, body, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const tmdb = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${TMDB_PORT}`);
  const path = url.pathname.replace(/^\/3/, "");
  const show = /^\/tv\/(\d+)$/.exec(path)?.[1];
  if (show && Number(show) >= 1 && Number(show) <= SERIES)
    return json(res, tv(Number(show), url.searchParams));
  const one = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(path);
  if (one) return json(res, season(Number(one[1]), Number(one[2])));
  if (path.startsWith("/genre/")) return json(res, { genres: [{ id: 18, name: "Drama" }] });
  if (path.endsWith("/changes")) return json(res, { page: 1, total_pages: 1, results: [] });
  if (/^\/(trending|discover|search)\//.test(path))
    return json(res, { page: 1, total_pages: 1, results: [] });
  return json(res, { status_code: 34 }, 404);
}).listen(TMDB_PORT, "127.0.0.1");

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (kb) => Math.round(kb / 1024);

/** The server's resident memory now and at its peak (kB), from the kernel's view of PID 1. */
function memory() {
  const status = docker("exec", NAME, "cat", "/proc/1/status");
  const field = (f) => Number(new RegExp(`${f}:\\s+(\\d+)`).exec(status)?.[1] ?? 0);
  return { rss: field("VmRSS"), peak: field("VmHWM") };
}
/** The container's memory as its cgroup counts it, page cache included (bytes). */
const cgroup = () => Number(docker("exec", NAME, "cat", "/sys/fs/cgroup/memory.current"));

let token = "";
async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return { res, body: text ? JSON.parse(text) : null };
}

/** A UUIDv7 as the client makes one: the time in the first 48 bits. */
function uuidv7(ms) {
  const b = randomBytes(16);
  b.writeUIntBE(ms, 0, 6);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function p95(path) {
  const times = [];
  for (let i = 0; i < 40; i++) {
    const start = performance.now();
    await call("GET", path);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { p50: times[20], p95: times[37] };
}

const rows = [];
let failed = false;
try {
  docker("rm", "-f", NAME);
} catch {}
try {
  docker(
    "run",
    "-d",
    "--name",
    NAME,
    "--network",
    "host",
    "--memory",
    "512m",
    "--memory-swap",
    "512m",
    "-e",
    `PORT=${PORT}`,
    "-e",
    "TMDB_API_KEY=memory-test",
    "-e",
    `TMDB_API_BASE=http://127.0.0.1:${TMDB_PORT}/3`,
    "-e",
    `TMDB_IMAGE_BASE=http://127.0.0.1:${TMDB_PORT}/t/p`,
    "-e",
    `TVMAZE_API_BASE=http://127.0.0.1:${TMDB_PORT}/tvmaze`,
    image,
  );
  let code;
  for (let i = 0; i < 60 && !code; i++) {
    await sleep(1000);
    code = /Setup code: (\S+)/.exec(docker("logs", NAME))?.[1];
  }
  if (!code) throw new Error("No setup code in the server's log");
  await sleep(3000);
  const idle = memory();
  rows.push(["Idle after start", mb(idle.rss), mb(idle.peak), Math.round(cgroup() / 2 ** 20)]);

  await call("POST", "/api/v1/setup", {
    code,
    name: "Rowan",
    username: "rowan",
    password: "memory test password 1",
  });
  const signIn = await fetch(`${BASE}/api/auth/sign-in/username`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "rowan", password: "memory test password 1" }),
  });
  token = signIn.headers.get("set-auth-token") ?? "";
  if (!token) throw new Error(`Sign-in failed: ${signIn.status}`);
  const ready = memory();
  rows.push(["Signed in", mb(ready.rss), mb(ready.peak), Math.round(cgroup() / 2 ** 20)]);

  // 20,000 viewings: every episode of the 200 series, the last one of each left for Up Next.
  const events = [];
  const start = Date.UTC(2024, 0, 1);
  for (let show = 1; show <= SERIES; show++) {
    for (let s = 1; s <= SEASONS; s++) {
      for (let n = 1; n <= PER_SEASON; n++) {
        if (s === SEASONS && n === PER_SEASON) continue;
        const at = start + events.length * 60_000;
        events.push({
          id: uuidv7(at),
          titleKey: `tv:${show}`,
          episodeId: episodeId(show, s, n),
          watchedAt: new Date(at).toISOString(),
          precision: "exact",
          source: "import:memory-test",
        });
      }
    }
  }
  let peakCgroup = 0;
  const importStart = performance.now();
  for (let i = 0; i < events.length; i += 1000) {
    await call("POST", "/api/v1/events", { events: events.slice(i, i + 1000) });
    peakCgroup = Math.max(peakCgroup, cgroup());
  }
  const importSeconds = (performance.now() - importStart) / 1000;
  const imported = memory();
  rows.push([
    `After importing ${events.length} viewings (${importSeconds.toFixed(1)} s)`,
    mb(imported.rss),
    mb(imported.peak),
    Math.round(peakCgroup / 2 ** 20),
  ]);

  const answers = [];
  for (const path of [
    "/api/v1/up-next",
    "/api/v1/stats",
    "/api/v1/diary",
    "/api/v1/titles/tv%3A1",
  ]) {
    const t = await p95(path);
    answers.push([path, t.p50, t.p95]);
  }
  const after = memory();
  rows.push(["After the reads", mb(after.rss), mb(after.peak), Math.round(cgroup() / 2 ** 20)]);
  const oom = docker("inspect", "-f", "{{.State.OOMKilled}}", NAME) === "true";
  if (oom || mb(after.peak) > RSS_BUDGET_MB) failed = true;

  const lines = [
    "## Memory in a 512 MB container (spike S4)",
    "",
    `Image \`${image}\`, heap cap from the image's \`NODE_OPTIONS\`. Budget: peak RSS under ${RSS_BUDGET_MB} MB. Answer times over HTTP on a shared runner, for comparison only.`,
    "",
    "| Moment | RSS (MB) | Peak RSS (MB) | Container incl. page cache (MB) |",
    "| --- | ---: | ---: | ---: |",
    ...rows.map((r) => `| ${r.join(" | ")} |`),
    "",
    "| Answer (40 requests) | p50 (ms) | p95 (ms) |",
    "| --- | ---: | ---: |",
    ...answers.map(([p, a, b]) => `| \`${p}\` | ${a.toFixed(0)} | ${b.toFixed(0)} |`),
    "",
    `Killed for memory: ${oom ? "**yes**" : "no"}.`,
  ];
  console.log(lines.join("\n"));
  if (out) appendFileSync(out, `${lines.join("\n")}\n`);
} catch (e) {
  failed = true;
  console.error(String(e));
  try {
    console.error(docker("logs", "--tail", "50", NAME));
    console.error(`OOMKilled: ${docker("inspect", "-f", "{{.State.OOMKilled}}", NAME)}`);
  } catch {}
} finally {
  try {
    docker("rm", "-f", NAME);
  } catch {}
  tmdb.close();
}
process.exit(failed ? 1 : 0);
