import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { usePublicComments } from "../../app/instance.ts";

/**
 * How many reported comments wait for the operator (ADR 0022 §4), for the badge in the app shell.
 * Asked only by an admin, and only while public comments are on; it shares its cache with the
 * queue itself, so acting on a report updates the badge too.
 */
export function useOpenReports(isAdmin: boolean) {
  const on = usePublicComments().data === true;
  return useQuery({
    queryKey: ["admin", "comment-reports"],
    queryFn: async () => unwrap(await api.GET("/comments/reports")),
    enabled: isAdmin && on,
    staleTime: 60_000,
    select: (d) => d.open,
  });
}
