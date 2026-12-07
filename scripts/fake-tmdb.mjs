// A small fake TMDB for the end-to-end tests: invented titles in the real response shapes, so
// the browser journeys never need a key or the internet. Usage: node scripts/fake-tmdb.mjs
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_TMDB_PORT ?? 8092);

const episode = (season, n, lang) => ({
  id: 900_000 + season * 100 + n,
  season_number: season,
  episode_number: n,
  name: lang === "nl-BE" ? `Aflevering ${n}` : `Episode ${n}`,
  overview: "Something happens.",
  air_date: season === 0 ? "2021-12-24" : `202${season}-0${n}-01`,
  runtime: 50,
  still_path: null,
});

const counts = { 0: 1, 1: 3, 2: 2 };
const season = (n, lang) => ({
  id: 80_000 + n,
  season_number: n,
  name: n === 0 ? "Specials" : `Season ${n}`,
  air_date: n === 0 ? "2021-12-24" : `202${n}-01-01`,
  episode_count: counts[n],
  poster_path: null,
  episodes: Array.from({ length: counts[n] }, (_, i) => episode(n, i + 1, lang)),
});

const credits = { cast: [{ id: 1, name: "Ada Vos", character: "Mira", profile_path: null }] };
const providers = {
  results: {
    BE: {
      flatrate: [
        { provider_id: 8, provider_name: "Streamz", logo_path: null, display_priority: 1 },
      ],
    },
  },
};

function tv(query) {
  const lang = query.get("language") ?? "en-US";
  const body = {
    id: 9001,
    name: "The Lantern Keepers",
    original_name: "The Lantern Keepers",
    original_language: "en",
    overview: "Keepers of a coastal light.",
    tagline: "",
    first_air_date: "2021-01-01",
    last_air_date: "2022-02-01",
    next_episode_to_air: null,
    status: "Returning Series",
    genres: [{ id: 18 }],
    episode_run_time: [50],
    number_of_seasons: 2,
    poster_path: null,
    backdrop_path: null,
    vote_average: 8.1,
    vote_count: 1234,
    seasons: [0, 1, 2].map((n) => {
      const { episodes, ...rest } = season(n, lang);
      return rest;
    }),
  };
  for (const a of (query.get("append_to_response") ?? "").split(",").filter(Boolean)) {
    if (a === "credits") body.credits = credits;
    else if (a === "watch/providers") body["watch/providers"] = providers;
    else if (a === "external_ids") body.external_ids = { imdb_id: "tt9000001", tvdb_id: 444 };
    else if (a.startsWith("season/")) body[a] = season(Number(a.slice(7)), lang);
  }
  return body;
}

const movie = (query) => ({
  id: 7001,
  title: "Northbound",
  original_title: "Northbound",
  original_language: "en",
  overview: "A long drive north.",
  tagline: "Keep going.",
  release_date: "2019-05-01",
  runtime: 112,
  status: "Released",
  imdb_id: "tt7000001",
  genres: [{ id: 12 }],
  poster_path: null,
  backdrop_path: null,
  vote_average: 7.2,
  vote_count: 500,
  belongs_to_collection: null,
  ...((query.get("append_to_response") ?? "").includes("credits") ? { credits } : {}),
  ...((query.get("append_to_response") ?? "").includes("watch/providers")
    ? { "watch/providers": providers }
    : {}),
});

const listShow = {
  id: 9001,
  name: "The Lantern Keepers",
  first_air_date: "2021-01-01",
  overview: "Keepers of a coastal light.",
  poster_path: null,
  vote_average: 8.1,
  popularity: 50,
};
const listFilm = {
  id: 7001,
  title: "Northbound",
  release_date: "2019-05-01",
  overview: "A long drive north.",
  poster_path: null,
  vote_average: 7.2,
  popularity: 40,
};

const json = (res, body, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  // TVmaze knows none of the invented series: lookups answer 404 (no exact air times).
  if (url.pathname.startsWith("/tvmaze/")) {
    res.writeHead(404);
    return res.end();
  }
  const path = url.pathname.replace(/^\/3/, "");
  const q = url.searchParams;
  if (path === "/search/multi") {
    const term = (q.get("query") ?? "").toLowerCase();
    const results = [
      ...(["lantern", "keepers"].some((w) => term.includes(w))
        ? [{ ...listShow, media_type: "tv" }]
        : []),
      ...(["north", "bound"].some((w) => term.includes(w))
        ? [{ ...listFilm, media_type: "movie" }]
        : []),
    ];
    return json(res, { page: 1, total_pages: 1, results });
  }
  if (path.startsWith("/trending/")) {
    return json(res, {
      page: 1,
      total_pages: 1,
      results: [
        { ...listShow, media_type: "tv" },
        { ...listFilm, media_type: "movie" },
      ],
    });
  }
  if (path.startsWith("/discover/")) {
    return json(res, {
      page: 1,
      total_pages: 1,
      results: path.endsWith("/tv") ? [listShow] : [listFilm],
    });
  }
  if (path.startsWith("/genre/")) return json(res, { genres: [{ id: 18, name: "Drama" }] });
  if (path.endsWith("/changes")) return json(res, { page: 1, total_pages: 1, results: [] });
  if (path === "/tv/9001") return json(res, tv(q));
  if (path === "/movie/7001") return json(res, movie(q));
  if (path.startsWith("/find/")) {
    return json(res, {
      movie_results: [],
      tv_results: path === "/find/tt9000001" ? [{ id: 9001 }] : [],
    });
  }
  if (url.pathname.startsWith("/t/p/")) {
    res.writeHead(404);
    return res.end();
  }
  return json(res, { status_code: 34, status_message: "Not found" }, 404);
}).listen(PORT, "127.0.0.1", () => console.log(`Fake TMDB on http://127.0.0.1:${PORT}`));
