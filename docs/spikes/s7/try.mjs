// Run by run.sh, inside the test network.
const key = process.env.KEY;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = (host, port) => async (method, path, body) => {
  const r = await fetch(`http://dfarr-${host}:${port}/api/v3${path}`, {
    method,
    headers: { "x-api-key": key, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text.slice(0, 200);
  }
  return { status: r.status, json };
};
const S = api("sonarr", 8989);
const R = api("radarr", 7878);
const errors = (r) =>
  Array.isArray(r.json)
    ? r.json.map((e) => `${e.propertyName}/${e.errorCode}: ${e.errorMessage}`)
    : (r.json?.message ?? r.json);
const say = (what, v) => console.log(`${what}: ${typeof v === "string" ? v : JSON.stringify(v)}`);

for (const [name, call] of [
  ["Sonarr", S],
  ["Radarr", R],
]) {
  for (let i = 0; ; i++) {
    const r = await call("GET", "/system/status").catch(() => null);
    if (r?.status === 200) {
      say(name, r.json.version);
      break;
    }
    if (i > 60) throw new Error(`${name} did not start: ${r?.status}`);
    await sleep(1000);
  }
}

console.log("\n# Settings");
for (const [name, call] of [
  ["Sonarr", S],
  ["Radarr", R],
]) {
  for (const path of ["/lib-a", "/lib-b"]) {
    const r = await call("POST", "/rootfolder", { path });
    if (r.status >= 400) say(`${name} folder ${path}`, errors(r));
  }
  const folders = await call("GET", "/rootfolder");
  say(`${name} folders`, folders.json.map((f) => ({ path: f.path, accessible: f.accessible })));
  const profiles = await call("GET", "/qualityprofile");
  say(`${name} profiles`, profiles.json.map((p) => `${p.id} ${p.name}`).join(", "));
}

console.log("\n# Radarr: a film (TMDB 10378)");
const film = {
  tmdbId: 10378,
  title: "Big Buck Bunny",
  qualityProfileId: 1,
  rootFolderPath: "/lib-a",
  monitored: true,
  addOptions: { searchForMovie: true },
};
{
  const a = await R("POST", "/movie", film);
  say("add", [a.status, a.json.title ?? errors(a), a.json.path, a.json.monitored, a.json.minimumAvailability]);
  const again = await R("POST", "/movie", film);
  say("add again", [again.status, errors(again)]);
  await sleep(4000);
  const commands = await R("GET", "/command");
  say("searches", commands.json.filter((c) => /Search/.test(c.name)).map((c) => `${c.name} ${c.status}`));
  const id = a.json.id;
  const found = (await R("GET", "/movie?tmdbId=10378")).json[0];
  await R("PUT", `/movie/${id}`, { ...found, monitored: false, qualityProfileId: 4 });
  const editor = await R("PUT", "/movie/editor", { movieIds: [id], monitored: true });
  const now = (await R("GET", "/movie?tmdbId=10378")).json[0];
  say("switch on through the editor", [editor.status, now.monitored, `profile ${now.qualityProfileId}`, now.path]);
  const s = await R("POST", "/command", { name: "MoviesSearch", movieIds: [id] });
  say("search command", [s.status, s.json.name]);
  const gone = await R("POST", "/movie", { ...film, tmdbId: 45745, title: "Sintel", rootFolderPath: "/nowhere" });
  say("folder that is not there", [gone.status, gone.json.path ?? errors(gone)]);
  const profile = await R("POST", "/movie", { ...film, tmdbId: 133701, title: "Tears of Steel", qualityProfileId: 99 });
  say("profile that is not there", [profile.status, errors(profile)]);
  const unknown = await R("POST", "/movie", { ...film, tmdbId: 999999999, title: "Nothing" });
  say("film that does not exist", [unknown.status, errors(unknown)]);
}

const seasons = async (tvdbId) => {
  const s = (await S("GET", `/series?tvdbId=${tvdbId}`)).json[0];
  const eps = (await S("GET", `/episode?seriesId=${s.id}`)).json;
  const by = {};
  for (const e of eps) {
    by[e.seasonNumber] ??= [0, 0];
    by[e.seasonNumber][1]++;
    if (e.monitored) by[e.seasonNumber][0]++;
  }
  return {
    series: s,
    text: `series ${s.monitored ? "on" : "off"}; ${s.seasons
      .map((x) => `S${x.seasonNumber} ${x.monitored ? "on" : "off"} ${(by[x.seasonNumber] ?? [0, 0]).join("/")}`)
      .join(", ")}; new seasons ${s.monitorNewItems}; profile ${s.qualityProfileId}; ${s.path}`,
  };
};
const settled = async () => {
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    const c = (await S("GET", "/command")).json;
    if (!c.some((x) => ["queued", "started"].includes(x.status))) return;
  }
};
const add = async (tvdbId, title, wanted, extra) => {
  const look = await S("GET", `/series/lookup?term=tvdb:${tvdbId}`);
  const known = look.json[0];
  if (!known) return { status: look.status, json: "lookup found nothing" };
  return S("POST", "/series", {
    tvdbId,
    title: known.title ?? title,
    qualityProfileId: 1,
    rootFolderPath: "/lib-a",
    seasonFolder: true,
    monitored: true,
    seasons: known.seasons.map((s) => ({ seasonNumber: s.seasonNumber, monitored: wanted.includes(s.seasonNumber) })),
    ...extra,
  });
};

console.log("\n# Sonarr: only season 2 of a series, per way of asking");
const ways = [
  ["no monitor option", 81189, "Breaking Bad", {}],
  ["monitor: unknown", 121361, "Game of Thrones", { addOptions: { monitor: "unknown", searchForMissingEpisodes: true } }],
  ["monitor: none", 273181, "Better Call Saul", { addOptions: { monitor: "none" } }],
  ["no option, new seasons none", 305288, "Stranger Things", { monitorNewItems: "none", addOptions: { searchForMissingEpisodes: true } }],
];
for (const [way, tvdbId, title, extra] of ways) {
  const r = await add(tvdbId, title, [2], extra);
  if (r.status !== 201) {
    say(way, [r.status, errors(r)]);
    continue;
  }
  await settled();
  say(way, (await seasons(tvdbId)).text);
}
say(
  "searches",
  (await S("GET", "/command")).json.filter((c) => /Search/.test(c.name)).map((c) => `${c.name} ${c.status}`),
);

console.log("\n# Sonarr: again, and a season more");
{
  const again = await add(81189, "Breaking Bad", [3], {});
  say("add again", [again.status, errors(again)]);
  const { series } = await seasons(81189);
  await S("PUT", `/series/${series.id}`, { ...series, monitored: false, qualityProfileId: 4 });
  const cur = (await seasons(81189)).series;
  const put = await S("PUT", `/series/${series.id}`, {
    ...cur,
    monitored: true,
    seasons: cur.seasons.map((s) => (s.seasonNumber === 3 ? { ...s, monitored: true } : s)),
  });
  await settled();
  say("season 3 switched on", [put.status, (await seasons(81189)).text]);
  const search = await S("POST", "/command", { name: "SeasonSearch", seriesId: series.id, seasonNumber: 3 });
  await settled();
  const done = await S("GET", `/command/${search.json.id}`);
  say("season search", [search.status, done.json.status, done.json.message]);
}

console.log("\n# Sonarr: a season that is on, with its episodes off by hand");
{
  const { series } = await seasons(81189);
  const eps = (await S("GET", `/episode?seriesId=${series.id}&seasonNumber=2`)).json;
  await S("PUT", "/episode/monitor", { episodeIds: eps.map((e) => e.id), monitored: false });
  const cur = (await seasons(81189)).series;
  await S("PUT", `/series/${series.id}`, cur);
  say("put again without a change", (await seasons(81189)).text);
  await S("PUT", "/episode/monitor", { episodeIds: eps.map((e) => e.id), monitored: true });
  say("episodes switched on", (await seasons(81189)).text);
}

console.log("\n# Sonarr: faults");
{
  const gone = await add(295759, "", [1], { rootFolderPath: "/nowhere" });
  say("folder that is not there", [gone.status, gone.json.path ?? errors(gone)]);
  const profile = await add(80348, "", [1], { qualityProfileId: 99 });
  say("profile that is not there", [profile.status, errors(profile)]);
  const nothing = await S("GET", "/series/lookup?term=tvdb:999999999");
  say("lookup of a series that does not exist", [nothing.status, nothing.json]);
  const direct = await S("POST", "/series", { tvdbId: 999999999, title: "Nothing", qualityProfileId: 1, rootFolderPath: "/lib-a", monitored: true });
  say("add a series that does not exist", [direct.status, errors(direct)]);
}

console.log("\n# Seasons as TVDB has them");
for (const [title, tvdbId] of [
  ["Attack on Titan", 267440],
  ["One Piece", 81797],
  ["Jujutsu Kaisen", 377543],
  ["Money Heist", 327417],
]) {
  const k = (await S("GET", `/series/lookup?term=tvdb:${tvdbId}`)).json[0];
  say(title, k ? `${k.title}, TMDB ${k.tmdbId}, type ${k.seriesType}, seasons ${k.seasons.map((s) => s.seasonNumber).join(" ")}` : "not found");
}
