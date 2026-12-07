import { HttpResponse, http } from "msw";

/**
 * A small fake TMDB, shaped like the real responses (trimmed to the fields we read). Titles are
 * invented: "The Lantern Keepers" (tv:9001, two seasons plus specials) and "Northbound" (movie:7001).
 */

export const calls: { path: string; query: Record<string, string>; auth: string | null }[] = [];

type Lang = "en-US" | "nl-BE";
const t = (lang: string, en: string, nl: string) => (lang === "nl-BE" ? nl : en);

let episodeCount = { 1: 3, 2: 2 } as Record<number, number>;
export function setSeasonTwoEpisodes(n: number) {
  episodeCount = { ...episodeCount, 2: n };
}
export function resetFakeTmdb() {
  episodeCount = { 1: 3, 2: 2 };
  calls.length = 0;
}

function episode(season: number, n: number, lang: string) {
  return {
    id: 900_000 + season * 100 + n,
    season_number: season,
    episode_number: n,
    name: t(lang, `Episode ${n}`, `Aflevering ${n}`),
    overview: t(lang, "Something happens.", ""),
    air_date: season === 0 ? "2021-12-24" : `202${season}-0${n}-01`,
    runtime: season === 1 && n === 1 ? 58 : null,
    still_path: `/still${season}x${n}abc.jpg`,
  };
}

function season(n: number, lang: string) {
  const count = n === 0 ? 1 : (episodeCount[n] ?? 0);
  return {
    id: 80_000 + n,
    season_number: n,
    name: n === 0 ? "Specials" : t(lang, `Season ${n}`, `Seizoen ${n}`),
    air_date: n === 0 ? "2021-12-24" : `202${n}-01-01`,
    episode_count: count,
    poster_path: `/season${n}poster.jpg`,
    episodes: Array.from({ length: count }, (_, i) => episode(n, i + 1, lang)),
  };
}

const providers = {
  results: {
    BE: {
      flatrate: [
        {
          provider_id: 8,
          provider_name: "Netflix",
          logo_path: "/netflix.png",
          display_priority: 1,
        },
      ],
    },
    NL: {
      rent: [
        { provider_id: 2, provider_name: "Apple TV", logo_path: "/apple.png", display_priority: 3 },
      ],
    },
  },
};

const credits = {
  cast: [
    { id: 1, name: "Ada Vos", character: "Mira", profile_path: "/ada.jpg", order: 0 },
    { id: 2, name: "Ben Hart", character: "Oren", profile_path: null, order: 1 },
  ],
  crew: [
    { name: "Cleo Dahl", job: "Director" },
    { name: "Cleo Dahl", job: "Screenplay" },
    { name: "Dirk Ems", job: "Writer" },
    { name: "Eva Fox", job: "Producer" },
  ],
};

const videos = {
  results: [
    {
      key: "teaser12345",
      name: "Teaser",
      site: "YouTube",
      type: "Teaser",
      official: true,
      iso_639_1: "en",
    },
    {
      key: "fanmade1234",
      name: "Fan trailer",
      site: "YouTube",
      type: "Trailer",
      official: false,
      iso_639_1: "en",
    },
    {
      key: "vimeo123456",
      name: "Vimeo trailer",
      site: "Vimeo",
      type: "Trailer",
      official: true,
      iso_639_1: "en",
    },
    {
      key: "clipabc1234",
      name: "A clip",
      site: "YouTube",
      type: "Clip",
      official: true,
      iso_639_1: "en",
    },
    {
      key: "official123",
      name: "Official Trailer",
      site: "YouTube",
      type: "Trailer",
      official: true,
      iso_639_1: "en",
    },
  ],
};

function tv(query: Record<string, string>) {
  const lang = query.language ?? "en-US";
  const appends = (query.append_to_response ?? "").split(",").filter(Boolean);
  const body: Record<string, unknown> = {
    id: 9001,
    name: t(lang, "The Lantern Keepers", "De Lantaarnhoeders"),
    original_name: "The Lantern Keepers",
    original_language: "en",
    overview: t(lang, "Keepers of a coastal light.", "Hoeders van een kustlicht."),
    tagline: "",
    first_air_date: "2021-01-01",
    last_air_date: "2022-02-01",
    next_episode_to_air: null,
    status: "Returning Series",
    genres: [{ id: 18 }],
    episode_run_time: [50],
    number_of_seasons: 2,
    poster_path: "/lanternposter.jpg",
    backdrop_path: "/lanternbackdrop.jpg",
    vote_average: 8.1,
    vote_count: 1234,
    created_by: [{ name: "Gus Hale" }],
    networks: [{ name: "Harbour TV", logo_path: "/harbour.png" }],
    seasons: [0, 1, 2].map((n) => {
      const { episodes: _e, ...rest } = season(n, lang);
      return rest;
    }),
  };
  for (const a of appends) {
    if (a === "credits") body.credits = credits;
    else if (a === "watch/providers") body["watch/providers"] = providers;
    else if (a === "external_ids") body.external_ids = { imdb_id: "tt9000001", tvdb_id: 444 };
    else if (a === "videos") body.videos = videos;
    else if (a.startsWith("season/")) body[a] = season(Number(a.slice(7)), lang);
  }
  return body;
}

/**
 * "The Lantern Keepers" come back as a show of their own (tv:9002), as TMDB does with a revival a
 * streaming service made: one season, aired in 2024.
 */
function revival(query: Record<string, string>) {
  const body = tv(query);
  const lang = query.language ?? "en-US";
  const eps = [
    { ...episode(1, 1, lang), id: 920_101, air_date: "2024-03-05" },
    { ...episode(1, 2, lang), id: 920_102, air_date: "2024-03-12" },
  ];
  const { episodes: _e, ...meta } = season(1, lang);
  for (const k of Object.keys(body)) if (k.startsWith("season/")) delete body[k];
  const appends = (query.append_to_response ?? "").split(",");
  if (appends.includes("season/1")) body["season/1"] = { ...meta, episodes: eps };
  return {
    ...body,
    id: 9002,
    first_air_date: "2024-03-05",
    last_air_date: "2024-03-12",
    number_of_seasons: 1,
    seasons: [meta],
  };
}

function movie(query: Record<string, string>) {
  const lang = query.language ?? "en-US";
  const appends = (query.append_to_response ?? "").split(",");
  return {
    id: 7001,
    title: t(lang, "Northbound", "Noordwaarts"),
    original_title: "Northbound",
    original_language: "en",
    overview: t(lang, "A long drive north.", "Een lange rit naar het noorden."),
    tagline: "Keep going.",
    release_date: "2019-05-01",
    runtime: 112,
    status: "Released",
    imdb_id: "tt7000001",
    genres: [{ id: 12 }, { id: 18 }],
    poster_path: "/northposter.jpg",
    backdrop_path: null,
    vote_average: 7.2,
    vote_count: 500,
    belongs_to_collection: { id: 55 },
    production_companies: [{ name: "North Films", logo_path: null }],
    ...(appends.includes("videos") ? { videos } : {}),
    ...(appends.includes("credits") ? { credits } : {}),
    ...(appends.includes("watch/providers") ? { "watch/providers": providers } : {}),
  };
}

const record = (request: Request) => {
  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams);
  calls.push({
    path: url.pathname.replace("/3", ""),
    query,
    auth: request.headers.get("authorization"),
  });
  return query;
};

export const tmdbHandlers = [
  http.get("https://api.themoviedb.org/3/tv/9001", ({ request }) =>
    HttpResponse.json(tv(record(request))),
  ),
  http.get("https://api.themoviedb.org/3/tv/9002", ({ request }) =>
    HttpResponse.json(revival(record(request))),
  ),
  http.get("https://api.themoviedb.org/3/movie/7001", ({ request }) =>
    HttpResponse.json(movie(record(request))),
  ),
  http.get("https://api.themoviedb.org/3/tv/404404", ({ request }) => {
    record(request);
    return HttpResponse.json({ status_code: 34 }, { status: 404 });
  }),
  http.get("https://api.themoviedb.org/3/:kind/changes", ({ request, params }) => {
    record(request);
    return HttpResponse.json({
      results: params.kind === "tv" ? [{ id: 9001 }, { id: 1 }] : [],
      total_pages: 1,
    });
  }),
  http.get("https://image.tmdb.org/t/p/:size/:file", ({ params }) => {
    if (String(params.file).startsWith("missing")) return new HttpResponse(null, { status: 404 });
    return new HttpResponse(new Uint8Array(1000).fill(7), {
      headers: { "content-type": "image/jpeg" },
    });
  }),
];

export type { Lang };
