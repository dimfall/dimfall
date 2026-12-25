// My lists and which titles each one holds, for filtering the Library by a list.
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { listKeys } from "../lists/queries.ts";

export function useListFilter(enabled: boolean) {
  const all = useQuery({
    queryKey: listKeys.all,
    enabled,
    queryFn: async () => unwrap(await api.GET("/lists", { params: { query: {} } })).items,
  });
  const summaries = enabled ? (all.data ?? []) : [];
  const members = useQueries({
    queries: summaries.map((l) => ({
      queryKey: listKeys.one(l.id),
      queryFn: async () => unwrap(await api.GET("/lists/{id}", { params: { path: { id: l.id } } })),
    })),
    combine: (results) =>
      results.map((r) => (r.data ? new Set(r.data.items.map((i) => i.key as string)) : null)),
  });
  return {
    lists: summaries.map((l, n) => ({ id: l.id, name: l.name, members: members[n] ?? null })),
    loaded: all.data !== undefined,
  };
}
