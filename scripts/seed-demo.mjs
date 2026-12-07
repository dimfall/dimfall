// Fills a local dev instance with a believable year of watching, through the normal API: real
// titles from TMDB (the server needs a key), viewings spread over the past months, ratings,
// reactions, a watchlist and lists. Only for a development instance.
//
// Usage: node scripts/seed-demo.mjs [base-url] [username] [password-file]
// Defaults: http://localhost:8080, robin, data/dev-admin-password.txt (first line).

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:8080";
const USER = process.argv[3] ?? "robin";
// SEED_ONLY=Dark,Heat limits a run to those titles (to add or fix a few).
const ONLY = process.env.SEED_ONLY?.split(",").map((s) => s.trim());
const wanted = (name) => !ONLY || ONLY.includes(name);
const PASSWORD = readFileSync(process.argv[4] ?? "data/dev-admin-password.txt", "utf8")
  .split(/\r?\n/)[0]
  .trim();

let cookie = "";
async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      origin: BASE,
      cookie,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

// A seeded random, so a second run makes the same history (events are idempotent by ID).
let seed = 20261021;
const rand = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
const pick = (xs) => xs[Math.floor(rand() * xs.length)];

/** A UUIDv7 for the given time, with seeded random bits. */
function uuidv7(ms) {
  const b = randomBytes(16);
  for (let i = 6; i < 16; i++) b[i] = Math.floor(rand() * 256);
  const t = BigInt(ms);
  for (let i = 0; i < 6; i++) b[i] = Number((t >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = 0x70 | (b[6] & 0x0f);
  b[8] = 0x80 | (b[8] & 0x3f);
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const DAY = 86_400_000;
const NOW = Date.now();
/** An evening between 19:00 and 23:30 on the day `daysAgo` before now. */
function evening(daysAgo) {
  const d = new Date(NOW - daysAgo * DAY);
  d.setHours(19 + Math.floor(rand() * 4), Math.floor(rand() * 60), 0, 0);
  return Math.min(d.getTime(), NOW - 3_600_000);
}

async function find(query, kind) {
  const r = await call("GET", `/api/v1/search?q=${encodeURIComponent(query)}`);
  // The exact name first: "Dark" is the German series, not "Dark Shadows".
  const same = (i) => i.kind === kind && i.title.toLowerCase() === query.toLowerCase();
  const hit = r.items.find(same) ?? r.items.find((i) => i.kind === kind) ?? null;
  if (!hit) console.warn(`  not found: ${query}`);
  return hit;
}

const SERIES = [
  // [name, how far: "all" | number of episodes watched, start days ago, rating, reaction]
  ["Severance", "all", 260, 5, "mind_blown"],
  ["The Bear", "all", 230, 4.5, "loved"],
  ["Shōgun", "all", 200, 5, "loved"],
  ["Slow Horses", 14, 180, 4.5, "funny"],
  ["The Last of Us", "all", 290, 4, "sad"],
  ["Andor", "all", 150, 5, "loved"],
  ["Succession", 22, 320, 4.5, "shocked"],
  ["Dark", "all", 380, 4.5, "mind_blown"],
  ["The White Lotus", 9, 120, 4, "shocked"],
  ["Silo", 8, 70, 4, null],
  ["Fallout", 5, 40, 4, "funny"],
  ["Arcane", "all", 100, 5, "loved"],
  ["Only Murders in the Building", 12, 60, 3.5, "funny"],
  ["Ted Lasso", "all", 420, 4, "loved"],
  ["Breaking Bad", 31, 150, 5, "shocked"],
  ["The Penguin", 3, 12, null, null],
  ["Stranger Things", "all", 500, 3.5, "scary"],
  ["Mr. Robot", 6, 25, null, null],
];

const FILMS = [
  ["Dune: Part Two", 210, 4.5, "mind_blown"],
  ["Oppenheimer", 330, 4.5, null],
  ["Past Lives", 160, 5, "sad"],
  ["Everything Everywhere All at Once", 400, 5, "mind_blown"],
  ["The Holdovers", 280, 4, "loved"],
  ["Poor Things", 190, 4, "funny"],
  ["Anatomy of a Fall", 175, 4.5, null],
  ["Spider-Man: Across the Spider-Verse", 240, 4.5, "loved"],
  ["Blade Runner 2049", 90, 5, null],
  ["Interstellar", 55, 5, "mind_blown"],
  ["Parasite", 310, 5, "shocked"],
  ["Whiplash", 140, 4.5, null],
  ["La La Land", 30, 4, "sad"],
  ["The Zone of Interest", 110, 4, null],
  ["Inside Out 2", 80, 4, "loved"],
  ["Furiosa: A Mad Max Saga", 130, 3.5, null],
  ["Challengers", 95, 4, "funny"],
  ["Civil War", 65, 3.5, "scary"],
  ["Conclave", 20, 4, null],
  ["The Substance", 9, 3.5, "scary"],
  ["Arrival", 45, 4.5, "mind_blown"],
  ["The Grand Budapest Hotel", 15, 4.5, "funny"],
  ["Heat", 5, 4.5, null],
  ["Alien: Romulus", 35, 3, "scary"],
];

const WANT = [
  ["Nosferatu", "movie"],
  ["The Brutalist", "movie"],
  ["Anora", "movie"],
  ["Perfect Days", "movie"],
  ["Sinners", "movie"],
  ["True Detective", "tv"],
  ["Shrinking", "tv"],
  ["The Expanse", "tv"],
  ["Pachinko", "tv"],
];

const LISTS = [
  [
    "Movie night",
    "Crowd pleasers for a night in.",
    [
      "Dune: Part Two",
      "Spider-Man: Across the Spider-Verse",
      "The Grand Budapest Hotel",
      "Challengers",
      "Heat",
    ],
  ],
  [
    "Mind-bending",
    "Films and series that stay with you.",
    [
      "Arrival",
      "Interstellar",
      "Everything Everywhere All at Once",
      "Blade Runner 2049",
      "Severance",
      "Dark",
    ],
  ],
  [
    "Comfort rewatches",
    "",
    ["Ted Lasso", "The Grand Budapest Hotel", "La La Land", "Inside Out 2"],
  ],
];

async function opinion(target, titleKey, at, rating, reaction) {
  if (rating == null && reaction == null) return;
  await call("PATCH", `/api/v1/opinions/${encodeURIComponent(target)}`, {
    titleKey,
    at: new Date(at).toISOString(),
    ...(rating != null ? { rating } : {}),
    ...(reaction ? { reaction } : {}),
  });
}

async function main() {
  await call("POST", "/api/auth/sign-in/username", { username: USER, password: PASSWORD });
  console.log(`Signed in as ${USER} at ${BASE}`);
  const keys = new Map();

  for (const [name, howFar, startAgo, rating, reaction] of SERIES) {
    if (!wanted(name)) continue;
    const hit = await find(name, "tv");
    if (!hit) continue;
    keys.set(name, hit.key);
    const title = await call("GET", `/api/v1/titles/${encodeURIComponent(hit.key)}`);
    const aired = title.seasons
      .filter((s) => s.number > 0)
      .flatMap((s) => s.episodes)
      .filter((e) => e.airDate && Date.parse(e.airDate) < NOW);
    const count = howFar === "all" ? aired.length : Math.min(howFar, aired.length);
    // Sittings of one to three episodes, every one to four days, from the start onwards.
    let ago = startAgo;
    const events = [];
    for (let i = 0; i < count; ) {
      const sitting = 1 + Math.floor(rand() * 3);
      const base = evening(Math.max(ago, 0));
      for (let j = 0; j < sitting && i < count; j++, i++) {
        const at = base + j * 55 * 60_000;
        events.push({
          id: uuidv7(at),
          titleKey: hit.key,
          episodeId: aired[i].id,
          watchedAt: new Date(at).toISOString(),
          precision: "exact",
        });
      }
      ago -= 1 + Math.floor(rand() * 4);
      if (ago < 1) ago = 1;
    }
    for (let i = 0; i < events.length; i += 500) {
      await call("POST", "/api/v1/events", { events: events.slice(i, i + 500) });
    }
    const last = events.at(-1);
    // A series takes a rating; reactions belong to episodes and films.
    if (last) await opinion(hit.key, hit.key, Date.parse(last.watchedAt), rating, null);
    if (last && reaction) {
      await opinion(
        `episode:${last.episodeId}`,
        hit.key,
        Date.parse(last.watchedAt),
        null,
        reaction,
      );
    }
    // A reaction on a few episodes along the way.
    for (const e of events.filter(() => rand() < 0.12).slice(0, 4)) {
      await opinion(
        `episode:${e.episodeId}`,
        hit.key,
        Date.parse(e.watchedAt),
        null,
        pick(["loved", "shocked", "funny", "mind_blown", "sad"]),
      );
    }
    console.log(`  ${title.title}: ${events.length} of ${aired.length} episodes`);
  }

  for (const [name, ago, rating, reaction] of FILMS) {
    if (!wanted(name)) continue;
    const hit = await find(name, "movie");
    if (!hit) continue;
    keys.set(name, hit.key);
    await call("GET", `/api/v1/titles/${encodeURIComponent(hit.key)}`);
    const at = evening(ago);
    await call("POST", "/api/v1/events", {
      events: [
        {
          id: uuidv7(at),
          titleKey: hit.key,
          episodeId: null,
          watchedAt: new Date(at).toISOString(),
          precision: "exact",
        },
      ],
    });
    await opinion(hit.key, hit.key, at, rating, reaction);
    console.log(`  ${hit.title}`);
  }

  for (const [name, kind] of WANT) {
    if (!wanted(name)) continue;
    const hit = await find(name, kind);
    if (!hit) continue;
    keys.set(name, hit.key);
    await call("GET", `/api/v1/titles/${encodeURIComponent(hit.key)}`);
    await call("PATCH", `/api/v1/library/titles/${encodeURIComponent(hit.key)}`, {
      status: "want",
    });
    console.log(`  want: ${hit.title}`);
  }

  const existing = await call("GET", "/api/v1/lists");
  for (const [name, description, titles] of LISTS) {
    if (ONLY) break;
    if ((existing.items ?? existing).some?.((l) => l.name === name)) continue;
    const list = await call("POST", "/api/v1/lists", {
      name,
      ...(description ? { description } : {}),
    });
    for (const t of titles) {
      const key = keys.get(t);
      if (key) await call("POST", `/api/v1/lists/${list.id}/items`, { titleKey: key });
    }
    console.log(`  list: ${name}`);
  }
  console.log("Done.");
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
