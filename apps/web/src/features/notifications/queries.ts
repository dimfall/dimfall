// Queries for notifications, rules and push devices.
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { pushState } from "../../platform/push.ts";
import { keys } from "../tracking/keys.ts";

const FIVE_MINUTES = 5 * 60_000;

/** The list behind the bell, newest first; asked again every few minutes for the unread count. */
export const useNotifications = () =>
  useInfiniteQuery({
    queryKey: keys.notifications,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET("/notifications", {
          params: { query: pageParam ? { cursor: pageParam } : {} },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: FIVE_MINUTES,
  });

/** When I want to be notified. */
export const useNotificationRule = () =>
  useQuery({
    queryKey: keys.notificationRules,
    queryFn: async () => unwrap(await api.GET("/notifications/rules")),
  });

/** The devices that get push for me. */
export const usePushDevices = () =>
  useQuery({
    queryKey: keys.pushDevices,
    queryFn: async () => unwrap(await api.GET("/push/subscriptions")),
  });

/** Whether push is on, off or unsupported on this device. */
export const usePushState = () =>
  useQuery({ queryKey: keys.pushState, queryFn: () => pushState(), staleTime: 0 });

/** Marks every notification read (the bell's and the page's button). */
export function useMarkAllRead() {
  const client = useQueryClient();
  const { data } = useNotifications();
  const unread = data?.pages[0]?.unread ?? 0;
  return {
    unread,
    markAll: async () => {
      await api.POST("/notifications/read", { body: { all: true } }).catch(() => undefined);
      void client.invalidateQueries({ queryKey: keys.notifications });
    },
  };
}

/** What I hear about my own media server. */
export const useServerNews = (enabled: boolean) =>
  useQuery({
    queryKey: keys.serverNews,
    queryFn: async () => unwrap(await api.GET("/notifications/server")),
    enabled,
  });
export type ServerNews = NonNullable<ReturnType<typeof useServerNews>["data"]>;
