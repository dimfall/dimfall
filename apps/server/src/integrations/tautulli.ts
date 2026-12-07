import { z } from "zod";
import { anyKey, type PlexPlay } from "./plex.ts";

/**
 * Tautulli (ADR 0008): the complete, dated history of a Plex server, from the day it
 * was installed. Its API v2 (Tautulli's API reference and `plexpy/api2.py`): `GET /api/v2?cmd=…`,
 * the key in `X-Api-Key` (v2.18 and later) or `apikey`, every answer wrapped as
 * `{ response: { result, message, data } }`. Every request goes through the `request` the adapter
 * passes in, so it stays under the outgoing policy.
 */

/** Rows per page of `get_history`. */
const PAGE = 500;
/** 200,000 plays for one person: far beyond a home server, and a stop for one that never ends. */
const MAX_PAGES = 400;

export type TautulliRequest = <T>(
  params: Record<string, string>,
  schema: z.ZodType<T>,
  o?: { list?: boolean },
) => Promise<T>;

/** A number as Tautulli gives it: a number, a numeric string, or empty. */
const num = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  });
const text = z
  .string()
  .nullish()
  .transform((v) => v ?? "");

/** The answer around every command's data. */
export const envelope = z.object({
  response: z.object({
    result: z.string(),
    message: z.string().nullish(),
    data: z.unknown(),
  }),
});

/** `get_server_info`: the Plex server this Tautulli watches. */
export const serverInfo = z.object({
  pms_identifier: z.string().nullish(),
  pms_name: z.string().nullish(),
  pms_version: z.string().nullish(),
});

/** `get_users`: everyone Tautulli knows; `user_id` is the plex.tv account ID. */
const users = z.array(z.object({ user_id: anyKey }).passthrough());

/** One row of `get_history`: one viewing, or several sittings of one, grouped. */
const historyRow = z.object({
  /** When the (last sitting of the) viewing ended, in seconds. */
  stopped: num,
  /** When the last sitting began, in seconds. */
  date: num,
  user_id: anyKey.nullish(),
  media_type: text,
  rating_key: anyKey.nullish(),
  grandparent_rating_key: z
    .union([z.string(), z.number()])
    .nullish()
    .transform((v) => (v === null || v === undefined || v === "" ? null : String(v))),
  title: text,
  grandparent_title: z.string().nullish(),
  year: num,
  parent_media_index: num,
  media_index: num,
  /** 1 when watched past Tautulli's threshold; 0, 0.25, 0.5 or 0.75 for a partial play. */
  watched_status: num,
});
export type HistoryRow = z.infer<typeof historyRow>;
const historyPage = z.object({
  recordsFiltered: num,
  data: z.array(historyRow).default([]),
});

/** The Plex server Tautulli watches: its machine identifier and name. */
export async function tautulliServer(request: TautulliRequest) {
  const r = await request({ cmd: "get_server_info" }, serverInfo);
  return { machineId: r.pms_identifier || null, name: r.pms_name || null };
}

/** The plex.tv account IDs Tautulli has a history for. */
export async function tautulliUsers(request: TautulliRequest) {
  const r = await request({ cmd: "get_users" }, users, { list: true });
  return new Set(r.map((u) => u.user_id));
}

/**
 * A row as a viewing: only a film or episode that was watched (Tautulli's `watched_status` 1, past
 * its "watched" percentage, a setting there), dated when it ended. A
 * partial play is not a viewing.
 */
export function tautulliPlay(r: HistoryRow): PlexPlay | null {
  if (r.media_type !== "movie" && r.media_type !== "episode") return null;
  if (r.watched_status !== 1) return null;
  const at = r.stopped || r.date;
  if (!at || !r.rating_key) return null;
  const episode = r.media_type === "episode";
  return {
    ratingKey: r.rating_key,
    type: r.media_type,
    title: r.title,
    year: r.year && r.year > 0 ? r.year : null,
    grandparentRatingKey: episode ? r.grandparent_rating_key : null,
    grandparentTitle: episode ? (r.grandparent_title ?? null) : null,
    season: episode ? r.parent_media_index : null,
    number: episode ? r.media_index : null,
    at,
  };
}

/**
 * Everything one Plex account watched, newest first, a page at a time (`get_history` narrowed by
 * `user_id`, grouped so that one viewing in several sittings is one row, without what is playing
 * now).
 */
export async function tautulliHistory(request: TautulliRequest, userId: string) {
  const plays: PlexPlay[] = [];
  for (let start = 0, pages = 0; ; pages++) {
    if (pages >= MAX_PAGES) throw new Error("Tautulli's history is longer than expected");
    const page = await request(
      {
        cmd: "get_history",
        user_id: userId,
        grouping: "1",
        include_activity: "0",
        order_column: "date",
        order_dir: "desc",
        start: String(start),
        length: String(PAGE),
      },
      historyPage,
      { list: true },
    );
    for (const r of page.data) {
      // Narrowed by the account already; a row of anyone else is not this one's.
      if (r.user_id != null && r.user_id !== userId) continue;
      const p = tautulliPlay(r);
      if (p) plays.push(p);
    }
    start += page.data.length;
    const total = page.recordsFiltered;
    if (page.data.length === 0 || (total !== null ? start >= total : page.data.length < PAGE)) {
      break;
    }
  }
  return plays;
}
