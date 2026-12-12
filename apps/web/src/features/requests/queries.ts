// Query keys for Seerr requests.
import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";

/** Cache key of my requests. */
export const MY_REQUESTS_KEY = ["server-requests", "mine"] as const;
/** Cache key of the admin's pending requests. */
export const PENDING_REQUESTS_KEY = ["server-requests", "pending"] as const;

/** My Seerr requests; `connected: false` when there is no Seerr (then nothing shows). */
export function useMyRequests() {
  return useQuery({
    queryKey: MY_REQUESTS_KEY,
    queryFn: async () => unwrap(await api.GET("/server/requests")),
    staleTime: 60_000,
  });
}

/** The admin's queue: requests waiting for approval on Seerr. */
export function usePendingRequests() {
  return useQuery({
    queryKey: PENDING_REQUESTS_KEY,
    queryFn: async () => unwrap(await api.GET("/server/requests/pending")),
    staleTime: 30_000,
  });
}
