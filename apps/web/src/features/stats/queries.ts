// Queries for statistics.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import type { toQuery } from "./filters.ts";

type Query = ReturnType<typeof toQuery>;

/** Statistics with the Advanced filters, the comparison and the extra insights. */
export const useAdvancedStats = (query: Query, enabled: boolean) =>
  useQuery({
    queryKey: ["stats", "advanced", query],
    queryFn: async () => unwrap(await api.GET("/stats", { params: { query } })),
    enabled,
    staleTime: 60_000,
    // Keep the cards on screen (faded) while other filters load.
    placeholderData: keepPreviousData,
  });

/** The Advanced statistics answer. */
export type AdvancedStats = NonNullable<ReturnType<typeof useAdvancedStats>["data"]>;
/** The extra insights of the Advanced answer. */
export type AdvancedData = NonNullable<AdvancedStats["advanced"]>;
