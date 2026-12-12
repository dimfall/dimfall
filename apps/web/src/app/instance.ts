import { useQuery } from "@tanstack/react-query";
import { api } from "./api.ts";
import { queryClient } from "./query.ts";

/** What `/instance` tells a client about the server. */
export interface InstanceInfo {
  name: string;
  version: string;
  mode: Mode;
  supportUrl: string | null;
  /** Public episode threads are switched on (public instance only, ADR 0022). */
  publicComments?: boolean;
  /** Passkeys can be used: the server knows its public address (ADR 0009). */
  passkeys?: boolean;
  /** Ways to sign in beyond a password, set up by the admin (Jellyfin, OIDC providers). */
  signInProviders?: SignInProvider[];
}

/** A sign-in method beyond the password that the admin set up. */
export interface SignInProvider {
  id: string;
  name: string;
  kind: "jellyfin" | "oidc";
}

/** Public facts about the server, for About and the support entry. */
export async function instanceInfo(): Promise<InstanceInfo | null> {
  const res = await api.GET("/instance");
  return (res.data as InstanceInfo | undefined) ?? null;
}

/** The deployment mode; the app only branches on it at the edges listed in the brief. */
export type Mode = "public" | "selfhosted";

/** Whether the "Everyone" view of comments exists here: on a public instance, and the operator switched it on. */
export const usePublicComments = () =>
  useQuery({
    queryKey: ["instance-public-comments"],
    queryFn: async () => {
      try {
        return (await api.GET("/instance")).data?.publicComments === true;
      } catch {
        return false;
      }
    },
    staleTime: 60_000,
  });

/** Whether this server offers passkeys: only once its public address is set (ADR 0009). */
export const usePasskeysOffered = () =>
  useQuery({
    queryKey: ["instance-passkeys"],
    queryFn: async () => {
      try {
        return (await api.GET("/instance")).data?.passkeys === true;
      } catch {
        return false;
      }
    },
    staleTime: 60_000,
  });

/** The extra sign-in providers this server offers; none while unknown (offline, old server). */
export const useSignInProviders = () =>
  useQuery({
    queryKey: ["instance-sign-in"],
    queryFn: async (): Promise<SignInProvider[]> => {
      try {
        return (await api.GET("/instance")).data?.signInProviders ?? [];
      } catch {
        return [];
      }
    },
    staleTime: 60_000,
  });

/**
 * How this server runs. Read once and kept; only the few edges that differ by mode may
 * look at it. Unknown (offline, old server): self-hosted, the mode with fewer assumptions.
 */
const MODE_KEY = ["instance-mode"] as const;
const readMode = async (): Promise<Mode> => {
  try {
    return ((await api.GET("/instance")).data?.mode as Mode | undefined) ?? "selfhosted";
  } catch {
    return "selfhosted";
  }
};

/** The server's mode, fetched once and then kept; `selfhosted` when it cannot be read. */
export async function instanceMode(): Promise<Mode> {
  return queryClient.fetchQuery({
    queryKey: MODE_KEY,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: readMode,
  });
}

/**
 * The mode for a component, under the same cache entry. Its query function reads the server
 * itself: one that called `instanceMode` would wait on its own fetch of the same key for ever.
 */
export const useInstanceMode = () =>
  useQuery({ queryKey: MODE_KEY, queryFn: readMode, staleTime: Number.POSITIVE_INFINITY });
