// Where a title can be opened on my own media servers.
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";

const PLACES = ["server-places"] as const;
/** Whether I have a linked server, once an answer said so. Without one nothing asks again. */
const LINKED = [...PLACES, "linked"] as const;

/** After a link to a media server changes: where titles open has to be asked again. */
export function dropPlaces(client: QueryClient) {
  client.removeQueries({ queryKey: PLACES });
}

/**
 * The places a title (or one episode of it) opens. `settled` is false only while the first answer
 * is on its way, so a button is not swapped for another one under someone's finger.
 */
export function usePlaces(titleKey: string | null, episodeId?: number) {
  const client = useQueryClient();
  const enabled = titleKey !== null && client.getQueryData(LINKED) !== false;
  const q = useQuery({
    queryKey: [...PLACES, titleKey, episodeId ?? null],
    queryFn: async () => {
      const r = unwrap(
        await api.GET("/titles/{key}/places", {
          params: {
            path: { key: titleKey ?? "" },
            query: episodeId === undefined ? {} : { episode: episodeId },
          },
        }),
      );
      client.setQueryData(LINKED, r.linked);
      return r;
    },
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const places = q.data?.places ?? [];
  return {
    settled: !q.isLoading,
    /** While an answer is on its way: an earlier one said there is a server. */
    expected: q.isLoading && client.getQueryData(LINKED) === true,
    linked: q.data?.linked ?? false,
    /** On a server, whether or not it can be opened from here. */
    there: places.some((p) => p.hasSeason),
    /** The places with an address a browser can use. */
    open: places.flatMap((p) => (p.url && p.hasSeason ? [{ ...p, url: p.url }] : [])),
  };
}

export type OpenPlace = ReturnType<typeof usePlaces>["open"][number];
