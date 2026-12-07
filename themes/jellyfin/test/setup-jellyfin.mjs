// Prepares a fresh Jellyfin for the theme's test (engineering §15), through Jellyfin's own API:
// the first-run wizard, two people with pictures, the libraries from make-media.mjs, the cast's
// photos, a collection, things watched, half-watched and favourite (so Continue Watching and Next
// Up fill), and the theme as the server's custom CSS. Writes what the Playwright test needs to
// test-results/jellyfin.json.
//
//   JELLYFIN_URL=http://127.0.0.1:8096 THEME_URL=http://127.0.0.1:8097/dimfall.css \
//     node themes/jellyfin/test/setup-jellyfin.mjs <media dir on this machine>
//
// The media folder is mounted in the container at /media. The passwords are throwaway test values
// for a container that lives for one CI job.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AVATARS, COLLECTION, FILMS, PEOPLE, SERIES } from "./make-media.mjs";

const base = process.env.JELLYFIN_URL ?? "http://127.0.0.1:8096";
const themeUrl = process.env.THEME_URL ?? "http://127.0.0.1:8097/dimfall.css";
const mediaDir = process.argv[2];
export const PASSWORD = "dimfall-theme-test";
const out = fileURLToPath(new URL("../test-results/", import.meta.url));

const client =
  'Client="Dimfall theme test", Device="CI", DeviceId="dimfall-theme-ci", Version="1.0.0"';
let token = "";

async function api(method, path, body, { raw = false, type = "application/json" } = {}) {
  const auth = `MediaBrowser ${client}${token ? `, Token="${token}"` : ""}`;
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: auth, ...(body === undefined ? {} : { "Content-Type": type }) },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Polls until `check` returns something, or fails after `seconds`. */
async function until(what, seconds, check) {
  const end = Date.now() + seconds * 1000;
  let last;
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
    `Timed out after ${seconds} s waiting for ${what}${last ? `: ${last.message}` : ""}`,
  );
}

const info = await until("Jellyfin to answer", 240, async () => {
  const r = await fetch(`${base}/System/Info/Public`);
  // While it starts, Jellyfin answers with a placeholder (HTML, or JSON without a version).
  const body = r.ok ? await r.json().catch(() => null) : null;
  return body?.Version ? body : null;
});
console.log(`Jellyfin ${info.Version} is up.`);

if (!info.StartupWizardCompleted) {
  await api("POST", "/Startup/Configuration", {
    ServerName: "Jellyfin",
    UICulture: "en-US",
    MetadataCountryCode: "US",
    PreferredMetadataLanguage: "en",
  });
  // The wizard's first person exists once this has been asked for.
  await until("the wizard's first user", 60, () => api("GET", "/Startup/User"));
  await api("POST", "/Startup/User", { Name: AVATARS[0][0], Password: PASSWORD });
  await api("POST", "/Startup/RemoteAccess", {
    EnableRemoteAccess: true,
    EnableAutomaticPortMapping: false,
  });
  await api("POST", "/Startup/Complete");
  console.log("Wizard done.");
}

const signIn = async (name) =>
  until(`${name} to sign in`, 60, () =>
    api("POST", "/Users/AuthenticateByName", { Username: name, Pw: PASSWORD }),
  );
const session = await signIn(AVATARS[0][0]);
token = session.AccessToken;
const userId = session.User.Id;

// A second person, and both shown on the sign-in screen with their picture.
const users = await api("GET", "/Users");
const second =
  users.find((u) => u.Name === AVATARS[1][0]) ??
  (await api("POST", "/Users/New", { Name: AVATARS[1][0], Password: PASSWORD }));
for (const [name] of AVATARS) {
  const user = name === AVATARS[0][0] ? session.User : second;
  const { Policy } = await api("GET", `/Users/${user.Id}`);
  await api("POST", `/Users/${user.Id}/Policy`, { ...Policy, IsHidden: false });
  const picture = readFileSync(join(mediaDir, "avatars", `${name}.jpg`)).toString("base64");
  await api("POST", `/UserImage?userId=${user.Id}`, picture, { raw: true, type: "image/jpeg" });
}

const folders = await api("GET", "/Library/VirtualFolders");
for (const [name, type, path] of [
  ["Movies", "movies", "/media/movies"],
  ["Shows", "tvshows", "/media/shows"],
]) {
  if (folders.some((f) => f.Name === name)) continue;
  await api(
    "POST",
    `/Library/VirtualFolders?name=${name}&collectionType=${type}&refreshLibrary=false`,
    {
      LibraryOptions: {
        PathInfos: [{ Path: path }],
        EnableRealtimeMonitor: false,
        EnableChapterImageExtraction: false,
        ExtractChapterImagesDuringLibraryScan: false,
        EnableTrickplayImageExtraction: false,
        ExtractTrickplayImagesDuringLibraryScan: false,
      },
    },
  );
}
await api("POST", "/Library/Refresh");

// Every title by the name its .nfo gives it, with its poster, and the films and series also with
// their backdrop and logo: the title page is the theme's showcase, so missing art fails here.
const query =
  `/Items?userId=${userId}&Recursive=true&IncludeItemTypes=Movie,Episode,Series,Season` +
  "&Fields=ParentId,SeriesId&EnableImageTypes=Primary,Backdrop,Logo";
const expected = [
  ...FILMS.map((f) => `Movie ${f.title}`),
  ...SERIES.flatMap((s) => [
    `Series ${s.title}`,
    ...s.seasons.flatMap((episodes) => episodes.map((name) => `Episode ${name}`)),
  ]),
];
const items = await until("the libraries to be scanned with their artwork", 300, async () => {
  const r = await api("GET", query);
  const complete = (i) =>
    i.ImageTags?.Primary &&
    (i.Type === "Episode" || (i.BackdropImageTags?.length > 0 && i.ImageTags?.Logo));
  const ready = new Set(r.Items.filter(complete).map((i) => `${i.Type} ${i.Name}`));
  const missing = expected.filter((e) => !ready.has(e));
  console.log(
    `  ${expected.length - missing.length} of ${expected.length} scanned${missing.length ? `; waiting for ${missing.slice(0, 6).join(", ")}` : ""}`,
  );
  return missing.length ? null : r.Items;
});
const byName = (name, type, series) => {
  const item = items.find(
    (i) => i.Name === name && i.Type === type && (!series || i.SeriesId === series.Id),
  );
  if (!item) throw new Error(`${type} ${name} not found`);
  return item;
};

// The cast with their photos (Jellyfin made the people from the .nfo files).
const persons = await until("the cast", 60, async () => {
  const r = await api("GET", `/Persons?userId=${userId}`);
  return PEOPLE.every(([name]) => r.Items.some((p) => p.Name === name)) ? r.Items : null;
});
const image = (file) => readFileSync(join(mediaDir, file)).toString("base64");
for (const [name] of PEOPLE) {
  const person = persons.find((p) => p.Name === name);
  await api("POST", `/Items/${person.Id}/Images/Primary`, image(`people/${name}.jpg`), {
    raw: true,
    type: "image/jpeg",
  });
}

const film = (title) => byName(title, "Movie");
const [northbound, bloom] = SERIES.map((s) => byName(s.title, "Series"));
const episode = (series, s, e) =>
  byName(SERIES.find((x) => x.title === series.Name).seasons[s - 1][e - 1], "Episode", series);

// Watched and favourites, and some started part-way (Continue Watching), with Next Up after them.
for (const item of [
  film("The Lantern Keepers"),
  film("Paper Moons"),
  film("Ember Season"),
  episode(northbound, 1, 1),
  episode(bloom, 1, 1),
  episode(bloom, 1, 2),
]) {
  await api("POST", `/UserPlayedItems/${item.Id}?userId=${userId}`);
}
for (const item of [film("Salt and Static"), film("Glass Orchard"), northbound]) {
  await api("POST", `/UserFavoriteItems/${item.Id}?userId=${userId}`);
}
for (const [item, seconds] of [
  [film("Northbound Lights"), 240],
  [episode(northbound, 1, 2), 330],
  [film("Satellite Hearts"), 420],
]) {
  await api("POST", `/PlayingItems/${item.Id}?userId=${userId}&canSeek=true`);
  await api("DELETE", `/PlayingItems/${item.Id}?userId=${userId}&positionTicks=${seconds * 1e7}`);
}

// A collection of three films, with its own poster.
const boxSets = await api(
  "GET",
  `/Items?userId=${userId}&Recursive=true&IncludeItemTypes=BoxSet&SearchTerm=${encodeURIComponent(COLLECTION.name)}`,
);
const collection =
  boxSets.Items[0] ??
  (await api(
    "POST",
    `/Collections?Name=${encodeURIComponent(COLLECTION.name)}&Ids=${COLLECTION.films.map((t) => film(t).Id).join(",")}`,
  ));
await api("POST", `/Items/${collection.Id}/Images/Primary`, image("extras/collection.jpg"), {
  raw: true,
  type: "image/jpeg",
});

await api("POST", "/System/Configuration/branding", {
  LoginDisclaimer: "",
  CustomCss: `@import url("${themeUrl}");\n`,
  SplashscreenEnabled: false,
});
const css = await fetch(`${base}/Branding/Css.css`).then((r) => r.text());
if (!css.includes(themeUrl)) throw new Error("The custom CSS did not stick");

const movies = (await api("GET", "/Library/VirtualFolders")).find((f) => f.Name === "Movies");
const season = items.find(
  (i) => i.Type === "Season" && i.SeriesId === northbound.Id && i.IndexNumber === 1,
);
mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, "jellyfin.json"),
  JSON.stringify(
    {
      url: base,
      version: info.Version,
      user: AVATARS[0][0],
      password: PASSWORD,
      ids: {
        movies: movies.ItemId,
        watched: film("The Lantern Keepers").Id,
        halfway: film("Northbound Lights").Id,
        film: film("Satellite Hearts").Id,
        series: northbound.Id,
        season: season?.Id ?? "",
        episode: episode(northbound, 1, 2).Id,
        collection: collection.Id,
        person: persons.find((p) => p.Name === PEOPLE[0][0]).Id,
      },
    },
    null,
    2,
  ),
);
console.log(`Ready: Jellyfin ${info.Version} with the theme from ${themeUrl}.`);
