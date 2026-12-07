/**
 * A fake Tautulli, built from its API reference (github.com/Tautulli/Tautulli/wiki/Tautulli-API-
 * Reference) and its source (`plexpy/api2.py`, `plexpy/datafactory.py`): `GET /api/v2?cmd=…`, the
 * key in `X-Api-Key` (v2.18 and later) or `apikey`, every answer in
 * `{ response: { result, message, data } }`, a wrong key a 401 with "Invalid apikey". History rows
 * have every field the reference lists, with anonymised values.
 */

/** A made-up key: Tautulli makes 32 characters. */
export const TAUTULLI_KEY = "fake".repeat(8);

export type Row = Record<string, unknown>;

export interface TautulliState {
  /** The Plex server it watches. */
  machineId: string;
  /** plex.tv account IDs, as `get_users` gives them (strings). */
  users: string[];
  history: Row[];
  /** Not answering at all. */
  down?: boolean;
  /** The key it accepts now; `TAUTULLI_KEY` unless it was made anew. */
  key?: string;
  /** Before v2.18: reads the key only from the address. */
  old?: boolean;
}

const answer = (status: number, result: string, message: string | null, data: unknown) => ({
  status,
  text: JSON.stringify({ response: { result, message, data } }),
});

/** One row of `get_history`: one viewing (grouped sittings) of one item by one account. */
export function historyRow(o: Row & { user_id: number; stopped: number }): Row {
  const episode = o.media_type === "episode";
  const started = (o.stopped as number) - 2400;
  return {
    date: started,
    friendly_name: `User ${o.user_id}`,
    full_title: episode ? `${o.grandparent_title} - ${o.title}` : o.title,
    grandparent_rating_key: episode ? 100 : "",
    grandparent_title: episode ? "The Lantern Keepers" : "",
    original_title: "",
    group_count: 1,
    group_ids: "1",
    guid: episode ? "plex://episode/5d9c0000" : "plex://movie/5d9c0001",
    ip_address: "192.168.1.20",
    live: 0,
    location: "lan",
    machine_id: "client-1",
    media_index: episode ? 1 : "",
    media_type: "movie",
    originally_available_at: "2019-03-01",
    parent_media_index: episode ? 1 : "",
    parent_rating_key: episode ? 101 : "",
    parent_title: episode ? "Season 1" : "",
    paused_counter: 0,
    percent_complete: 98,
    platform: "Chrome",
    play_duration: 2400,
    product: "Plex Web",
    player: "Chrome",
    rating_key: 10,
    reference_id: 1,
    relayed: 0,
    row_id: 1,
    secure: 1,
    session_key: null,
    started,
    state: null,
    thumb: "/library/metadata/10/thumb/1",
    title: "Northbound",
    transcode_decision: "direct play",
    user: `user${o.user_id}`,
    watched_status: 1,
    year: 2019,
    ...o,
  };
}

/** The fake: answers like Tautulli for the key it knows; records every call, never the key. */
export function fakeTautulli(state: TautulliState, calls: string[]) {
  return (url: string, init: { headers?: Record<string, string> }) => {
    const u = new URL(url);
    const q = u.searchParams;
    const header = state.old ? undefined : init.headers?.["x-api-key"];
    const key = header ?? q.get("apikey");
    const shown = new URLSearchParams(q);
    if (shown.has("apikey")) shown.set("apikey", "…");
    calls.push(`GET ${u.host}${u.pathname}?${shown}`);
    if (state.down) throw new Error("connect ECONNREFUSED");
    if (u.pathname !== "/api/v2") return { status: 404, text: "Not found" };
    if (!key) {
      return answer(
        401,
        "error",
        "Parameter apikey is required or X-Api-Key header is required",
        {},
      );
    }
    if (key !== (state.key ?? TAUTULLI_KEY)) return answer(401, "error", "Invalid apikey", {});
    const cmd = q.get("cmd");
    if (cmd === "get_server_info") {
      return answer(200, "success", null, {
        pms_identifier: state.machineId,
        pms_ip: "192.168.1.10",
        pms_name: "Home Plex",
        pms_platform: "Linux",
        pms_plexpass: 1,
        pms_port: 32400,
        pms_ssl: 0,
        pms_url: "http://192.168.1.10:32400",
        pms_url_manual: 0,
        pms_version: "1.41.0",
      });
    }
    if (cmd === "get_users") {
      return answer(
        200,
        "success",
        null,
        state.users.map((id, i) => ({
          allow_guest: 0,
          email: `user${i}@example.invalid`,
          filter_all: "",
          is_active: 1,
          is_admin: i === 0 ? 1 : 0,
          is_home_user: 1,
          is_restricted: 0,
          keep_history: 1,
          row_id: i + 1,
          shared_libraries: ["1", "2"],
          thumb: "",
          user_id: id,
          username: `user${id}`,
        })),
      );
    }
    if (cmd === "get_history") {
      const user = q.get("user_id");
      const all = state.history
        .filter((r) => user === null || String(r.user_id) === user)
        .sort((a, b) => Number(b.date) - Number(a.date));
      // A page is never more than two here, whatever was asked: paging has to work.
      const start = Number(q.get("start") ?? 0);
      const length = Math.min(2, Number(q.get("length") ?? 25));
      return answer(200, "success", null, {
        draw: 1,
        recordsTotal: state.history.length,
        recordsFiltered: all.length,
        total_duration: "1 hr",
        filter_duration: "1 hr",
        data: all.slice(start, start + length),
      });
    }
    return answer(400, "error", "Unknown command", {});
  };
}
