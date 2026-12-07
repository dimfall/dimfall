import { HttpResponse, http } from "msw";
import { calls } from "./tmdb.ts";

/** Fake search, trending, discover and genre answers (invented titles, real response shapes). */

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

const film = (id: number, title: string, date: string, popularity: number) => ({
  id,
  title,
  release_date: date,
  overview: `${title} overview`,
  poster_path: `/poster${id}.jpg`,
  vote_average: 7.5,
  popularity,
});
const show = (id: number, name: string, date: string, popularity: number) => ({
  id,
  name,
  first_air_date: date,
  overview: `${name} overview`,
  poster_path: `/poster${id}.jpg`,
  vote_average: 8,
  popularity,
});

export const browseHandlers = [
  http.get("https://api.themoviedb.org/3/search/multi", ({ request }) => {
    const q = record(request);
    const page = Number(q.page ?? 1);
    return HttpResponse.json({
      page,
      total_pages: 2,
      results: [
        { ...show(9001, "The Lantern Keepers", "2021-01-01", 50), media_type: "tv" },
        {
          id: 55,
          name: "A Person",
          media_type: "person",
          profile_path: "/p.jpg",
          known_for_department: "Acting",
        },
        { ...film(7001, "Northbound", "2019-05-01", 40), media_type: "movie" },
      ],
    });
  }),
  http.get("https://api.themoviedb.org/3/trending/:kind/week", ({ request, params }) => {
    record(request);
    const kind = params.kind;
    const results =
      kind === "tv"
        ? [show(9001, "The Lantern Keepers", "2021-01-01", 50)]
        : kind === "movie"
          ? [film(7001, "Northbound", "2019-05-01", 40)]
          : [
              { ...show(9001, "The Lantern Keepers", "2021-01-01", 50), media_type: "tv" },
              { ...film(7001, "Northbound", "2019-05-01", 40), media_type: "movie" },
            ];
    return HttpResponse.json({ page: 1, total_pages: 1, results });
  }),
  http.get("https://api.themoviedb.org/3/discover/:kind", ({ request, params }) => {
    const q = record(request);
    const page = Number(q.page ?? 1);
    const results =
      params.kind === "tv"
        ? [
            show(9001, "The Lantern Keepers", "2021-01-01", 50),
            show(9002, "Second Show", "2024-01-01", 10),
          ]
        : [film(7001, "Northbound", "2019-05-01", 40), film(7002, "Second Film", "2025-01-01", 60)];
    return HttpResponse.json({ page, total_pages: 3, results });
  }),
  http.get("https://api.themoviedb.org/3/find/:id", ({ request, params }) => {
    record(request);
    return HttpResponse.json(
      params.id === "tt9000001" || params.id === "390001"
        ? { movie_results: [], tv_results: [{ id: 9001 }] }
        : params.id === "tt7000001"
          ? { movie_results: [{ id: 7001 }], tv_results: [] }
          : params.id === "tt7000009"
            ? { movie_results: [], tv_results: [{ id: 9002 }] }
            : { movie_results: [], tv_results: [] },
    );
  }),
  http.get("https://api.themoviedb.org/3/genre/:kind/list", ({ request, params }) => {
    record(request);
    return HttpResponse.json({
      genres:
        params.kind === "tv"
          ? [{ id: 18, name: "Drama" }]
          : [
              { id: 12, name: "Adventure" },
              { id: 18, name: "Drama" },
            ],
    });
  }),
  http.get("https://api.themoviedb.org/3/watch/providers/:kind", ({ request, params }) => {
    record(request);
    return HttpResponse.json({
      results:
        params.kind === "tv"
          ? [
              {
                provider_id: 8,
                provider_name: "Netflix",
                logo_path: "/netflix.jpg",
                display_priorities: { BE: 1 },
              },
              {
                provider_id: 337,
                provider_name: "Disney Plus",
                logo_path: "/disney.jpg",
                display_priorities: { BE: 3 },
              },
            ]
          : [
              {
                provider_id: 337,
                provider_name: "Disney Plus",
                logo_path: "/disney.jpg",
                display_priorities: { BE: 2 },
              },
              {
                provider_id: 8,
                provider_name: "Netflix",
                logo_path: "/netflix.jpg",
                display_priorities: { BE: 1 },
              },
              { provider_id: 99, provider_name: "Elsewhere", logo_path: null },
            ],
    });
  }),
  http.get("https://api.themoviedb.org/3/:kind/:id/recommendations", ({ request, params }) => {
    record(request);
    return HttpResponse.json({
      page: 1,
      total_pages: 1,
      results:
        params.kind === "movie"
          ? [film(7101, "Southbound", "2021-03-01", 50), film(7102, "Eastbound", "2022-03-01", 40)]
          : [show(9101, "The Tide Watchers", "2020-01-01", 30)],
    });
  }),
  http.get("https://api.themoviedb.org/3/collection/:id", ({ request, params }) => {
    record(request);
    if (params.id !== "55") return HttpResponse.json({ status_code: 34 }, { status: 404 });
    return HttpResponse.json({
      id: 55,
      name: "The Bound Collection",
      overview: "Three long drives.",
      poster_path: "/boundposter.jpg",
      parts: [
        film(7003, "Westbound", "", 10),
        film(7002, "Northbound II", "2023-05-01", 20),
        film(7001, "Northbound", "2019-05-01", 30),
      ],
    });
  }),
  http.get("https://api.themoviedb.org/3/person/:id", ({ request, params }) => {
    record(request);
    if (params.id !== "1") return HttpResponse.json({ status_code: 34 }, { status: 404 });
    return HttpResponse.json({
      id: 1,
      name: "Ada Vos",
      biography: "An actor and director.",
      birthday: "1980-02-03",
      deathday: null,
      place_of_birth: "Ghent, Belgium",
      profile_path: "/ada.jpg",
      known_for_department: "Acting",
      imdb_id: "nm0000001",
      combined_credits: {
        cast: [
          {
            id: 7001,
            media_type: "movie",
            title: "Northbound",
            release_date: "2019-05-01",
            poster_path: "/n.jpg",
            character: "Mira",
            popularity: 20,
            vote_count: 500,
          },
          {
            id: 9001,
            media_type: "tv",
            name: "The Lantern Keepers",
            first_air_date: "2021-01-01",
            poster_path: "/l.jpg",
            backdrop_path: "/l-wide.jpg",
            character: "Wren",
            episode_count: 16,
            popularity: 30,
            vote_count: 900,
          },
          {
            id: 9500,
            media_type: "tv",
            name: "Late Talk",
            first_air_date: "2010-01-01",
            poster_path: null,
            character: "Self",
            episode_count: 2,
            popularity: 90,
            vote_count: 9000,
          },
          {
            id: 7009,
            media_type: "movie",
            title: "Untitled Project",
            release_date: "",
            poster_path: null,
            character: "",
            popularity: 1,
            vote_count: 0,
          },
        ],
        crew: [
          {
            id: 7001,
            media_type: "movie",
            title: "Northbound",
            release_date: "2019-05-01",
            poster_path: "/n.jpg",
            job: "Director",
            department: "Directing",
            popularity: 20,
            vote_count: 500,
          },
        ],
      },
    });
  }),
  http.get("https://api.themoviedb.org/3/search/:kind", ({ request, params }) => {
    const q = record(request);
    const results =
      params.kind === "movie"
        ? [
            film(7002, "Northbound Returns", "2023-05-01", 20),
            film(7001, "Northbound", "2019-05-01", 40),
          ]
        : [show(9001, "The Lantern Keepers", "2021-01-01", 50)];
    return HttpResponse.json({
      page: 1,
      total_pages: 1,
      results: q.query ? results : [],
    });
  }),
];
