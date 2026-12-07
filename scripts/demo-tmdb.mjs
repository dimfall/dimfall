// The demo TMDB: the invented catalog of scripts/demo/catalog.mjs in TMDB's response shapes, with
// generated artwork, for the launch screenshots and the demo (scripts/screenshots.mjs). No key, no
// internet, and never a real poster or a real face: every image is drawn on first request by
// themes/jellyfin/test/art.mjs (gradients, shapes and our own fonts in a headless browser) and kept
// in a folder in the system's temporary directory.
//
//   node scripts/demo-tmdb.mjs            (DEMO_TMDB_PORT, default 8094)
//
// Images: /t/p/<size>/<file>, any size, one rendering per file. `/demo/avatar/<name>.jpg` serves the
// profile photos the seed uploads.
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { artist, portrait, poster, SETTINGS, scene } from "../themes/jellyfin/test/art.mjs";
import { buildCatalog, GENRES } from "./demo/catalog.mjs";

const PORT = Number(process.env.DEMO_TMDB_PORT ?? 8094);
// The art never depends on the date, so it is kept between runs; bump the version when it changes.
const ART_DIR = process.env.DEMO_ART_DIR ?? join(tmpdir(), "dimfall-demo-art-v1");
mkdirSync(ART_DIR, { recursive: true });

const C = buildCatalog();
const seriesById = new Map(C.series.map((s) => [s.id, s]));
const filmById = new Map(C.films.map((f) => [f.id, f]));
const personById = new Map(C.people.map((p) => [p.id, p]));
const person = (index) => C.people[index];

// ------------------------------------------------------------------ shapes

const COUNTRIES = ["US", "GB", "CA", "AU", "IE", "BE", "NL", "DE", "FR", "ES", "IT", "SE", "NO"];
const providerOf = (t) =>
  C.providers.find((p) =>
    t.kind === "tv"
      ? p.id - 2000 === t.networks[0]
      : p.id === { 5001: 6001, 5002: 6002, 5003: 6004 }[t.studio],
  );

function watchProviders(t) {
  const p = providerOf(t);
  const entry = (q) => ({
    provider_id: q.id,
    provider_name: q.name,
    logo_path: `/demo-provider-${q.id}.jpg`,
    display_priority: 1,
  });
  const block = {
    ...(p ? { flatrate: [entry(p)] } : {}),
    ...(t.kind === "movie" ? { rent: [entry(C.providers[2])], buy: [entry(C.providers[2])] } : {}),
  };
  const released = t.kind === "movie" ? t.release_date <= C.today : true;
  return { results: released ? Object.fromEntries(COUNTRIES.map((c) => [c, block])) : {} };
}

const credits = (t) => ({
  cast: t.cast.map(([i, character], order) => ({
    id: person(i).id,
    name: person(i).name,
    character,
    profile_path: `/demo-person-${person(i).id}.jpg`,
    order,
  })),
  crew:
    t.kind === "movie"
      ? [
          { name: person(t.director).name, job: "Director" },
          { name: person(t.director).name, job: "Screenplay" },
        ]
      : [],
});

const poster_path = (t) => `/demo-${t.kind}-${t.id}-poster.jpg`;
const backdrop_path = (t) => `/demo-${t.kind}-${t.id}-backdrop.jpg`;
const vote = (t) =>
  t.rating
    ? { vote_average: t.rating, vote_count: Math.round(t.popularity * 37) }
    : { vote_average: 0, vote_count: 0 };

function listItem(t, withType = false) {
  return {
    id: t.id,
    ...(withType ? { media_type: t.kind } : {}),
    ...(t.kind === "tv"
      ? { name: t.name, first_air_date: t.first_air_date }
      : { title: t.title, release_date: t.release_date }),
    overview: t.overview,
    poster_path: poster_path(t),
    backdrop_path: backdrop_path(t),
    popularity: t.popularity,
    genre_ids: t.genres,
    original_language: "en",
    ...vote(t),
  };
}

function tv(s, q) {
  const body = {
    id: s.id,
    name: s.name,
    original_name: s.name,
    original_language: "en",
    overview: s.overview,
    tagline: s.tagline,
    first_air_date: s.first_air_date,
    last_air_date: s.last_air_date,
    next_episode_to_air: s.next_episode_to_air,
    status: s.status,
    genres: s.genres.map((id) => ({ id })),
    episode_run_time: [s.runtime],
    number_of_seasons: s.seasons.length,
    poster_path: poster_path(s),
    backdrop_path: backdrop_path(s),
    ...vote(s),
    created_by: s.creators.map((i) => ({ name: person(i).name })),
    networks: s.networks.map((id) => ({
      name: C.networks.find((n) => n.id === id).name,
      logo_path: `/demo-network-${id}.png`,
    })),
    seasons: s.seasons.map(({ episodes, ...rest }) => rest),
  };
  for (const a of (q.get("append_to_response") ?? "").split(",").filter(Boolean)) {
    if (a === "credits") body.credits = credits(s);
    else if (a === "watch/providers") body["watch/providers"] = watchProviders(s);
    else if (a === "external_ids") body.external_ids = { imdb_id: null, tvdb_id: null };
    else if (a === "videos") body.videos = { results: [] };
    else if (a.startsWith("season/")) body[a] = s.seasons[Number(a.slice(7)) - 1];
  }
  return body;
}

function movie(f, q) {
  const append = (q.get("append_to_response") ?? "").split(",");
  const studio = C.studios.find((x) => x.id === f.studio);
  return {
    id: f.id,
    title: f.title,
    original_title: f.title,
    original_language: "en",
    overview: f.overview,
    tagline: f.tagline,
    release_date: f.release_date,
    runtime: f.runtime,
    status: f.release_date <= C.today ? "Released" : "Post Production",
    imdb_id: null,
    genres: f.genres.map((id) => ({ id })),
    poster_path: poster_path(f),
    backdrop_path: backdrop_path(f),
    ...vote(f),
    belongs_to_collection: null,
    production_companies: [{ name: studio.name, logo_path: `/demo-studio-${studio.id}.png` }],
    ...(append.includes("credits") ? { credits: credits(f) } : {}),
    ...(append.includes("watch/providers") ? { "watch/providers": watchProviders(f) } : {}),
    ...(append.includes("videos") ? { videos: { results: [] } } : {}),
  };
}

function personBody(p) {
  const index = C.people.indexOf(p);
  const all = [...C.series, ...C.films];
  const cast = all
    .filter((t) => t.cast.some(([i]) => i === index))
    .map((t) => ({
      ...listItem(t, true),
      character: t.cast.find(([i]) => i === index)[1],
      vote_count: Math.round(t.popularity * 37),
      ...(t.kind === "tv"
        ? { episode_count: t.seasons.reduce((n, s) => n + s.episode_count, 0) }
        : {}),
    }));
  const crew = all
    .filter((t) => (t.kind === "movie" ? t.director === index : t.creators.includes(index)))
    .map((t) => ({
      ...listItem(t, true),
      job: t.kind === "movie" ? "Director" : "Creator",
      department: t.kind === "movie" ? "Directing" : "Writing",
      vote_count: Math.round(t.popularity * 37),
    }));
  return {
    id: p.id,
    name: p.name,
    biography: `${p.name} trained in theatre before moving to the screen, and is known for quiet, precise performances in stories about small places and the people who stay in them.`,
    birthday: `19${70 + (index % 25)}-0${1 + (index % 9)}-1${index % 9}`,
    deathday: null,
    place_of_birth: [
      "Ghent, Belgium",
      "Bergen, Norway",
      "Lisbon, Portugal",
      "Leeds, England",
      "Montréal, Canada",
      "Osaka, Japan",
    ][index % 6],
    profile_path: `/demo-person-${p.id}.jpg`,
    known_for_department: crew.length > cast.length ? "Directing" : "Acting",
    imdb_id: null,
    combined_credits: { cast, crew },
  };
}

const page = (results) => ({ page: 1, total_pages: 1, total_results: results.length, results });
const matches = (text, term) =>
  (term.length > 0 &&
    text
      .toLowerCase()
      .split(/\s+/)
      .some((w) => w.startsWith(term))) ||
  (term.length > 2 && text.toLowerCase().includes(term));
const titleOf = (t) => (t.kind === "tv" ? t.name : t.title);
const dateOf = (t) => (t.kind === "tv" ? t.first_air_date : t.release_date);

function discover(kind, q) {
  let list = kind === "tv" ? [...C.series] : [...C.films];
  const genres = q.get("with_genres");
  if (genres) {
    const wanted = genres.split(/[,|]/).map(Number);
    list = list.filter((t) => wanted.some((g) => t.genres.includes(g)));
  }
  const brand = Number(q.get(kind === "tv" ? "with_networks" : "with_companies"));
  if (brand)
    list = list.filter((t) => (kind === "tv" ? t.networks.includes(brand) : t.studio === brand));
  const provider = q.get("with_watch_providers");
  if (provider) {
    const ids = provider.split(/[,|]/).map(Number);
    list = list.filter((t) => ids.includes(providerOf(t)?.id));
  }
  const minVote = Number(q.get("vote_average.gte") ?? 0);
  if (minVote) list = list.filter((t) => t.rating >= minVote);
  const year = Number(q.get(kind === "tv" ? "first_air_date_year" : "primary_release_year"));
  if (year) list = list.filter((t) => dateOf(t).startsWith(String(year)));
  const from = q.get(kind === "tv" ? "first_air_date.gte" : "primary_release_date.gte");
  if (from) list = list.filter((t) => dateOf(t) >= from);
  const lang = q.get("with_original_language");
  if (lang && lang !== "en") list = [];
  const sort = q.get("sort_by") ?? "popularity.desc";
  if (sort.endsWith(".asc")) list.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  else if (sort.startsWith("vote_average")) list.sort((a, b) => b.rating - a.rating);
  else list.sort((a, b) => b.popularity - a.popularity);
  return page(list.map((t) => listItem(t)));
}

function trending(kind) {
  const pool = kind === "tv" ? C.series : kind === "movie" ? C.films : [...C.series, ...C.films];
  // This week's buzz: new and returning titles first, then the rest by popularity.
  const recent = (t) => {
    const d = t.kind === "tv" ? (t.last_air_date ?? t.first_air_date) : t.release_date;
    const age = (Date.parse(C.today) - Date.parse(d)) / 86_400_000;
    return t.popularity + (age < 60 && age > -60 ? 40 : 0);
  };
  return page([...pool].sort((a, b) => recent(b) - recent(a)).map((t) => listItem(t, true)));
}

// ------------------------------------------------------------------ art

let painter = null;
let queue = Promise.resolve();

/** The painting for a file name, or null when the name is not one of ours. */
function painting(file) {
  let m = /^demo-(tv|movie)-(\d+)-(poster|backdrop)\.jpg$/.exec(file);
  const settingOf = (t) => SETTINGS[(t.id * 3) % SETTINGS.length];
  if (m) {
    const t = m[1] === "tv" ? seriesById.get(Number(m[2])) : filmById.get(Number(m[2]));
    if (!t) return null;
    if (m[3] === "backdrop") {
      return {
        html: scene(1280, 720, t.look, 2, { time: t.look.time ?? 0.5 }),
        width: 1280,
        height: 720,
      };
    }
    const maker = t.kind === "tv" ? person(t.creators[0]) : person(t.director);
    const credit = `A ${t.kind === "tv" ? "series" : "film"} by ${maker.name}`;
    return {
      html: poster(500, 750, t.look, titleOf(t), settingOf(t), { credit }),
      width: 500,
      height: 750,
    };
  }
  m = /^demo-tv-(\d+)-season-(\d+)\.jpg$/.exec(file);
  if (m) {
    const s = seriesById.get(Number(m[1]));
    if (!s) return null;
    const n = Number(m[2]);
    const html = poster(500, 750, s.look, s.name, settingOf(s), {
      kicker: `Season ${n}`,
      seed: 10 + n,
    });
    return { html, width: 500, height: 750 };
  }
  m = /^demo-tv-(\d+)-s(\d+)e(\d+)\.jpg$/.exec(file);
  if (m) {
    const s = seriesById.get(Number(m[1]));
    if (!s) return null;
    const [n, e] = [Number(m[2]), Number(m[3])];
    const html = scene(640, 360, s.look, 100 + n * 20 + e, {
      time: 0.1 + ((e * 0.17 + n * 0.3) % 0.8),
    });
    return { html, width: 640, height: 360 };
  }
  m = /^demo-person-(\d+)\.jpg$/.exec(file);
  if (m) {
    const p = personById.get(Number(m[1]));
    if (!p) return null;
    return { html: portrait(400, 600, p.colours, p.id - 3000), width: 400, height: 600 };
  }
  m = /^demo-(network|studio)-(\d+)\.png$/.exec(file);
  if (m) {
    const b = [...C.networks, ...C.studios].find((x) => x.id === Number(m[2]));
    if (!b) return null;
    const html = `<div id="logo" style="display:inline-block;padding:6px 10px;font-family:'Bricolage Grotesque';font-variation-settings:'wdth' 82,'wght' 750;font-size:120px;letter-spacing:-0.02em;color:${b.colour};white-space:nowrap;">${b.name}</div>`;
    return { html, width: 1800, height: 400, type: "png" };
  }
  m = /^demo-provider-(\d+)\.jpg$/.exec(file);
  if (m) {
    const p = C.providers.find((x) => x.id === Number(m[1]));
    if (!p) return null;
    const html = `<div style="width:200px;height:200px;background:${p.ground};display:flex;align-items:center;justify-content:center;font-family:'Bricolage Grotesque';font-variation-settings:'wdth' 75,'wght' 800;font-size:128px;line-height:1;color:${p.colour};">${p.name[0]}</div>`;
    return { html, width: 200, height: 200 };
  }
  m = /^demo-avatar-(\d+)\.jpg$/.exec(file);
  if (m) {
    const avatars = [
      { bg: "#3A2A1A", light: "#E9B65C", skin: "#C99A7A", hair: "#2A1E1A", coat: "#2A2018" },
      { bg: "#1F3A33", light: "#9FC2B0", skin: "#8A5A40", hair: "#121010", coat: "#1A2A26" },
      { bg: "#2B2B3A", light: "#8FB4D9", skin: "#E3BC9A", hair: "#5A3A28", coat: "#20202C" },
    ];
    const colours = avatars[Number(m[1]) % avatars.length];
    return { html: portrait(320, 320, colours, 50 + Number(m[1])), width: 320, height: 320 };
  }
  return null;
}

/** The image file, drawn now if it is not there yet (one at a time: one browser page draws). */
function art(file) {
  const path = join(ART_DIR, file);
  if (existsSync(path)) return Promise.resolve(path);
  const p = painting(file);
  if (!p) return Promise.resolve(null);
  const job = queue.then(async () => {
    if (existsSync(path)) return path;
    painter ??= await artist();
    const tmp = `${path}.tmp${file.endsWith(".png") ? ".png" : ".jpg"}`;
    await painter.draw(p.html, tmp, { width: p.width, height: p.height, type: p.type ?? "jpeg" });
    renameSync(tmp, path);
    return path;
  });
  queue = job.catch(() => {});
  return job;
}

// ------------------------------------------------------------------ server

const json = (res, body, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const notFound = (res) => json(res, { status_code: 34, status_message: "Not found" }, 404);

async function image(res, file) {
  try {
    const path = await art(file);
    if (!path) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      "content-type": file.endsWith(".png") ? "image/png" : "image/jpeg",
      "cache-control": "public, max-age=31536000",
    });
    res.end(readFileSync(path));
  } catch (e) {
    console.error(`Drawing ${file} failed: ${e.message}`);
    res.writeHead(500);
    res.end();
  }
}

/** The API: a path pattern and what it answers (a body, or null for 404). */
const ROUTES = [
  [
    /^\/search\/(multi|movie|tv)$/,
    ([, kind], q) => {
      const term = (q.get("query") ?? "").toLowerCase().trim();
      const kinds = kind === "multi" ? ["tv", "movie"] : [kind];
      const titles = [...C.series, ...C.films]
        .filter((t) => kinds.includes(t.kind) && matches(titleOf(t), term))
        .sort((a, b) => b.popularity - a.popularity)
        .map((t) => listItem(t, kind === "multi"));
      const people =
        kind === "multi"
          ? C.people
              .filter((p) => matches(p.name, term))
              .map((p) => ({
                id: p.id,
                media_type: "person",
                name: p.name,
                profile_path: `/demo-person-${p.id}.jpg`,
                known_for_department: "Acting",
                popularity: 10,
              }))
          : [];
      return page([...titles, ...people]);
    },
  ],
  [/^\/trending\/(all|movie|tv)\/(day|week)$/, ([, kind]) => trending(kind)],
  [/^\/discover\/(movie|tv)$/, ([, kind], q) => discover(kind, q)],
  [
    /^\/genre\/(movie|tv)\/list$/,
    ([, kind]) => ({ genres: GENRES[kind].map(([id, name]) => ({ id, name })) }),
  ],
  [
    /^\/watch\/providers\/(movie|tv)$/,
    () => ({
      results: C.providers.map((p, i) => ({
        provider_id: p.id,
        provider_name: p.name,
        logo_path: `/demo-provider-${p.id}.jpg`,
        display_priorities: Object.fromEntries(COUNTRIES.map((c) => [c, i + 1])),
      })),
    }),
  ],
  [
    /^\/(network|company)\/(\d+)$/,
    ([, what, raw]) => {
      const id = Number(raw);
      const known = (what === "network" ? C.networks : C.studios).some((b) => b.id === id);
      return known
        ? { id, logo_path: `/demo-${what === "network" ? "network" : "studio"}-${id}.png` }
        : null;
    },
  ],
  [
    /^\/(movie|tv)\/(\d+)\/recommendations$/,
    ([, kind, id]) => {
      const self = (kind === "tv" ? seriesById : filmById).get(Number(id));
      if (!self) return null;
      const like = (kind === "tv" ? C.series : C.films)
        .filter((t) => t !== self && t.genres.some((g) => self.genres.includes(g)))
        .sort((a, b) => b.popularity - a.popularity)
        .slice(0, 10);
      return page(like.map((t) => listItem(t)));
    },
  ],
  [/^\/(movie|tv)\/changes$/, () => page([])],
  [
    /^\/tv\/(\d+)$/,
    ([, id], q) => {
      const s = seriesById.get(Number(id));
      return s ? tv(s, q) : null;
    },
  ],
  [
    /^\/tv\/(\d+)\/season\/(\d+)$/,
    ([, id, n]) => seriesById.get(Number(id))?.seasons[Number(n) - 1] ?? null,
  ],
  [
    /^\/movie\/(\d+)$/,
    ([, id], q) => {
      const f = filmById.get(Number(id));
      return f ? movie(f, q) : null;
    },
  ],
  [
    /^\/person\/(\d+)$/,
    ([, id]) => {
      const p = personById.get(Number(id));
      return p ? personBody(p) : null;
    },
  ],
  [/^\/find\//, () => ({ movie_results: [], tv_results: [] })],
];

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  // TVmaze knows none of the invented series: lookups answer 404 (no exact air times).
  if (url.pathname.startsWith("/tvmaze/")) {
    res.writeHead(404);
    return res.end();
  }
  const img = /^\/t\/p\/[a-z0-9]+\/([^/]+)$/.exec(url.pathname);
  if (img) return image(res, img[1]);
  const avatar = /^\/demo\/avatar\/(\d+)\.jpg$/.exec(url.pathname);
  if (avatar) return image(res, `demo-avatar-${avatar[1]}.jpg`);

  const path = url.pathname.replace(/^\/3/, "");
  for (const [pattern, answer] of ROUTES) {
    const m = pattern.exec(path);
    if (!m) continue;
    const body = answer(m, url.searchParams);
    return body ? json(res, body) : notFound(res);
  }
  return notFound(res);
});

server.listen(PORT, "127.0.0.1", () =>
  console.log(`Demo TMDB on http://127.0.0.1:${PORT} (art in ${ART_DIR})`),
);
const stop = async () => {
  server.close();
  await painter?.close().catch(() => {});
  process.exit(0);
};
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, stop);
