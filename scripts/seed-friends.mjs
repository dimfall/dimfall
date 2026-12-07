// Adds a friend to a local dev instance seeded with seed-demo.mjs: Sam joins through an invite,
// watched a few episodes with you (waiting for your approval), reviews for friends, and shares a
// list. Only for a development instance (self-hosted mode, everyone connected).
//
// Usage: node scripts/seed-friends.mjs [base-url]
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { uuidv7 } from "../packages/core/src/tracking/uuid.ts";

const BASE = process.argv[2] ?? "http://localhost:8080";
const ADMIN_PASSWORD = readFileSync("data/dev-admin-password.txt", "utf8").split(/\r?\n/)[0].trim();
const SAM_FILE = "data/dev-friend-password.txt";

function client() {
  let cookie = "";
  return async function call(method, path, body) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { origin: BASE, cookie, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };
}

async function main() {
  const me = client();
  await me("POST", "/api/auth/sign-in/username", { username: "robin", password: ADMIN_PASSWORD });

  const sam = client();
  let password = existsSync(SAM_FILE) ? readFileSync(SAM_FILE, "utf8").trim() : null;
  if (!password) {
    password = `dev-${randomBytes(9).toString("base64url")}`;
    const inv = await me("POST", "/api/v1/invites", {});
    await sam("POST", `/api/v1/invites/by-token/${inv.token}/accept`, {
      name: "Sam",
      username: "sam",
      password,
    });
    writeFileSync(SAM_FILE, password);
    console.log("Sam joined (password in data/dev-friend-password.txt)");
  }
  await sam("POST", "/api/auth/sign-in/username", { username: "sam", password });

  const friends = await sam("GET", "/api/v1/friends");
  const robin = friends.friends.find((f) => f.username === "robin");
  if (!robin) throw new Error("Robin is not Sam's friend: is everyone connected?");

  const find = async (q, kind) =>
    (await sam("GET", `/api/v1/search?q=${encodeURIComponent(q)}`)).items.find(
      (i) => i.kind === kind && i.title.toLowerCase() === q.toLowerCase(),
    );

  // Watched together: the first episodes of The Bear, waiting for Robin's approval.
  const bear = await find("The Bear", "tv");
  if (bear) {
    const t = await sam("GET", `/api/v1/titles/${encodeURIComponent(bear.key)}`);
    const eps = t.seasons.find((s) => s.number === 1)?.episodes.slice(0, 3) ?? [];
    const at = Date.now() - 2 * 86_400_000;
    await sam("POST", "/api/v1/events", {
      events: eps.map((e, i) => ({
        id: uuidv7(at + i),
        titleKey: bear.key,
        episodeId: e.id,
        watchedAt: new Date(at + i * 1_800_000).toISOString(),
        precision: "exact",
      })),
      with: [robin.id],
    });
    console.log("Sam watched The Bear with Robin (waiting for approval)");
  }

  const reviews = [
    ["Severance", "tv", 5, "The best thing on television. The finale had me pacing.", true],
    ["Dune: Part Two", "movie", 4.5, "See it on the biggest screen you can find.", false],
    ["Andor", "tv", 5, "Slow start, then it never lets go. Season two is even better.", false],
  ];
  for (const [name, kind, rating, text, spoils] of reviews) {
    const hit = await find(name, kind);
    if (!hit) continue;
    await sam("GET", `/api/v1/titles/${encodeURIComponent(hit.key)}`);
    await sam("PATCH", `/api/v1/opinions/${encodeURIComponent(hit.key)}`, {
      titleKey: hit.key,
      at: new Date().toISOString(),
      rating,
      review: { text, containsSpoilers: spoils, visibility: "friends" },
    });
    console.log(`Sam reviewed ${name} for friends`);
  }

  const lists = await sam("GET", "/api/v1/lists");
  if (!lists.items.some((l) => l.name === "Sam's picks for you")) {
    const list = await sam("POST", "/api/v1/lists", {
      name: "Sam's picks for you",
      description: "Things I think you will love.",
    });
    for (const [name, kind] of [
      ["Shrinking", "tv"],
      ["Past Lives", "movie"],
      ["The Holdovers", "movie"],
      ["Slow Horses", "tv"],
    ]) {
      const hit = await find(name, kind);
      if (hit) await sam("POST", `/api/v1/lists/${list.id}/items`, { titleKey: hit.key });
    }
    await sam("PUT", `/api/v1/lists/${list.id}/members/${robin.id}`, { role: "edit" });
    console.log("Sam shared a list with Robin");
  }
  console.log("Done.");
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
