// Queries and cache keys for tracking: session, Up Next, titles, library, search, discover and calendar.
import { getSession } from "@dimfall/api-client";
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { keys } from "./keys.ts";
import type { Preferences } from "./types.ts";

/** The signed-in session. */
export const useSession = () =>
  useQuery({ queryKey: keys.session, queryFn: () => getSession(), staleTime: 5 * 60_000 });

/** Up Next, also asked for by the route as soon as it is chosen (before its code has loaded). */
export const upNextQuery = queryOptions({
  queryKey: keys.upNext,
  queryFn: async () => unwrap(await api.GET("/up-next")),
});
/** Up Next. */
export const useUpNext = () => useQuery(upNextQuery);

/** A title, also asked for by its route as soon as it is chosen. */
export const titleQuery = (key: string) =>
  queryOptions({
    queryKey: keys.title(key),
    queryFn: async () => unwrap(await api.GET("/titles/{key}", { params: { path: { key } } })),
    // The cached copy serves while the server refreshes in the background.
    staleTime: 10 * 60_000,
  });
/** A title's facts. */
export const useTitle = (key: string) => useQuery(titleQuery(key));

/** My state of a title, also asked for outside a screen (the Library's batch marking). */
export const titleStateQuery = (key: string) =>
  queryOptions({
    queryKey: keys.titleState(key),
    queryFn: async () =>
      unwrap(await api.GET("/library/titles/{key}", { params: { path: { key } } })),
  });
/** My state of a title. */
export const useTitleState = (key: string) => useQuery(titleStateQuery(key));

/** My titles, by kind and sort order. */
export const useLibrary = (kind: "all" | "movie" | "tv" = "all", sort = "status") =>
  useQuery({
    queryKey: [...keys.library, kind, sort],
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrap(
        await api.GET("/library/titles", {
          params: { query: { kind, sort: sort as "status" | "watched" | "added" | "az" } },
        }),
      ),
  });

/** My preferences. */
export const usePreferences = () =>
  useQuery({
    queryKey: keys.preferences,
    queryFn: async () => unwrap(await api.GET("/me/preferences")),
    staleTime: 5 * 60_000,
  });

/** Changing a preference shows at once; the server's answer replaces it. */
export function useSetPreferences() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (change: Partial<Preferences>) =>
      unwrap(await api.PATCH("/me/preferences", { body: change })),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: keys.preferences });
      const before = client.getQueryData<Preferences>(keys.preferences);
      client.setQueryData<Preferences>(keys.preferences, (old) =>
        old ? { ...old, ...change } : old,
      );
      return { before };
    },
    onError: (_e, _c, ctx) => client.setQueryData(keys.preferences, ctx?.before),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.preferences });
      // Time zone and the stopped rule change statuses.
      void client.invalidateQueries({ queryKey: keys.upNext });
      void client.invalidateQueries({ queryKey: keys.library });
    },
  });
}

/** The status choices a title can take, in plain words. */
export type Status =
  | "want"
  | "watching"
  | "up_to_date"
  | "completed"
  | "paused"
  | "stopped"
  | "watched";

/** Read when shown, so a language change applies. */
export const seriesStatusLabels = (): Record<string, string> => ({
  want: m.status_want(),
  watching: m.status_watching(),
  up_to_date: m.status_up_to_date(),
  completed: m.status_completed(),
  paused: m.status_paused(),
  stopped: m.status_stopped(),
});
/** The status words for films, which differ from series. */
export const filmStatusLabels = (): Record<string, string> => ({
  want: m.status_want(),
  watched: m.status_watched(),
});

/** Search results for a text. */
export const useSearch = (q: string) =>
  useInfiniteQuery({
    queryKey: ["search", q],
    enabled: q.trim().length > 0,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET("/search", {
          params: { query: { q, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 5 * 60_000,
    // Keep the previous results on screen while the next ones load.
    placeholderData: keepPreviousData,
  });

/** What Discover can be asked for. */
export interface DiscoverArgs {
  list: "trending" | "popular" | "upcoming" | "anticipated" | "top_rated";
  kind: "all" | "movie" | "tv";
  genre?: number | undefined;
  /** A TMDB network (series) or studio (films). */
  network?: number | undefined;
  year?: number | undefined;
  minRating?: number | undefined;
  /** Original language, ISO 639-1. */
  language?: string | undefined;
  /** TMDB provider IDs joined with |: only what is on one of these services. */
  provider?: string | undefined;
  country?: string | undefined;
}

/** Pages of a Discover list. */
export const useDiscover = (a: DiscoverArgs) =>
  useInfiniteQuery({
    queryKey: ["discover", a],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET("/discover", {
          params: { query: { ...a, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 10 * 60_000,
    // A new filter keeps the old results on screen (dimmed) until the new ones are there.
    placeholderData: keepPreviousData,
  });

/** The genres of films or series. */
export const useGenres = (kind: "movie" | "tv") =>
  useQuery({
    queryKey: ["genres", kind],
    queryFn: async () => unwrap(await api.GET("/genres", { params: { query: { kind } } })).items,
    staleTime: 24 * 3_600_000,
  });

/** Logos of networks and studios ("tv:213", "movie:41077"), for the browse tiles. */
export const useBrandLogos = (refs: string[]) =>
  useQuery({
    queryKey: ["brand-logos", refs.join(",")],
    queryFn: async () =>
      unwrap(await api.GET("/brands/logos", { params: { query: { refs: refs.join(",") } } })).logos,
    staleTime: 7 * 24 * 3_600_000,
    enabled: refs.length > 0,
  });

/** A wide image per genre (TMDB path by genre ID), for the browse tiles. */
export const useGenreArt = (kind: "movie" | "tv") =>
  useQuery({
    queryKey: ["genre-art", kind],
    queryFn: async () => unwrap(await api.GET("/genres/art", { params: { query: { kind } } })).art,
    staleTime: 24 * 3_600_000,
  });

/** Streaming services of a country, for "my services" and the where-to-watch filter. */
export const useProviders = (country: string | null | undefined) =>
  useQuery({
    queryKey: ["providers", country],
    enabled: Boolean(country),
    queryFn: async () =>
      unwrap(await api.GET("/providers", { params: { query: { country: country as string } } }))
        .items,
    staleTime: 24 * 3_600_000,
  });

/** "Because you watched X": rails of recommendations from what I liked or watched lately. */
export const useForYou = () =>
  useQuery({
    queryKey: ["for-you"],
    queryFn: async () => unwrap(await api.GET("/recommendations")).rails,
    staleTime: 30 * 60_000,
  });

/** "More like this" on a title page. */
export const useRecommendations = (key: string) =>
  useQuery({
    queryKey: ["recommendations", key],
    queryFn: async () =>
      unwrap(await api.GET("/titles/{key}/recommendations", { params: { path: { key } } })).items,
    staleTime: 24 * 3_600_000,
  });

/** A film series, for the franchise block on a film's page. */
export const useCollection = (id: number | null) =>
  useQuery({
    queryKey: ["collection", id],
    enabled: id !== null,
    queryFn: async () =>
      unwrap(await api.GET("/collections/{id}", { params: { path: { id: id as number } } })),
    staleTime: 24 * 3_600_000,
  });

/** Which titles the calendar shows. */
export type CalendarFilter = "all" | "watching" | "watchlist";

/** Episodes and films in a range of days (my time zone). */
export const useCalendar = (from: string, to: string, filter: CalendarFilter, enabled = true) =>
  useQuery({
    enabled,
    queryKey: keys.calendar(from, to, filter),
    queryFn: async () =>
      unwrap(await api.GET("/calendar", { params: { query: { from, to, filter } } })),
    placeholderData: keepPreviousData,
  });

/** What airs soon, for the calendar. */
export const useCalendarFeed = () =>
  useQuery({
    queryKey: keys.calendarFeed,
    queryFn: async () => unwrap(await api.GET("/calendar/feed")),
  });

/** The diary, newest first, a page at a time (the kind and source are filters). */
export const useDiary = (kind: "all" | "movie" | "tv", source: string) =>
  useInfiniteQuery({
    queryKey: [...keys.diary, kind, source],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET("/diary", {
          params: { query: { kind, source, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
