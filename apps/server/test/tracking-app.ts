import { uuidv7 } from "@dimfall/core";
import { createApp } from "../src/api/app.ts";
import { loadConfig } from "../src/config.ts";
import type { outgoing } from "../src/http/outgoing.ts";
import { start } from "../src/main.ts";
import { tempDir } from "./helpers.ts";

/** A signed-in instance against the fake TMDB (fixtures/tmdb.ts), with a clock the test moves. */
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl";
let peer = 0;

/** Episode IDs in the fake TMDB: 900000 + season * 100 + number. */
export const E = (season: number, n: number) => 900_000 + season * 100 + n;

export async function boot(
  startAt = Date.UTC(2026, 9, 16, 20),
  opts: {
    pushFetch?: typeof fetch;
    channelSend?: typeof outgoing;
    updates?: { send?: typeof outgoing; version?: string; repository?: string };
    env?: Record<string, string>;
  } = {},
) {
  const lines: string[] = [];
  let clock = startAt;
  const config = loadConfig({
    DATA_DIR: tempDir(),
    WORKER: "off",
    TMDB_API_KEY: TOKEN,
    ...opts.env,
  });
  const core = await start(config, {
    log: (l) => lines.push(l),
    now: () => clock,
    ...(opts.pushFetch ? { pushFetch: opts.pushFetch } : {}),
    ...(opts.channelSend ? { channelSend: opts.channelSend } : {}),
    ...(opts.updates ? { updates: opts.updates } : {}),
    // A media server's webhook polls at once here, instead of after ten seconds.
    mediaHookDelayMs: 0,
  });
  const remote = `192.0.2.${++peer}`;
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    catalog: core.catalog,
    browse: core.browse,
    tracking: core.tracking,
    calendar: core.calendar,
    diary: core.diary,
    stats: core.stats,
    lists: core.lists,
    social: core.social,
    comments: core.comments,
    metadataKey: core.metadataKey,
    links: core.links,
    avatars: core.avatars,
    channels: core.channels,
    arr: core.arr,
    switching: core.switching,
    forYou: core.forYou,
    myServer: core.myServer,
    notifications: core.notifications,
    serverNews: core.serverNews,
    people: core.people,
    follows: core.follows,
    media: core.media,
    jellyfinPlugin: core.jellyfinPlugin,
    updates: core.updates,
    system: core.system,
    backupAdmin: core.backupAdmin,
    remoteAddress: () => remote,
    now: () => clock,
  });
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const r = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
  };
  const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
  await call("POST", "/api/v1/setup", {
    code,
    name: "Rowan",
    username: "rowan",
    password: "correct horse 1",
  });

  async function signIn(username: string, password: string) {
    const r = await call("POST", "/api/auth/sign-in/username", { username, password });
    return { authorization: `Bearer ${r.headers.get("set-auth-token")}` };
  }
  const rowan = await signIn("rowan", "correct horse 1");
  const as = (h: Record<string, string>) => ({
    get: (p: string) => call("GET", `/api/v1${p}`, undefined, h),
    post: (p: string, b: unknown) => call("POST", `/api/v1${p}`, b, h),
    patch: (p: string, b: unknown) => call("PATCH", `/api/v1${p}`, b, h),
    put: (p: string, b: unknown) => call("PUT", `/api/v1${p}`, b, h),
    del: (p: string, b: unknown) => call("DELETE", `/api/v1${p}`, b, h),
  });

  async function addFriend(username: string) {
    const inv = await call("POST", "/api/v1/invites", {}, rowan);
    await call("POST", `/api/v1/invites/by-token/${inv.body.token}/accept`, {
      name: username,
      username,
      password: "another long one",
    });
    return as(await signIn(username, "another long one"));
  }

  return {
    core,
    app,
    me: as(rowan),
    addFriend,
    /** What the server logged, and where its files are. */
    lines,
    dataDir: config.DATA_DIR,
    tick: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}

export type Api = Awaited<ReturnType<typeof boot>>["me"];

export function mark(
  api: Api,
  items: { key?: string; episodeId: number | null; at?: number | null; id?: string }[],
  at: number,
) {
  return api.post("/events", {
    events: items.map((x) => ({
      id: x.id ?? uuidv7(at),
      titleKey: x.key ?? "tv:9001",
      episodeId: x.episodeId,
      watchedAt: x.at === null ? null : new Date(x.at ?? at).toISOString(),
      precision: x.at === null ? "unknown" : "exact",
    })),
  });
}
