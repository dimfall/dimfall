// Prepares a fresh Jellyfin or Emby for the real-server test, through its own API: the first-run
// wizard, two people (robin, the admin, and sam), the library from make-library.ts at /media, and
// an API key for Dimfall. Writes what the test needs to the JSON file given.
//
//   REAL_SERVER=jellyfin|emby REAL_SERVER_URL=http://127.0.0.1:8096 \
//     node apps/server/test/real/setup-server.ts <out.json>
//
// The passwords are throwaway values for a container that lives for one CI job.
import { writeFileSync } from "node:fs";
import { LIBRARY } from "./make-library.ts";
import { type Kind, remote } from "./remote.ts";

export const PEOPLE = {
  robin: "robin-real-server-test",
  sam: "sam-real-server-test",
};

const kind = (process.env.REAL_SERVER ?? "jellyfin") as Kind;
const base = process.env.REAL_SERVER_URL ?? "http://127.0.0.1:8096";
const out = process.argv[2];
if (!out) throw new Error("Usage: node apps/server/test/real/setup-server.ts <out.json>");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls until `check` returns something, or fails after `seconds`. */
async function until<T>(what: string, seconds: number, check: () => Promise<T | null | undefined>) {
  const end = Date.now() + seconds * 1000;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await check();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(1000);
  }
  throw new Error(
    `Timed out after ${seconds} s waiting for ${what}${last ? `: ${String(last)}` : ""}`,
  );
}

const anon = remote(kind, base);
const info = await until("the server to answer", 300, async () => {
  const r = await fetch(`${base}/System/Info/Public`);
  // While it starts, the server answers with a placeholder (HTML, or JSON without a version).
  const body = r.ok ? ((await r.json().catch(() => null)) as Record<string, unknown> | null) : null;
  return body?.Version ? body : null;
});
console.log(`${kind} ${String(info.Version)} is up.`);

if (!info.StartupWizardCompleted) {
  await anon.api("POST", "/Startup/Configuration", {
    UICulture: "en-US",
    MetadataCountryCode: "US",
    PreferredMetadataLanguage: "en",
  });
  // The wizard's first person exists once this has been asked for.
  await until("the wizard's first user", 60, () => anon.api("GET", "/Startup/User"));
  await anon.api("POST", "/Startup/User", { Name: "robin", Password: PEOPLE.robin });
  await anon
    .api("POST", "/Startup/RemoteAccess", {
      EnableRemoteAccess: true,
      EnableAutomaticPortMapping: false,
    })
    .catch(() => undefined);
  await anon.api("POST", "/Startup/Complete");
  console.log("Wizard done.");
}

/** Signs in; on Emby the wizard may have left the password empty, so it is set here. */
async function signIn(name: keyof typeof PEOPLE) {
  return until(`${name} to sign in`, 60, async () => {
    try {
      return await anon.signIn(name, PEOPLE[name]);
    } catch (e) {
      const empty = await anon.signIn(name, "").catch(() => null);
      if (!empty) throw e;
      await empty.client.api("POST", `/Users/${empty.userId}/Password`, {
        CurrentPw: "",
        NewPw: PEOPLE[name],
      });
      return anon.signIn(name, PEOPLE[name]);
    }
  });
}

const admin = await signIn("robin");
const users = await admin.client.api<{ Id: string; Name: string }[]>("GET", "/Users");
if (!users.some((u) => u.Name === "sam")) {
  const sam = await admin.client.api<{ Id: string }>("POST", "/Users/New", {
    Name: "sam",
    Password: PEOPLE.sam,
  });
  if (kind === "emby") {
    await admin.client.api("POST", `/Users/${sam.Id}/Password`, {
      CurrentPw: "",
      NewPw: PEOPLE.sam,
    });
  }
}
await signIn("sam");

const folders = await admin.client.api<{ Name: string }[]>("GET", "/Library/VirtualFolders");
for (const [name, type, path] of [
  ["Movies", "movies", "/media/movies"],
  ["Shows", "tvshows", "/media/shows"],
] as const) {
  if (folders.some((f) => f.Name === name)) continue;
  await admin.client.api(
    "POST",
    `/Library/VirtualFolders?name=${name}&collectionType=${type}&paths=${encodeURIComponent(path)}&refreshLibrary=false`,
    { LibraryOptions: { EnableRealtimeMonitor: false } },
  );
}
await admin.client.api("POST", "/Library/Refresh");

// Every title scanned with the IDs from its .nfo (the unknown film with none).
const expected = 2 + 1 + LIBRARY.episodes.length;
await until("the library to be scanned", 300, async () => {
  const items = await admin.client.items(admin.userId);
  const film = items.find((i) => i.Type === "Movie" && i.Name === LIBRARY.film.title);
  const series = items.find((i) => i.Type === "Series" && i.Name === LIBRARY.series.title);
  console.log(`  ${items.length} of ${expected} scanned`);
  return items.length >= expected &&
    film?.ProviderIds?.Tmdb === String(LIBRARY.film.tmdb) &&
    series?.ProviderIds?.Tmdb === String(LIBRARY.series.tmdb)
    ? items
    : null;
});

// Sam may open the shows only, so the two people have different libraries. Emby names a library
// in a policy by its GUID.
const libraries = await admin.client.api<{ Items?: unknown } | { Name: string }[]>(
  "GET",
  kind === "emby" ? "/Library/SelectableMediaFolders" : "/Library/MediaFolders",
);
const list = (Array.isArray(libraries) ? libraries : libraries.Items) as {
  Name: string;
  Id: string;
  Guid?: string;
}[];
const shows = list.find((f) => f.Name === "Shows");
if (!shows) throw new Error("No library of shows to restrict sam to");
const samUser = (await admin.client.api<{ Id: string; Name: string }[]>("GET", "/Users")).find(
  (u) => u.Name === "sam",
);
if (!samUser) throw new Error("No sam");
const { Policy } = await admin.client.api<{ Policy: Record<string, unknown> }>(
  "GET",
  `/Users/${samUser.Id}`,
);
await admin.client.api("POST", `/Users/${samUser.Id}/Policy`, {
  ...Policy,
  EnableAllFolders: false,
  EnabledFolders: [kind === "emby" ? (shows.Guid ?? shows.Id) : shows.Id],
});
console.log("Sam may open the shows only.");

// An API key for Dimfall, as an admin makes one under Dashboard → API keys.
await admin.client.api("POST", "/Auth/Keys?app=Dimfall&App=Dimfall");
const keys = await admin.client.api<{ Items: { AccessToken: string; AppName?: string }[] }>(
  "GET",
  "/Auth/Keys",
);
const apiKey =
  keys.Items.find((k) => k.AppName === "Dimfall")?.AccessToken ?? keys.Items[0]?.AccessToken;
if (!apiKey) throw new Error("No API key was made");

writeFileSync(
  out,
  JSON.stringify(
    { kind, url: base, version: info.Version, name: info.ServerName, apiKey },
    null,
    2,
  ),
);
console.log(`Ready: ${kind} ${String(info.Version)}.`);
