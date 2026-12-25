// Where a title stands on Seerr, Sonarr and Radarr, and asking for it.
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { useToast } from "../../ui/Toast.tsx";
import { serverLabelKey } from "../browse/serverLabels.ts";
import { REQUESTS_KEY } from "./queries.ts";

const statusQuery = (titleKey: string) => ({
  queryKey: ["server-status", titleKey] as const,
  queryFn: async () =>
    unwrap(await api.GET("/titles/{key}/server", { params: { path: { key: titleKey } } })),
  staleTime: 60_000,
});

/** Where a title stands on the connected servers. */
export const useServerStatus = (titleKey: string | null) =>
  useQuery({ ...statusQuery(titleKey ?? ""), enabled: titleKey !== null });

type ServerStatus = NonNullable<ReturnType<typeof useServerStatus>["data"]>;

/** What is left to ask for: seasons of a series, a whole title, or nothing. */
export function requestable(s: ServerStatus): "seasons" | "title" | null {
  if (!s.canRequest) return null;
  const seasons = s.seerr?.seasons;
  if (seasons?.length) return seasons.some((x) => x.state === "none") ? "seasons" : null;
  const status = s.seerr?.status ?? null;
  const has =
    status === "available" ||
    status === "processing" ||
    status === "pending" ||
    s.seerr?.requested ||
    s.library?.downloading ||
    (s.library?.inLibrary && s.library.complete);
  return has ? null : "title";
}

/** Asks once, outside a component's own rendering; null when it cannot be told. */
export const askStatus = (client: QueryClient, titleKey: string): Promise<ServerStatus | null> =>
  client.fetchQuery({ ...statusQuery(titleKey), retry: false }).catch(() => null);

/** Sends a request through Seerr and says how it went. */
export function useRequest() {
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  async function send(titleKey: string, seasons?: number[]): Promise<boolean> {
    // A second press while the first is on its way.
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    try {
      const r = unwrap(
        await api.POST("/titles/{key}/request", {
          params: { path: { key: titleKey } },
          ...(seasons ? { body: { seasons } } : {}),
        }),
      );
      client.setQueryData(statusQuery(titleKey).queryKey, r.status);
      // The poster says so too, unless it already says part of it is there.
      client.setQueryData(serverLabelKey(titleKey), (l: unknown) => l ?? "requested");
      void client.invalidateQueries({ queryKey: REQUESTS_KEY });
      toast.show({
        message: r.asOwnAccount ? m.server_request_sent() : m.server_request_sent_shared(),
      });
      return true;
    } catch (e) {
      toast.show({
        message:
          problemCode(e) === "no_account"
            ? m.server_request_no_account()
            : m.server_request_failed(),
      });
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return { busy, send };
}
