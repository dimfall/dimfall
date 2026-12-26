// A year of believable watching against the demo catalog (scripts/demo/catalog.mjs), through the
// normal API, for the launch screenshots: Robin's Up Next with progress, ratings, reactions and
// reviews, a diary, lists, a watchlist, a connected Jellyfin server, and a friend, Sam, who watched
// a few things together with Robin and shares a list. Dates are relative to now.
//
// As a module: `seedDemo(base, { robin, sam })`, after the setup wizard made Robin. On its own, for
// a fresh demo server (scripts/demo/server.mjs): node scripts/demo/seed.mjs <base-url> <setup-code>
import { randomBytes } from "node:crypto";
import { uuidv7 } from "../../packages/core/src/tracking/uuid.ts";

const DAY = 86_400_000;
const NOW = Date.now();

// A seeded random, so every run makes the same history.
let seed = 20261204;
const rand = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};

/** An evening between 19:30 and 22:30, `daysAgo` days before now, never in the future. */
function evening(daysAgo) {
  const d = new Date(NOW - daysAgo * DAY);
  d.setHours(19 + Math.floor(rand() * 3), 30 + Math.floor(rand() * 29), 0, 0);
  return Math.min(d.getTime(), NOW - 2 * 3_600_000);
}

/** Waits as long as a 429 answer asks (its Retry-After, else ten seconds). */
export async function rateLimited(res) {
  const after = Number(
    typeof res.headers.get === "function"
      ? res.headers.get("retry-after")
      : res.headers()["retry-after"],
  );
  await new Promise((r) =>
    setTimeout(r, (Number.isFinite(after) && after > 0 ? after : 10) * 1000 + 250),
  );
}

export function client(base) {
  let cookie = "";
  return async function call(method, path, body, raw) {
    let res;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(`${base}${path}`, {
        method,
        headers: {
          origin: base,
          cookie,
          ...(raw
            ? { "content-type": "image/jpeg" }
            : body
              ? { "content-type": "application/json" }
              : {}),
        },
        ...(raw ? { body: raw } : body ? { body: JSON.stringify(body) } : {}),
      });
      // Signing in is rate limited; the seed signs in a few times in a row.
      if (res.status !== 429 || attempt > 5) break;
      await rateLimited(res);
    }
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };
}

/**
 * Robin's series: how far (episodes in order), from and to how many days ago, the series rating
 * and a reaction on the last episode.
 */
const SERIES = [
  [110, "all", 340, 300, 5, "loved"],
  [105, "all", 280, 236, 4, "funny"],
  [102, 13, 300, 6, 4.5, "shocked"],
  [103, 8, 300, 48, 4.5, "mind_blown"],
  [104, 25, 330, 6, 4, "funny"],
  [107, 17, 210, 30, 4, null],
  [111, "all", 160, 140, 4, "scary"],
  [112, 16, 220, 150, 3.5, null],
  [106, 8, 245, 200, 4.5, "shocked"],
  [101, 13, 320, 1, 5, "sad"],
  [113, 6, 40, 4, null, "sad"],
  [109, 2, 13, 6, null, "loved"],
  [108, 4, 8, 3, null, "shocked"],
];

/** Robin's films: days ago, rating, reaction, and a second viewing (days ago) for one. */
const FILMS = [
  [218, 10, 4.5, "loved"],
  [217, 20, 5, "mind_blown"],
  [214, 58, 4, "mind_blown"],
  [210, 100, 3, "scary"],
  [212, 128, 3.5, "funny"],
  [207, 168, 4, null],
  [211, 188, 3.5, "sad"],
  [205, 238, 4, "loved"],
  [201, 276, 4.5, null],
  [216, 298, 4, null],
  [208, 318, 3.5, null],
  [209, 332, 5, "sad", 25],
  [204, 342, 3, null],
  [213, 350, 4, "shocked"],
  [203, 262, 4.5, null],
  [206, 214, 5, "loved"],
];

const WANT = ["tv:114", "movie:219", "movie:220", "movie:202", "movie:215"];

const REVIEWS = [
  [
    "tv:110",
    "Three seasons and not a wasted minute. The last episode made me want to go outside and draw a map of my street.",
  ],
  ["movie:209", "I watch this every December now. Bring tissues and a blanket."],
];

const LISTS = [
  [
    "Sea stories",
    "Harbours, ferries and lighthouses.",
    ["tv:101", "tv:102", "tv:111", "movie:202", "movie:216", "tv:105"],
  ],
  ["Best of the year", "", ["movie:217", "tv:110", "movie:209", "tv:101", "movie:206", "tv:103"]],
  [
    "Rainy Sunday",
    "Something to watch under a blanket.",
    ["movie:218", "tv:104", "movie:212", "tv:112"],
  ],
];

/** Every aired episode of a series, in order (specials left out). */
async function aired(call, key) {
  const title = await call("GET", `/api/v1/titles/${encodeURIComponent(key)}`);
  return title.seasons
    .filter((s) => s.number > 0)
    .flatMap((s) => s.episodes)
    .filter((e) => e.airDate && Date.parse(e.airDate) < NOW);
}

/** Viewings spread from `from` to `to` days ago, each at least a day after the episode aired. */
function viewings(key, episodes, from, to) {
  const events = [];
  let last = 0;
  for (const [i, e] of episodes.entries()) {
    const planned = from - ((from - to) * i) / Math.max(1, episodes.length - 1);
    const airedAgo = (NOW - Date.parse(e.airDate)) / DAY - 1;
    let at = evening(Math.max(to, Math.min(planned, airedAgo)));
    // Two or three in one evening now and then: a little later than the one before.
    if (at <= last) at = last + (45 + Math.floor(rand() * 20)) * 60_000;
    last = at;
    events.push({
      id: uuidv7(at),
      titleKey: key,
      episodeId: e.id,
      watchedAt: new Date(at).toISOString(),
      precision: "exact",
    });
  }
  return events;
}

async function opinion(call, target, titleKey, at, fields) {
  await call("PATCH", `/api/v1/opinions/${encodeURIComponent(target)}`, {
    titleKey,
    at: new Date(at).toISOString(),
    ...fields,
  });
}

async function photo(call, tmdb, n) {
  const bytes = new Uint8Array(await (await fetch(`${tmdb}/demo/avatar/${n}.jpg`)).arrayBuffer());
  await call("PUT", "/api/v1/me/avatar", null, bytes);
}

/**
 * Fills the instance. `robin` is the admin the wizard made ({ username, password }); Sam is made
 * here through an invite. `tmdb` is the demo TMDB's address (for the profile photos).
 */
export async function seedDemo(base, { robin, tmdb, jellyfin, log = console.log }) {
  const me = client(base);
  await me("POST", "/api/auth/sign-in/username", robin);
  await me("PATCH", "/api/v1/me/preferences", {
    spoilerShield: false,
    country: "GB",
    timezone: "Europe/London",
    services: [6001, 6002, 6004],
    onboarded: true,
    showcase: {
      movies: ["movie:217", "movie:209", "movie:206", "movie:218"],
      series: ["tv:110", "tv:101", "tv:103", "tv:102"],
    },
  });
  await photo(me, tmdb, 0);

  for (const [id, howFar, from, to, rating, reaction] of SERIES) {
    const key = `tv:${id}`;
    const all = await aired(me, key);
    const eps = howFar === "all" ? all : all.slice(0, howFar);
    const events = viewings(key, eps, from, to);
    for (let i = 0; i < events.length; i += 500) {
      await me("POST", "/api/v1/events", { events: events.slice(i, i + 500) });
    }
    const last = events.at(-1);
    const lastAt = Date.parse(last.watchedAt);
    if (rating != null) await opinion(me, key, key, lastAt, { rating });
    if (reaction) await opinion(me, `episode:${last.episodeId}`, key, lastAt, { reaction });
    for (const e of events.filter(() => rand() < 0.15).slice(0, 3)) {
      const pick = ["loved", "shocked", "funny", "mind_blown", "sad"][Math.floor(rand() * 5)];
      await opinion(me, `episode:${e.episodeId}`, key, Date.parse(e.watchedAt), { reaction: pick });
    }
  }
  log(`  ${SERIES.length} series`);

  for (const [id, ago, rating, reaction, again] of FILMS) {
    const key = `movie:${id}`;
    await me("GET", `/api/v1/titles/${encodeURIComponent(key)}`);
    const times = [evening(ago), ...(again ? [evening(again)] : [])];
    await me("POST", "/api/v1/events", {
      events: times.map((at) => ({
        id: uuidv7(at),
        titleKey: key,
        episodeId: null,
        watchedAt: new Date(at).toISOString(),
        precision: "exact",
      })),
    });
    await opinion(me, key, key, times[0], { rating, ...(reaction ? { reaction } : {}) });
  }
  log(`  ${FILMS.length} films`);

  for (const key of WANT) {
    await me("GET", `/api/v1/titles/${encodeURIComponent(key)}`);
    await me("PATCH", `/api/v1/library/titles/${encodeURIComponent(key)}`, { status: "want" });
  }
  for (const [key, text] of REVIEWS) {
    await opinion(me, key, key, NOW - 20 * DAY, {
      review: { text, containsSpoilers: false, visibility: "friends" },
    });
  }
  // Orchard Street was put on hold.
  await me("PATCH", "/api/v1/library/titles/tv%3A112", { status: "paused" });

  for (const [name, description, keys] of LISTS) {
    const list = await me("POST", "/api/v1/lists", {
      name,
      ...(description ? { description } : {}),
    });
    for (const titleKey of keys) await me("POST", `/api/v1/lists/${list.id}/items`, { titleKey });
  }
  log(`  watchlist, reviews and ${LISTS.length} lists`);

  // Sam joins through an invite; on a self-hosted instance everyone is connected.
  const sam = client(base);
  const samLogin = { username: "sam", password: `demo-${randomBytes(9).toString("base64url")}` };
  const invite = await me("POST", "/api/v1/invites", {});
  await sam("POST", `/api/v1/invites/by-token/${invite.token}/accept`, {
    name: "Sam",
    ...samLogin,
  });
  await sam("POST", "/api/auth/sign-in/username", samLogin);
  await sam("PATCH", "/api/v1/me/preferences", {
    country: "GB",
    timezone: "Europe/London",
    onboarded: true,
  });
  await photo(sam, tmdb, 1);
  const robinId = (await sam("GET", "/api/v1/friends")).friends.find(
    (f) => f.username === robin.username,
  )?.id;
  const samId = (await me("GET", "/api/v1/friends")).friends.find((f) => f.username === "sam")?.id;
  if (!robinId || !samId)
    throw new Error("Robin and Sam are not connected: is everyone connected?");

  // Sam's own watching, some of it with Robin.
  for (const [id, howFar, from, to] of [
    [104, 25, 330, 6],
    [101, 8, 200, 120],
    [109, 2, 13, 6],
  ]) {
    const key = `tv:${id}`;
    const eps = (await aired(sam, key)).slice(0, howFar);
    await sam("POST", "/api/v1/events", { events: viewings(key, eps, from, to) });
  }
  for (const [id, ago, rating] of [
    [217, 20, 4.5],
    [214, 60, 4],
    [218, 10, 5],
  ]) {
    const key = `movie:${id}`;
    await sam("GET", `/api/v1/titles/${encodeURIComponent(key)}`);
    const at = evening(ago);
    await sam("POST", "/api/v1/events", {
      events: [
        {
          id: uuidv7(at),
          titleKey: key,
          episodeId: null,
          watchedAt: new Date(at).toISOString(),
          precision: "exact",
        },
      ],
    });
    await opinion(sam, key, key, at, { rating });
  }
  // Watched together: Robin marked Birchlight with Sam, and Sam says yes.
  const birch = evening(3);
  await me("POST", "/api/v1/events", {
    events: [
      {
        id: uuidv7(birch),
        titleKey: "movie:218",
        episodeId: null,
        watchedAt: new Date(birch).toISOString(),
        precision: "exact",
      },
    ],
    with: [samId],
  });
  const asks = (await sam("GET", "/api/v1/notifications")).items.flatMap(
    (i) => i.together?.ids ?? [],
  );
  if (asks.length) await sam("POST", "/api/v1/together/answer", { ids: asks, approve: true });
  // And Sam says they watched Wild Clementine with Robin last night: waiting for Robin.
  await sam("GET", "/api/v1/titles/movie%3A215");
  const clementine = evening(1);
  await sam("POST", "/api/v1/events", {
    events: [
      {
        id: uuidv7(clementine),
        titleKey: "movie:215",
        episodeId: null,
        watchedAt: new Date(clementine).toISOString(),
        precision: "exact",
      },
    ],
    with: [robinId],
  });
  await opinion(sam, "tv:104", "tv:104", NOW - 5 * DAY, {
    rating: 4.5,
    review: {
      text: "The best half hour on television. Season three's dinner rush episode is a masterpiece of chaos.",
      containsSpoilers: false,
      visibility: "friends",
    },
  });
  const shared = await sam("POST", "/api/v1/lists", {
    name: "Sam's picks for you",
    description: "Things I think you will love.",
  });
  for (const titleKey of ["tv:106", "movie:211", "movie:202", "tv:113"]) {
    await sam("POST", `/api/v1/lists/${shared.id}/items`, { titleKey });
  }
  await sam("PUT", `/api/v1/lists/${shared.id}/members/${robinId}`, { role: "edit" });
  log("  Sam, with watched together and a shared list");

  // The living-room Jellyfin, with Robin and Sam linked.
  const server = await me("POST", "/api/v1/media-servers", {
    kind: "jellyfin",
    url: jellyfin,
    // The fake Jellyfin takes any key.
    apiKey: "demo".repeat(4),
  });
  const serverId = server.servers[0]?.id;
  if (serverId) {
    await me(
      "PUT",
      `/api/v1/media-servers/${serverId}/links/${(await me("GET", "/api/auth/get-session")).user.id}`,
      { remoteUserId: "4f2a9c01" },
    );
    await me("PUT", `/api/v1/media-servers/${serverId}/links/${samId}`, {
      remoteUserId: "7b3e5d02",
    });
    log("  a Jellyfin server with two linked people");
    // The first look at its library runs as a job.
    for (let i = 0; i < 100; i++) {
      if ((await me("GET", "/api/v1/my-server?limit=1")).state === "ready") break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  // The update check on, and the (fake) newer release found.
  await me("PATCH", "/api/v1/instance/updates", { enabled: true });
  await me("POST", "/api/v1/instance/updates/check");
  return { sam: samLogin, samId };
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll("\\", "/").replace(/^\//, "")}`) {
  const [base = "http://127.0.0.1:8093", code] = process.argv.slice(2);
  const robin = { username: "robin", password: "demo-password-1" };
  if (code) {
    await client(base)("POST", "/api/v1/setup", { name: "Robin", ...robin, code });
  }
  await seedDemo(base, {
    robin,
    tmdb: `http://127.0.0.1:${process.env.DEMO_TMDB_PORT ?? 8094}`,
    jellyfin: `http://localhost:${process.env.DEMO_JELLYFIN_PORT ?? 8096}`,
  });
  console.log(`Done. Sign in as ${robin.username} / ${robin.password}`);
}
