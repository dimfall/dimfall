// Queries for the friends overview.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { keys } from "../tracking/keys.ts";

/** Query keys for friends. */
export const friendKeys = {
  all: ["friends"] as const,
  settings: ["friends", "settings"] as const,
};

/** The answer of the friends overview. */
export type FriendsOverview = Awaited<ReturnType<typeof getFriends>>;
/** A person in the friends overview. */
export type Person = FriendsOverview["friends"][number];

const getFriends = async () => unwrap(await api.GET("/friends"));

/** My friends, open requests, and how friends are found on this server. */
export const useFriends = () =>
  useQuery({ queryKey: friendKeys.all, queryFn: getFriends, staleTime: 60_000 });

/** Friend actions; each answer refreshes the friends and the notifications that mention them. */
export function useFriendActions() {
  const client = useQueryClient();
  const settle = (data?: FriendsOverview) => {
    if (data) client.setQueryData(friendKeys.all, data);
    else void client.invalidateQueries({ queryKey: friendKeys.all });
    void client.invalidateQueries({ queryKey: keys.notifications });
  };
  return {
    request: async (to: { username: string } | { email: string }) => {
      const r = unwrap(await api.POST("/friends/requests", { body: to }));
      settle();
      return r;
    },
    accept: async (userId: string) =>
      settle(unwrap(await api.POST("/friends/{userId}/accept", { params: { path: { userId } } }))),
    remove: async (userId: string) =>
      settle(unwrap(await api.DELETE("/friends/{userId}", { params: { path: { userId } } }))),
    invite: async () => unwrap(await api.POST("/friends/invites")),
    answerTogether: async (ids: string[], approve: boolean) => {
      const r = unwrap(await api.POST("/together/answer", { body: { ids, approve } }));
      void client.invalidateQueries({ queryKey: keys.notifications });
      void client.invalidateQueries({ queryKey: keys.diary });
      void client.invalidateQueries({ queryKey: keys.upNext });
      return r;
    },
  };
}
