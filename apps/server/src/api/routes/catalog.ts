import { pageOf as pageSchema, type TitleKey, titleKeySchema } from "@dimfall/core";
import { createRoute, z } from "@hono/zod-openapi";
import { BadCursor } from "../../catalog/browse.ts";
import { findImportEpisodes } from "../../catalog/import-episodes.ts";
import { TmdbAuthError, TmdbError } from "../../catalog/tmdb.ts";
import { buildTitleView } from "../../catalog/view.ts";
import { type Deps, problemResponse, type Router, requireUser } from "../env.ts";
import { ApiError } from "../errors.ts";

/**
 * Catalog reads: search, discovery, title and person pages, genres, providers, recommendations
 * and import lookups. All are served from the local catalog (engineering §4).
 */

const listItem = z.object({
  key: z.string(),
  kind: z.enum(["movie", "tv"]),
  title: z.string(),
  year: z.number().nullable(),
  overview: z.string(),
  posterPath: z.string().nullable(),
  backdropPath: z.string().nullable().optional(),
  voteAverage: z.number().nullable(),
});

const listPage = pageSchema(listItem);

const personItem = z.object({
  id: z.number(),
  name: z.string(),
  profilePath: z.string().nullable(),
  knownFor: z.string().nullable(),
});
const searchPage = listPage.extend({ people: z.array(personItem).optional() });

const personCredit = z.object({
  key: z.string(),
  kind: z.enum(["movie", "tv"]),
  title: z.string(),
  year: z.number().nullable(),
  date: z.string().nullable(),
  posterPath: z.string().nullable(),
  backdropPath: z.string().nullable(),
  voteAverage: z.number().nullable(),
  roles: z.array(z.string()),
  departments: z.array(z.string()),
  episodes: z.number().nullable(),
});

const castSchema = z.object({
  personId: z.number(),
  name: z.string(),
  character: z.string(),
  profilePath: z.string().nullable(),
});

const episodeSchema = z.object({
  id: z.number(),
  number: z.number(),
  name: z.string(),
  overview: z.string(),
  airDate: z.string().nullable(),
  runtime: z.number().nullable(),
  stillPath: z.string().nullable(),
});

const titleSchema = z.object({
  key: z.string(),
  kind: z.enum(["movie", "tv"]),
  title: z.string(),
  originalTitle: z.string(),
  overview: z.string(),
  tagline: z.string(),
  year: z.number().nullable(),
  firstDate: z.string().nullable(),
  lastAirDate: z.string().nullable(),
  nextEpisodeAirDate: z.string().nullable(),
  state: z.enum(["returning", "ended", "cancelled", "upcoming", "released"]),
  genres: z.array(z.object({ id: z.number(), name: z.string() })),
  runtime: z.number().nullable(),
  posterPath: z.string().nullable(),
  backdropPath: z.string().nullable(),
  voteAverage: z.number().nullable(),
  imdbId: z.string().nullable(),
  collectionId: z.number().nullable(),
  cast: z.array(castSchema),
  /** ISO 639-1, e.g. `ko`. */
  originalLanguage: z.string().nullable(),
  /** Crew, companies or networks and the trailer; null until the catalog fetches the title again. */
  extras: z
    .object({
      directors: z.array(z.string()),
      writers: z.array(z.string()),
      creators: z.array(z.string()),
      companies: z.array(z.string()),
      networks: z.array(z.object({ name: z.string(), logoPath: z.string().nullable() })),
      /** A YouTube video key: the app links to youtube.com, it never embeds it. */
      trailer: z.object({ key: z.string(), name: z.string() }).nullable(),
      /** Trailer, teasers, clips and featurettes on YouTube, at most six. */
      videos: z.array(z.object({ key: z.string(), name: z.string(), type: z.string() })),
    })
    .nullable(),
  /**
   * IMDb, Rotten Tomatoes (critics and audience), Metacritic and Letterboxd, through MDBList. Null
   * when this server has no MDBList key or the scores are not fetched yet.
   */
  ratings: z
    .array(
      z.object({
        source: z.enum(["imdb", "tomatoes", "popcorn", "metacritic", "letterboxd"]),
        value: z.number(),
        votes: z.number().nullable(),
      }),
    )
    .nullable(),
  providers: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      logoPath: z.string().nullable(),
      type: z.enum(["flatrate", "free", "ads", "rent", "buy"]),
    }),
  ),
  /** Where-to-watch data comes from JustWatch and must be shown with attribution (ADR 0005). */
  attribution: z.object({ justwatch: z.literal(true) }),
  seasons: z.array(
    z.object({
      number: z.number(),
      name: z.string(),
      airDate: z.string().nullable(),
      posterPath: z.string().nullable(),
      episodes: z.array(episodeSchema),
    }),
  ),
});

const cursor = z.string().max(200).optional();
const country = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .optional();

const unavailable = {
  401: problemResponse("Not signed in"),
  502: problemResponse("TMDB could not be reached"),
  503: problemResponse("No usable TMDB key"),
};

const searchRoute = createRoute({
  method: "get",
  path: "/search",
  tags: ["catalog"],
  summary: "Search films, series and people",
  request: { query: z.object({ q: z.string().trim().min(1).max(200), cursor }) },
  responses: {
    200: { description: "Matches", content: { "application/json": { schema: searchPage } } },
    ...unavailable,
  },
});

const discoverRoute = createRoute({
  method: "get",
  path: "/discover",
  tags: ["catalog"],
  summary: "Trending, popular and upcoming titles, with filters",
  request: {
    query: z.object({
      list: z
        .enum(["trending", "popular", "upcoming", "anticipated", "top_rated"])
        .default("trending"),
      kind: z.enum(["all", "movie", "tv"]).default("all"),
      genre: z.coerce.number().int().positive().optional(),
      // A TMDB network for series, a production company for films.
      network: z.coerce.number().int().positive().optional(),
      year: z.coerce.number().int().min(1870).max(2100).optional(),
      minRating: z.coerce.number().min(0).max(10).optional(),
      // The original language, ISO 639-1 ("ko" for Korean series and films).
      language: z
        .string()
        .regex(/^[a-z]{2}$/)
        .optional(),
      // One or more TMDB provider IDs, joined with | (any of them).
      provider: z
        .string()
        .regex(/^\d{1,6}(\|\d{1,6}){0,59}$/)
        .optional(),
      country,
      cursor,
    }),
  },
  responses: {
    200: { description: "Titles", content: { "application/json": { schema: listPage } } },
    422: problemResponse(
      "A network needs one kind (series or films) and a list other than trending",
    ),
    ...unavailable,
  },
});

const logosRoute = createRoute({
  method: "get",
  path: "/brands/logos",
  tags: ["catalog"],
  summary: "Logos of networks and studios (TMDB paths), for the browse tiles",
  request: {
    query: z.object({
      // Up to 24 of "tv:<network id>" or "movie:<company id>", comma-separated.
      refs: z.string().regex(/^(tv|movie):\d{1,7}(,(tv|movie):\d{1,7}){0,23}$/),
    }),
  },
  responses: {
    200: {
      description: "Logo paths by ref",
      content: {
        "application/json": {
          schema: z.object({ logos: z.record(z.string(), z.string().nullable()) }),
        },
      },
    },
    ...unavailable,
  },
});

const genreArtRoute = createRoute({
  method: "get",
  path: "/genres/art",
  tags: ["catalog"],
  summary: "A wide image per genre (TMDB path), for the browse tiles",
  request: { query: z.object({ kind: z.enum(["movie", "tv"]) }) },
  responses: {
    200: {
      description: "Images by genre ID",
      content: {
        "application/json": { schema: z.object({ art: z.record(z.string(), z.string()) }) },
      },
    },
    ...unavailable,
  },
});

const genresRoute = createRoute({
  method: "get",
  path: "/genres",
  tags: ["catalog"],
  summary: "Genre names for the filters",
  request: { query: z.object({ kind: z.enum(["movie", "tv"]) }) },
  responses: {
    200: {
      description: "Genres",
      content: {
        "application/json": {
          schema: z.object({ items: z.array(z.object({ id: z.number(), name: z.string() })) }),
        },
      },
    },
    ...unavailable,
  },
});

const keyParam = z.object({ key: z.string().regex(/^(movie|tv):\d{1,9}$/) });

const recommendationsRoute = createRoute({
  method: "get",
  path: "/titles/{key}/recommendations",
  tags: ["catalog"],
  summary: "More like this: TMDB recommendations for a title",
  request: { params: keyParam },
  responses: {
    200: { description: "Titles", content: { "application/json": { schema: listPage } } },
    ...unavailable,
  },
});

const collectionRoute = createRoute({
  method: "get",
  path: "/collections/{id}",
  tags: ["catalog"],
  summary: "A film series and its parts in release order",
  request: { params: z.object({ id: z.coerce.number().int().positive() }) },
  responses: {
    200: {
      description: "The collection",
      content: {
        "application/json": {
          schema: z.object({
            id: z.number(),
            name: z.string(),
            overview: z.string(),
            posterPath: z.string().nullable(),
            parts: z.array(listItem),
          }),
        },
      },
    },
    ...unavailable,
  },
});

const personRoute = createRoute({
  method: "get",
  path: "/people/{id}",
  tags: ["catalog"],
  summary: "A person: who they are and everything they made",
  request: { params: z.object({ id: z.coerce.number().int().positive() }) },
  responses: {
    200: {
      description: "The person",
      content: {
        "application/json": {
          schema: z.object({
            id: z.number(),
            name: z.string(),
            biography: z.string(),
            birthday: z.string().nullable(),
            deathday: z.string().nullable(),
            placeOfBirth: z.string().nullable(),
            profilePath: z.string().nullable(),
            knownFor: z.string().nullable(),
            imdbId: z.string().nullable(),
            knownForTitles: z.array(personCredit),
            credits: z.array(personCredit),
          }),
        },
      },
    },
    ...unavailable,
    404: problemResponse("No such person"),
  },
});

const resolveRoute = createRoute({
  method: "post",
  path: "/import/resolve",
  tags: ["catalog"],
  summary: "Find the TMDB titles for names or IMDb IDs, for an import",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            items: z
              .array(
                z.object({
                  ref: z.string().max(200),
                  imdb: z
                    .string()
                    .regex(/^tt\d{5,10}$/)
                    .optional(),
                  tvdb: z.number().int().positive().optional(),
                  title: z.string().max(300).optional(),
                  year: z.number().int().min(1870).max(2100).nullable().optional(),
                  kind: z.enum(["movie", "tv"]),
                }),
              )
              .min(1)
              .max(40),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "A title key for each reference, or null when none was found",
      content: {
        "application/json": {
          schema: z.object({
            results: z.array(z.object({ ref: z.string(), key: z.string().nullable() })),
          }),
        },
      },
    },
    ...unavailable,
  },
});

const importEpisodesRoute = createRoute({
  method: "post",
  path: "/import/episodes",
  tags: ["catalog"],
  summary: "Find the TMDB episodes of a series by season and number, or by name, for an import",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            titleKey: titleKeySchema.refine((k) => k.startsWith("tv:"), "A series"),
            asks: z
              .array(
                z.object({
                  season: z.number().int().min(0).max(999),
                  number: z.number().int().min(0).max(9999).optional(),
                  name: z.string().max(300).optional(),
                }),
              )
              .min(1)
              .max(1000),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "The episode ID for each question, in the same order, or null",
      content: {
        "application/json": {
          schema: z.object({ results: z.array(z.number().int().nullable()) }),
        },
      },
    },
    ...unavailable,
  },
});

const forYouRoute = createRoute({
  method: "get",
  path: "/recommendations",
  tags: ["catalog"],
  summary: "Because you watched X: recommendations for what I liked or watched lately",
  responses: {
    200: {
      description: "Rails, each with the title it is based on",
      content: {
        "application/json": {
          schema: z.object({
            rails: z.array(
              z.object({
                because: z.object({ key: z.string(), title: z.string() }),
                items: z.array(listItem),
              }),
            ),
          }),
        },
      },
    },
    401: problemResponse("Not signed in"),
  },
});

const providersRoute = createRoute({
  method: "get",
  path: "/providers",
  tags: ["catalog"],
  summary: 'Streaming services in a country, for "where to watch" and "my services"',
  request: { query: z.object({ country: z.string().regex(/^[A-Z]{2}$/) }) },
  responses: {
    200: {
      description: "Services, most used first",
      content: {
        "application/json": {
          schema: z.object({
            items: z.array(
              z.object({ id: z.number(), name: z.string(), logoPath: z.string().nullable() }),
            ),
          }),
        },
      },
    },
    ...unavailable,
  },
});

const lookupRoute = createRoute({
  method: "get",
  path: "/lookup/imdb/{imdbId}",
  tags: ["catalog"],
  summary: "Find the title for an IMDb ID (share to add)",
  request: { params: z.object({ imdbId: z.string().regex(/^tt\d{5,10}$/) }) },
  responses: {
    200: {
      description: "The title",
      content: { "application/json": { schema: z.object({ key: z.string() }) } },
    },
    404: problemResponse("No title has this IMDb ID"),
    ...unavailable,
  },
});

const titleRoute = createRoute({
  method: "get",
  path: "/titles/{key}",
  tags: ["catalog"],
  summary: "A film or series with seasons, episodes, cast and where to watch",
  request: {
    params: z.object({ key: titleKeySchema }),
    query: z.object({
      lang: z
        .string()
        .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
        .optional(),
      country,
    }),
  },
  responses: {
    200: { description: "The title", content: { "application/json": { schema: titleSchema } } },
    404: problemResponse("No such title"),
    ...unavailable,
  },
});

/** Turns TMDB trouble into answers a client can act on (ADR 0014). */
function tmdbProblem(e: unknown): never {
  if (e instanceof BadCursor) throw new ApiError(422, "invalid_cursor", "The cursor is not valid");
  if (e instanceof TmdbAuthError) {
    throw new ApiError(503, "tmdb_key_unusable", "Metadata is unavailable until a TMDB key is set");
  }
  if (e instanceof TmdbError && e.status === 404) {
    throw new ApiError(404, "title_not_found", "No such title");
  }
  if (e instanceof TmdbError || (e instanceof Error && e.name === "TimeoutError")) {
    throw new ApiError(502, "metadata_unavailable", "TMDB could not be reached");
  }
  throw e;
}

export function catalogRoutes(r: Router, deps: Deps) {
  const need = () => {
    if (!deps.catalog || !deps.browse) {
      throw new ApiError(503, "tmdb_key_unusable", "Metadata is not available");
    }
    return { catalog: deps.catalog, browse: deps.browse };
  };

  r.openapi(searchRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    const { q, cursor } = c.req.valid("query");
    try {
      return c.json(await browse.search(q, cursor), 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(discoverRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    const q = c.req.valid("query");
    // Network IDs (series) and company IDs (films) are different numbers, and TMDB's trending
    // list cannot be filtered: a network only makes sense for one kind, outside trending.
    if (q.network && (q.kind === "all" || q.list === "trending")) {
      throw new ApiError(
        422,
        "invalid_filter",
        "A network needs one kind (series or films) and a list other than trending",
      );
    }
    try {
      return c.json(await browse.discover(q), 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(lookupRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    try {
      const key = await browse.findByImdb(c.req.valid("param").imdbId);
      if (!key) throw new ApiError(404, "title_not_found", "No title has this IMDb ID");
      return c.json({ key }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(logosRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    try {
      return c.json({ logos: await browse.logos(c.req.valid("query").refs.split(",")) }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(genreArtRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    try {
      return c.json({ art: await browse.genreArt(c.req.valid("query").kind) }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(genresRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    try {
      return c.json({ items: await browse.genres(c.req.valid("query").kind) }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(recommendationsRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    const [kind, id] = c.req.valid("param").key.split(":") as ["movie" | "tv", string];
    try {
      return c.json({ items: await browse.recommendations(kind, Number(id)) }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(collectionRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    try {
      return c.json(await browse.collection(c.req.valid("param").id), 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(personRoute, async (c) => {
    requireUser(c);
    if (!deps.people) throw new ApiError(404, "not_found", "Not found");
    try {
      return c.json(await deps.people.person(c.req.valid("param").id), 200);
    } catch (e) {
      if (e instanceof TmdbError && e.status === 404) {
        throw new ApiError(404, "person_not_found", "No such person");
      }
      return tmdbProblem(e);
    }
  });

  r.openapi(resolveRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    try {
      const found = await browse.resolve(c.req.valid("json").items);
      return c.json({ results: found.map(({ ref, key }) => ({ ref, key })) }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(importEpisodesRoute, async (c) => {
    requireUser(c);
    const { catalog } = need();
    const body = c.req.valid("json");
    try {
      const results = await findImportEpisodes(
        deps.dbs.catalogDb,
        catalog,
        body.titleKey as TitleKey,
        body.asks,
      );
      return c.json({ results }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(forYouRoute, async (c) => {
    const { user } = requireUser(c);
    if (!deps.forYou) throw new ApiError(404, "not_found", "Not found");
    return c.json(await deps.forYou.forUser(user.id), 200);
  });

  r.openapi(providersRoute, async (c) => {
    requireUser(c);
    const { browse } = need();
    try {
      return c.json({ items: await browse.providers(c.req.valid("query").country) }, 200);
    } catch (e) {
      return tmdbProblem(e);
    }
  });

  r.openapi(titleRoute, async (c) => {
    requireUser(c);
    const { catalog, browse } = need();
    const { key } = c.req.valid("param");
    const { lang, country } = c.req.valid("query");
    try {
      await catalog.ensure(key);
    } catch (e) {
      return tmdbProblem(e);
    }
    const languages = lang ? [lang, ...catalog.languages()] : catalog.languages();
    const view = buildTitleView(
      deps.dbs.catalogDb,
      key,
      languages,
      country,
      new Date(deps.now()).toISOString().slice(0, 10),
    );
    if (!view) throw new ApiError(404, "title_not_found", "No such title");
    const names = await browse.genres(view.kind, languages[0]).catch(() => []);
    const { genreIds, ...rest } = view;
    const genres = genreIds
      .map((id) => ({ id, name: names.find((n) => n.id === id)?.name ?? "" }))
      .filter((g) => g.name);
    // Scores come from the cache only; a missing one is fetched by the job within minutes.
    deps.ratings?.want(view.key);
    const ratings = deps.ratings?.get(view.key) ?? null;
    return c.json({ ...rest, genres, ratings, attribution: { justwatch: true as const } }, 200);
  });
}
