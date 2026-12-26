// What is on my media server.

import type { components } from "@dimfall/api-client";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { keys } from "../tracking/keys.ts";

export type MyServerItem = components["schemas"]["MyServerItem"];
export type MyServerHome = components["schemas"]["MyServerHome"];
export type Mood = components["schemas"]["MyServerMood"];
export type ServerSort = "top" | "new" | "shortest" | "name";

export interface ServerFilters {
  type: "all" | "movie" | "tv";
  mood?: Mood | undefined;
  maxMinutes?: number | undefined;
}

const query = (f: ServerFilters) => ({
  type: f.type,
  ...(f.mood ? { mood: f.mood } : {}),
  ...(f.maxMinutes ? { maxMinutes: f.maxMinutes } : {}),
});

/** While the first look at the server runs, ask again until it is there. */
const LOOKING = 10_000;

/** Whether there is a linked server at all: what decides the tab. */
export const useMyServerState = () =>
  useQuery({
    queryKey: [...keys.myServer, "state"],
    queryFn: async () => unwrap(await api.GET("/my-server/state")).state,
    staleTime: 60_000,
  });

export const useMyServerHome = (f: ServerFilters, enabled = true) =>
  useQuery({
    queryKey: [...keys.myServer, "home", query(f)],
    queryFn: async () => unwrap(await api.GET("/my-server/home", { params: { query: query(f) } })),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.state === "building" ? LOOKING : false),
    enabled,
  });

export const useMyServerList = (f: ServerFilters, sort: ServerSort) =>
  useInfiniteQuery({
    queryKey: [...keys.myServer, "list", query(f), sort],
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET("/my-server", {
          params: { query: { ...query(f), sort, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.pages[0]?.state === "building" ? LOOKING : false),
  });

/** The servers this person could link an account on; only asked when nothing is linked. */
export const useLinkable = (enabled: boolean) =>
  useQuery({
    queryKey: ["me", "media-servers"],
    queryFn: async () => unwrap(await api.GET("/me/media-servers")),
    retry: false,
    enabled,
  });
