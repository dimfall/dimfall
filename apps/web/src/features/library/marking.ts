// Marking from the Library: what a title needs loaded, and many viewings as one batch with one Undo.
import { uuidv7 } from "@dimfall/core";
import {
  onlineManager,
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { useToast } from "../../ui/Toast.tsx";
import { keys } from "../tracking/keys.ts";
import { titleQuery, titleStateQuery } from "../tracking/queries.ts";
import type { AddEventsBody, Library, NewEvent } from "../tracking/types.ts";
import { chunk, type Item, needsState, type Planned } from "./model.ts";

/** The most viewings one request can carry. */
const MAX_EVENTS = 1000;

/**
 * A title and my state of it: from the server when there is a connection, else from what this
 * device still has. Null when neither is there.
 */
export async function loadTitle(client: QueryClient, item: Item) {
  const online = onlineManager.isOnline();
  const title = titleQuery(item.key);
  const state = titleStateQuery(item.key);
  try {
    const view =
      client.getQueryData(title.queryKey) ?? (online ? await client.fetchQuery(title) : undefined);
    if (!view) return null;
    if (!needsState(item)) return { view, state: client.getQueryData(state.queryKey) };
    const mine = online ? await client.fetchQuery(state) : client.getQueryData(state.queryKey);
    return mine ? { view, state: mine } : null;
  } catch {
    return null;
  }
}

/** Changes titles in every cached library list, and returns how to put them back. */
export function patchLibrary(client: QueryClient, change: Map<string, (i: Item) => Item>) {
  const before = client.getQueriesData<Library>({ queryKey: keys.library });
  client.setQueriesData<Library>({ queryKey: keys.library }, (old) =>
    old ? { ...old, items: old.items.map((i) => change.get(i.key)?.(i) ?? i) } : old,
  );
  return () => {
    const kept = new Map(before.flatMap(([, d]) => d?.items ?? []).map((i) => [i.key, i]));
    client.setQueriesData<Library>({ queryKey: keys.library }, (old) =>
      old
        ? { ...old, items: old.items.map((i) => (change.has(i.key) && kept.get(i.key)) || i) }
        : old,
    );
  };
}

/**
 * Marks many titles at once, as ordinary events through the write queue. The list shows it at
 * once, and one Undo removes exactly these events, also when they are still waiting to be sent.
 */
export function useBatchMark() {
  const client = useQueryClient();
  const toast = useToast();
  const add = useMutation<unknown, Error, AddEventsBody>({ mutationKey: mutationKeys.addEvents });
  const remove = useMutation<unknown, Error, { ids: string[]; titleKeys: string[] }>({
    mutationKey: mutationKeys.deleteEvents,
  });

  return (planned: Planned[], what: string) => {
    if (planned.length === 0) return;
    const now = Date.now();
    const watchedAt = new Date(now).toISOString();
    const events: NewEvent[] = planned.map((p, i) => ({
      id: uuidv7(now + i),
      titleKey: p.titleKey as NewEvent["titleKey"],
      episodeId: p.episodeId,
      watchedAt,
      precision: "exact",
    }));
    const added = new Map<string, number>();
    for (const e of events) added.set(e.titleKey, (added.get(e.titleKey) ?? 0) + 1);
    const restore = patchLibrary(
      client,
      new Map(
        [...added].map(([key, n]) => [
          key,
          (i: Item) => ({
            ...i,
            watchedCount: i.watchedCount + n,
            lastViewingAt: watchedAt,
            status: i.kind === "movie" ? "watched" : i.status === "want" ? "watching" : i.status,
          }),
        ]),
      ),
    );
    const parts = chunk(events, MAX_EVENTS);
    for (const part of parts) add.mutate({ events: part });
    toast.show({
      message: m.library_marked({ what }),
      actionLabel: m.undo(),
      onAction: () => {
        restore();
        for (const part of parts) {
          remove.mutate({
            ids: part.map((e) => e.id),
            titleKeys: [...new Set(part.map((e) => e.titleKey))],
          });
        }
      },
    });
  };
}
