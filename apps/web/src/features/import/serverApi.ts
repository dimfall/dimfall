import { api, unwrap } from "../../app/api.ts";
import type { ImportApi } from "./run.ts";

/** The server takes at most this many event IDs per removal or restore. */
const UNDO_BATCH = 1000;

async function inBatches(ids: string[], send: (batch: string[]) => Promise<void>) {
  for (let i = 0; i < ids.length; i += UNDO_BATCH) await send(ids.slice(i, i + UNDO_BATCH));
}

/** Undoes a whole import: its viewings go (as tombstones, so they can come back). */
export function removeImported(ids: string[]) {
  return inBatches(ids, async (batch) => {
    unwrap(await api.DELETE("/events", { body: { ids: batch } }));
  });
}

/** Brings the viewings of an undone import back. */
export function restoreImported(ids: string[]) {
  return inBatches(ids, async (batch) => {
    unwrap(await api.POST("/events/restore", { body: { ids: batch } }));
  });
}

/** The import's view of the server: the same endpoints the rest of the app uses. */
export const serverApi: ImportApi = {
  async addEvents(events, o) {
    return unwrap(
      await api.POST("/events", {
        body: {
          events: events.map((e) => ({ ...e, source: e.source as `import:${string}` })),
          ...(o?.markOnServers ? { markOnServers: true } : {}),
        },
      }),
    );
  },
  async setRating(r) {
    unwrap(
      await api.PATCH("/opinions/{target}", {
        params: { path: { target: r.target } },
        // The time the rating was given, so a newer rating made here is never overwritten.
        body: { titleKey: r.titleKey, at: r.at, rating: r.rating },
      }),
    );
  },
  async tracked() {
    const res = unwrap(await api.GET("/library/titles", { params: { query: { kind: "all" } } }));
    return new Set(res.items.map((i) => i.key));
  },
  async resolve(items) {
    return unwrap(
      await api.POST("/import/resolve", {
        body: {
          items: items.map((i) => ({
            ref: i.ref,
            kind: i.kind,
            ...(i.imdb ? { imdb: i.imdb } : {}),
            ...(i.tvdb ? { tvdb: i.tvdb } : {}),
            ...(i.title ? { title: i.title } : {}),
            ...(i.year ? { year: i.year } : {}),
          })),
        },
      }),
    ).results;
  },
  async episodes(titleKey, asks) {
    return unwrap(
      await api.POST("/import/episodes", {
        body: { titleKey: titleKey as `tv:${number}`, asks },
      }),
    ).results;
  },
  async setOpinion(o) {
    // One change per field, each at its own time: the newest wins per field.
    const send = async (at: string, change: Record<string, unknown>) =>
      unwrap(
        await api.PATCH("/opinions/{target}", {
          params: { path: { target: o.target } },
          body: { titleKey: o.titleKey as `movie:${number}`, at, ...change },
        }),
      );
    if (o.reaction) await send(o.reaction.at, { reaction: o.reaction.value });
    if (o.review) {
      const { at, ...review } = o.review;
      await send(at, { review });
    }
  },
  async setStatus(key, status) {
    unwrap(
      await api.PATCH("/library/titles/{key}", {
        params: { path: { key: key as `movie:${number}` } },
        body: { status: status as "want" },
      }),
    );
  },
  async listNames() {
    const res = unwrap(await api.GET("/lists", {}));
    return new Set(res.items.filter((l) => l.role === "owner").map((l) => l.name));
  },
  async createList(l) {
    const made = unwrap(
      await api.POST("/lists", {
        body: { name: l.name, ...(l.description ? { description: l.description } : {}) },
      }),
    );
    for (const titleKey of l.items) {
      unwrap(
        await api.POST("/lists/{id}/items", {
          params: { path: { id: made.id } },
          body: { titleKey: titleKey as `movie:${number}` },
        }),
      );
    }
  },
  async setWant(key) {
    unwrap(
      await api.PATCH("/library/titles/{key}", {
        params: { path: { key: key as `movie:${number}` } },
        body: { status: "want" },
      }),
    );
  },
};
