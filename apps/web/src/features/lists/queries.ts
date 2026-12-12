// Queries and cache keys for lists.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";

/** Query keys for lists. */
export const listKeys = {
  all: ["lists"] as const,
  withTitle: (key: string) => ["lists", "title", key] as const,
  one: (id: string) => ["lists", id] as const,
};

/** My lists; with a title, each one says whether it holds that title. */
export const useLists = (title?: string) =>
  useQuery({
    queryKey: title ? listKeys.withTitle(title) : listKeys.all,
    queryFn: async () =>
      unwrap(
        await api.GET("/lists", {
          params: { query: title ? { title: title as `movie:${number}` } : {} },
        }),
      ).items,
  });

/** One list with its titles. */
export const useList = (id: string) =>
  useQuery({
    queryKey: listKeys.one(id),
    queryFn: async () => unwrap(await api.GET("/lists/{id}", { params: { path: { id } } })),
  });

/** Anything that changes a list makes every list view out of date. */
export function useListMutations() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: listKeys.all });
  const key = (k: string) => k as `movie:${number}`;
  return {
    create: useMutation({
      mutationFn: async (b: { name: string; description?: string }) =>
        unwrap(await api.POST("/lists", { body: b })),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: async (v: { id: string; name?: string; description?: string }) =>
        unwrap(
          await api.PATCH("/lists/{id}", {
            params: { path: { id: v.id } },
            body: { name: v.name, description: v.description },
          }),
        ),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: async (id: string) =>
        unwrap(await api.DELETE("/lists/{id}", { params: { path: { id } } })),
      onSuccess: refresh,
    }),
    add: useMutation({
      mutationFn: async (v: { id: string; titleKey: string }) =>
        unwrap(
          await api.POST("/lists/{id}/items", {
            params: { path: { id: v.id } },
            body: { titleKey: key(v.titleKey) },
          }),
        ),
      onSuccess: refresh,
    }),
    removeItem: useMutation({
      mutationFn: async (v: { id: string; titleKey: string }) =>
        unwrap(
          await api.DELETE("/lists/{id}/items/{key}", {
            params: { path: { id: v.id, key: key(v.titleKey) } },
          }),
        ),
      onSuccess: refresh,
    }),
    reorder: useMutation({
      mutationFn: async (v: { id: string; keys: string[] }) =>
        unwrap(
          await api.PUT("/lists/{id}/order", {
            params: { path: { id: v.id } },
            body: { keys: v.keys.map(key) },
          }),
        ),
      onSuccess: refresh,
    }),
    share: useMutation({
      mutationFn: async (v: { id: string; userId: string; role: "view" | "edit" | null }) =>
        v.role
          ? unwrap(
              await api.PUT("/lists/{id}/members/{userId}", {
                params: { path: { id: v.id, userId: v.userId } },
                body: { role: v.role },
              }),
            )
          : unwrap(
              await api.DELETE("/lists/{id}/members/{userId}", {
                params: { path: { id: v.id, userId: v.userId } },
              }),
            ),
      onSuccess: refresh,
    }),
  };
}
