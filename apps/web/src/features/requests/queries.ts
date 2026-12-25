// Query keys for Seerr requests.
import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { useSession } from "../tracking/queries.ts";

/** Everything cached about requests, to ask again after a change. */
export const REQUESTS_KEY = ["server-requests"] as const;
/** Cache key of my requests. */
export const MY_REQUESTS_KEY = [...REQUESTS_KEY, "mine"] as const;
/** Cache key of the requests waiting for approval. */
export const PENDING_REQUESTS_KEY = [...REQUESTS_KEY, "pending"] as const;

/** My Seerr requests; `connected: false` when there is no Seerr (then nothing shows). */
export function useMyRequests() {
  return useQuery({
    queryKey: MY_REQUESTS_KEY,
    queryFn: async () => unwrap(await api.GET("/server/requests")),
    staleTime: 60_000,
  });
}

/** Whether the signed-in person may approve requests. */
export function useMayApprove() {
  return (useSession().data?.user.role ?? "").split(",").includes("admin");
}

/** The requests waiting for approval on Seerr; only ever asked for by who may approve. */
export function useWaitingRequests(connected: boolean) {
  const may = useMayApprove();
  const q = useQuery({
    queryKey: PENDING_REQUESTS_KEY,
    queryFn: async () => unwrap(await api.GET("/server/requests/pending")),
    staleTime: 30_000,
    enabled: may && connected,
  });
  // A disabled query still hands out what is cached.
  return { ...q, data: may && connected ? q.data : undefined };
}
