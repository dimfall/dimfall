import type { JellystatRow } from "@dimfall/core";
import { z } from "zod";

/**
 * Jellystat (ADR 0007): the sessions of a Jellyfin server from the day it was installed. Its API
 * (version 1.1.x): the key in `x-api-token`, `POST /api/getUserHistory` with the Jellyfin user in
 * the body, paged. Every request goes through the `request` the adapter passes in, so it stays
 * under the outgoing policy.
 */

/** Rows per page. */
const PAGE = 500;
/** 500,000 sessions for one person: far beyond a home server, and a stop for one that never ends. */
const MAX_PAGES = 1000;

export type JellystatRequest = <T>(
  r: { method: "GET" | "POST"; path: string; body?: unknown },
  schema: z.ZodType<T>,
  o?: { list?: boolean },
) => Promise<T>;

const row = z.object({
  UserId: z.string().nullish(),
  NowPlayingItemId: z.string().nullish(),
  /** For an episode Jellystat puts the series in NowPlayingItemId and the episode here. */
  EpisodeId: z.string().nullish(),
  PlaybackDuration: z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v) => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) ? n : 0;
    }),
  ActivityDateInserted: z.string().nullish(),
});
const page = z.object({
  pages: z.number().nullish(),
  results: z.array(row).default([]),
});

/** Whether Jellystat answers to this key: any authenticated call will do. */
export async function jellystatCheck(request: JellystatRequest) {
  await request({ method: "GET", path: "/api/CheckForUpdates" }, z.unknown());
}

/**
 * Everything one Jellyfin user played, in order, a page at a time. Pages go on until the last one
 * Jellystat names, or, when it names none, until a page is shorter than asked for. `complete` is
 * false when paging stopped before that (an empty page too soon).
 */
export async function jellystatHistory(
  request: JellystatRequest,
  jellyfinUserId: string,
): Promise<{ rows: JellystatRow[]; complete: boolean }> {
  const rows: JellystatRow[] = [];
  for (let p = 1; ; p++) {
    if (p > MAX_PAGES) throw new Error("Jellystat's history is longer than expected");
    const r = await request(
      {
        method: "POST",
        path: `/api/getUserHistory?size=${PAGE}&page=${p}&sort=ActivityDateInserted&desc=false`,
        body: { userid: jellyfinUserId },
      },
      page,
      { list: true },
    );
    for (const x of r.results) {
      const itemId = x.EpisodeId || x.NowPlayingItemId;
      if (!itemId || !x.ActivityDateInserted) continue;
      rows.push({
        itemId,
        end: x.ActivityDateInserted,
        seconds: x.PlaybackDuration,
      });
    }
    const last = r.pages ?? null;
    // An empty page before the last one named is a stop that should not have happened.
    if (r.results.length === 0) return { rows, complete: last === null || p >= last };
    if (last !== null ? p >= last : r.results.length < PAGE) return { rows, complete: true };
  }
}
