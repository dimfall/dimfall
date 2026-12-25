// Batches the "on my server" label lookups for posters into few requests.
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../app/api.ts";
import { dropPlaces } from "../title/places.ts";

/** Where a title stands on my connected servers. */
export type ServerLabel = "available" | "partial" | "requested";

/** False once the server said nothing is connected: then no poster asks again. */
const CONNECTED = ["server-labels", "connected"] as const;

/** Cache key of one title's label. */
export const serverLabelKey = (key: string) => ["server-labels", "title", key] as const;

/** The label of a title whose poster does not ask for it. */
export const askServerLabel = (client: QueryClient, key: string) =>
  client
    .fetchQuery({
      queryKey: serverLabelKey(key),
      queryFn: () => load(key, client),
      staleTime: 5 * 60_000,
    })
    .catch(() => null);

/** Whether any server is connected, as far as known. */
export const mayHaveServer = (client: QueryClient) => client.getQueryData(CONNECTED) !== false;

/** After a link to a media server changes: what posters and buttons were told no longer holds. */
export function dropServerLabels(client: QueryClient) {
  client.removeQueries({ queryKey: ["server-labels"] });
  dropPlaces(client);
}
const BATCH = 100;
const WAIT_MS = 15;

let waiting = new Map<string, ((l: ServerLabel | null) => void)[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** Sends the keys asked for in the same moment as one request per hundred. */
async function flush(client: QueryClient) {
  const batch = waiting;
  waiting = new Map();
  timer = null;
  const keys = [...batch.keys()];
  for (let i = 0; i < keys.length; i += BATCH) {
    const part = keys.slice(i, i + BATCH);
    let labels: Record<string, ServerLabel> = {};
    try {
      const r = await api.GET("/server/labels", { params: { query: { keys: part.join(",") } } });
      if (r.data) {
        labels = r.data.labels;
        if (!r.data.connected) client.setQueryData(CONNECTED, false);
      }
    } catch {
      // No labels is fine: they are a hint, not the content.
    }
    for (const k of part) for (const done of batch.get(k) ?? []) done(labels[k] ?? null);
  }
}

function load(key: string, client: QueryClient) {
  return new Promise<ServerLabel | null>((resolve) => {
    waiting.set(key, [...(waiting.get(key) ?? []), resolve]);
    if (timer === null) timer = setTimeout(() => void flush(client), WAIT_MS);
  });
}

/**
 * A poster's label from the connected servers: on the server, partly there or
 * requested. All posters on a screen share one request; without any of these or a linked media server the first
 * answer says so and nothing is asked again.
 */
export function useServerLabel(key: string): ServerLabel | null {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: serverLabelKey(key),
    queryFn: () => load(key, client),
    enabled: mayHaveServer(client),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return q.data ?? null;
}
