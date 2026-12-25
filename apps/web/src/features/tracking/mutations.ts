import type { QueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { markUnreachable } from "../../app/connection.ts";
import { mutationKeys } from "../../app/query.ts";
import { keys } from "./keys.ts";
import { withEvents, withOpinion, withoutEvents } from "./optimistic.ts";
import type { Status } from "./queries.ts";
import type { AddEventsBody, OpinionChange, TitleState } from "./types.ts";

/**
 * Writes of one scope run one after another, in the order they were made, also when the queue
 * is sent after being offline: a mark and its undo must not swap places.
 */
const WRITE_SCOPE = { id: "events" };

const titlesOf = (events: { titleKey: string }[]) => [...new Set(events.map((e) => e.titleKey))];

/** A request that never reached the server: wait offline instead of failing the write. */
async function sendOrWait<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (e) {
    if (e instanceof TypeError) markUnreachable();
    throw e;
  }
}

/** How often events the server could not look up yet (`title_pending`) are sent again. */
const PENDING_ROUNDS = 20;

/**
 * Sends marks. The server looks up a limited number of new titles per request and answers
 * `title_pending` for the rest (a whole collection marked at once): those are sent again until
 * they are in, so none is lost; what is still pending at the end stays refused and is told.
 */
export async function sendEvents(body: AddEventsBody) {
  let result = unwrap(await api.POST("/events", { body }));
  for (let round = 1; round < PENDING_ROUNDS; round++) {
    const pending = new Set(
      (result.rejected ?? []).filter((r) => r.code === "title_pending").map((r) => r.id),
    );
    if (pending.size === 0) break;
    const next = unwrap(
      await api.POST("/events", {
        body: { ...body, events: body.events.filter((e) => pending.has(e.id)) },
      }),
    );
    result = {
      ...next,
      created: [...result.created, ...next.created],
      existing: [...result.existing, ...next.existing],
      rejected: [...result.rejected.filter((r) => !pending.has(r.id)), ...next.rejected],
    };
  }
  return result;
}

/**
 * The functions behind the write keys. They must be registered before the saved queue is
 * restored: a write that waited through a reload finds its function here by its key. Each write
 * carries its own event IDs, so sending it twice is harmless (ADR 0004).
 */
export function registerMutationDefaults(client: QueryClient) {
  client.setMutationDefaults(mutationKeys.addEvents, {
    scope: WRITE_SCOPE,
    mutationFn: (body: AddEventsBody) => sendOrWait(() => sendEvents(body)),
    onMutate: async (body: AddEventsBody) => {
      for (const key of titlesOf(body.events)) {
        await client.cancelQueries({ queryKey: keys.titleState(key) });
        client.setQueryData<TitleState>(keys.titleState(key), (old) =>
          // A title never opened here has no state yet, and none is made up: its page would
          // show this one mark as all there is until the server answers.
          old
            ? withEvents(
                old,
                body.events.filter((e) => e.titleKey === key),
              )
            : undefined,
        );
      }
    },
    onSettled: (_data, _error, body: AddEventsBody) => settle(client, titlesOf(body.events)),
  });

  // A status change joins the same queue as marks: offline it waits, after a reload it is still
  // there, and it never overtakes a mark made before it.
  client.setMutationDefaults(mutationKeys.setStatus, {
    scope: WRITE_SCOPE,
    mutationFn: (v: StatusChange) =>
      sendOrWait(async () =>
        unwrap(
          await api.PATCH("/library/titles/{key}", {
            params: { path: { key: v.key } },
            body: { status: v.status },
          }),
        ),
      ),
    onMutate: async (v: StatusChange) => {
      await client.cancelQueries({ queryKey: keys.titleState(v.key) });
      client.setQueryData<TitleState>(keys.titleState(v.key), (old) =>
        old ? { ...old, manualStatus: v.status, status: v.status ?? old.status } : old,
      );
    },
    onSettled: (_d, _e, v: StatusChange) => settle(client, [v.key]),
  });

  // Ratings, reactions and reviews carry the time of the tap, so a change that waited offline
  // does not overwrite a newer one made on another device (the newest wins per field).
  client.setMutationDefaults(mutationKeys.setOpinion, {
    scope: WRITE_SCOPE,
    // `sentAt` is the device clock at the moment of sending, so the server can take out the
    // device's offset (engineering §4); `at` stays the moment of the tap.
    mutationFn: ({ target, ...body }: OpinionChange) =>
      sendOrWait(async () =>
        unwrap(
          await api.PATCH("/opinions/{target}", {
            params: { path: { target } },
            body: { ...body, sentAt: new Date().toISOString() },
          }),
        ),
      ),
    onMutate: async (c: OpinionChange) => {
      await client.cancelQueries({ queryKey: keys.titleState(c.titleKey) });
      client.setQueryData<TitleState>(keys.titleState(c.titleKey), (old) =>
        old ? withOpinion(old, c) : undefined,
      );
    },
    onSettled: (_d, _e, c: OpinionChange) => {
      // A character vote moves the count everyone sees.
      if (c.character !== undefined) {
        void client.invalidateQueries({ queryKey: keys.characterVotes(c.target) });
      }
      return settle(client, [c.titleKey]);
    },
  });

  client.setMutationDefaults(mutationKeys.deleteEvents, {
    scope: WRITE_SCOPE,
    mutationFn: (vars: { ids: string[]; titleKeys: string[] }) =>
      sendOrWait(async () => unwrap(await api.DELETE("/events", { body: { ids: vars.ids } }))),
    onMutate: async (vars: { ids: string[]; titleKeys: string[] }) => {
      for (const key of vars.titleKeys) {
        await client.cancelQueries({ queryKey: keys.titleState(key) });
        client.setQueryData<TitleState | undefined>(keys.titleState(key), (old) =>
          withoutEvents(old, vars.ids),
        );
      }
    },
    onSettled: (_d, _e, vars: { ids: string[]; titleKeys: string[] }) =>
      settle(client, vars.titleKeys),
  });

  // Undo of a removal: the same viewings come back (they wait in the queue like any write).
  client.setMutationDefaults(mutationKeys.restoreEvents, {
    scope: WRITE_SCOPE,
    mutationFn: (vars: { ids: string[]; titleKeys: string[] }) =>
      sendOrWait(async () =>
        unwrap(await api.POST("/events/restore", { body: { ids: vars.ids } })),
      ),
    onSettled: (_d, _e, vars: { ids: string[]; titleKeys: string[] }) => {
      settle(client, vars.titleKeys);
      void client.invalidateQueries({ queryKey: keys.diary });
    },
  });
}

/** A change of a title's status, for the toast and undo. */
export interface StatusChange {
  key: string;
  status: Status | null;
}

/** After a write: ask the server for the truth, but only once the queue is empty. */
function settle(client: QueryClient, titleKeys: string[]) {
  if (client.isMutating({ predicate: (m) => m.state.isPaused }) > 0) return;
  for (const key of titleKeys) void client.invalidateQueries({ queryKey: keys.titleState(key) });
  void client.invalidateQueries({ queryKey: keys.upNext });
  // A notification about an episode shows whether it has been watched.
  void client.invalidateQueries({ queryKey: keys.notifications });
  void client.invalidateQueries({ queryKey: keys.library });
  void client.invalidateQueries({ queryKey: keys.myServer });
}
