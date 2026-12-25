import type { MediaItem, MediaSeries } from "@dimfall/core";
import { z } from "zod";
import type { ListedEntry } from "./media-index.ts";

/**
 * Plex (phase 5, ADR 0008): the server's API and plex.tv's, as far as a tracker needs them. Every
 * request goes through the `request` the adapter passes in, so it stays under the outgoing policy.
 * Plex answers JSON when asked (`Accept: application/json`); the token goes in `X-Plex-Token`.
 */

/** The plex.tv address. */
export const PLEX_TV = "https://plex.tv";
const PAGE = 500;
const MAX_PAGES = 400;
const SERIES_PAGE = 100;
/** Every device and server on an account, each with its connections. */
const RESOURCES_MAX_BYTES = 2 * 1024 * 1024;

/** The adapter's request function, which applies the outgoing policy. */
export type PlexRequest = <T>(
  url: string,
  o: {
    token?: string | undefined;
    clientId: string;
    schema: z.ZodType<T>;
    method?: "GET" | "POST" | "PUT";
    list?: boolean;
    /** A larger cap than the default for an answer that can be long (an account's devices). */
    maxBytes?: number;
  },
) => Promise<T>;

const text = z
  .string()
  .nullish()
  .transform((v) => v ?? "");

const identity = z.object({
  MediaContainer: z.object({
    friendlyName: text,
    version: z.string().nullish(),
    machineIdentifier: z.string(),
  }),
});
const account = z.object({ id: z.number(), username: text, title: text });
const pin = z.object({ id: z.number(), code: z.string(), authToken: z.string().nullish() });
const resources = z.array(
  z.object({
    clientIdentifier: z.string(),
    provides: text,
    accessToken: z.string().nullish(),
  }),
);
const sections = z.object({
  MediaContainer: z.object({
    Directory: z.array(z.object({ key: z.string(), type: text })).default([]),
  }),
});
const metadata = z.object({
  ratingKey: z.string(),
  type: text,
  title: text,
  year: z.number().nullish(),
  viewCount: z.number().nullish(),
  lastViewedAt: z.number().nullish(),
  Guid: z.array(z.object({ id: z.string() })).nullish(),
  grandparentRatingKey: z.string().nullish(),
  grandparentTitle: z.string().nullish(),
  parentRatingKey: z.string().nullish(),
  parentIndex: z.number().nullish(),
  index: z.number().nullish(),
  /** Seconds. */
  addedAt: z.number().nullish(),
  /** Milliseconds: where playback stands, and how long the item is. */
  viewOffset: z.number().nullish(),
  duration: z.number().nullish(),
  /** In `/status/sessions`: who is playing it. */
  User: z.object({ id: z.union([z.string(), z.number()]).nullish() }).nullish(),
});
const metadataPage = z.object({
  MediaContainer: z.object({
    totalSize: z.number().nullish(),
    size: z.number().nullish(),
    Metadata: z.array(metadata).default([]),
  }),
});
type Metadata = z.infer<typeof metadata>;

/** `tmdb://603`, `imdb://tt0133093`, `tvdb://121361` as the provider IDs the matcher reads. */
export function plexIds(guids: Metadata["Guid"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of guids ?? []) {
    const m = /^(tmdb|imdb|tvdb):\/\/(.+)$/.exec(g.id);
    if (m?.[1] && m[2]) out[m[1]] = m[2];
  }
  return out;
}

/** Maps a Plex item to a film or episode; null for anything else. */
export function plexItem(m: Metadata): MediaItem | null {
  if (m.type !== "movie" && m.type !== "episode") return null;
  const count = m.viewCount ?? 0;
  return {
    id: m.ratingKey,
    type: m.type === "movie" ? "Movie" : "Episode",
    name: m.title,
    year: m.year ?? null,
    providerIds: plexIds(m.Guid),
    seriesId: m.grandparentRatingKey ?? null,
    seriesName: m.grandparentTitle ?? null,
    season: m.parentIndex ?? null,
    number: m.index ?? null,
    playCount: count,
    lastPlayedAt: m.lastViewedAt ? m.lastViewedAt * 1000 : null,
    played: count > 0,
  };
}

/**
 * The server's name and identity, and proof that the token opens it: `/identity` answers without
 * a token, so the sections are asked for too.
 */
export async function plexIdentity(
  request: PlexRequest,
  url: string,
  token: string,
  clientId: string,
) {
  const r = await request(`${url}/identity`, { token, clientId, schema: identity });
  await request(`${url}/library/sections`, { token, clientId, schema: sections });
  return {
    name: r.MediaContainer.friendlyName || "Plex",
    version: r.MediaContainer.version ?? null,
    machineId: r.MediaContainer.machineIdentifier,
  };
}

/** The plex.tv account a token belongs to. */
export async function plexAccount(request: PlexRequest, token: string, clientId: string) {
  const r = await request(`${PLEX_TV}/api/v2/user`, { token, clientId, schema: account });
  return { id: String(r.id), name: r.username || r.title };
}

/** Plex's "link a device" sign-in: a PIN the person approves on app.plex.tv. */
export async function plexPinStart(request: PlexRequest, clientId: string, product: string) {
  const r = await request(`${PLEX_TV}/api/v2/pins?strong=true`, {
    clientId,
    schema: pin,
    method: "POST",
  });
  const q = new URLSearchParams({
    clientID: clientId,
    code: r.code,
    "context[device][product]": product,
  });
  return { pinId: r.id, authUrl: `https://app.plex.tv/auth#?${q}` };
}

/** The person's plex.tv token once they approved the PIN; null while they have not. */
export async function plexPinToken(request: PlexRequest, clientId: string, pinId: number) {
  const r = await request(`${PLEX_TV}/api/v2/pins/${pinId}`, { clientId, schema: pin });
  return r.authToken ?? null;
}

/** The token that opens one server for this account (its own server or one shared with it). */
export async function plexServerToken(
  request: PlexRequest,
  token: string,
  clientId: string,
  machineId: string,
) {
  const r = await request(`${PLEX_TV}/api/v2/resources?includeHttps=1`, {
    token,
    clientId,
    schema: resources,
    maxBytes: RESOURCES_MAX_BYTES,
  });
  const hit = r.find((x) => x.clientIdentifier === machineId && x.provides.includes("server"));
  return hit?.accessToken ?? null;
}

/**
 * Played films and episodes in every film and series section, with their series. With `since`
 * (seconds), only what was played after it: the delta poll.
 */
export async function plexPlayed(
  request: PlexRequest,
  url: string,
  token: string,
  clientId: string,
  since: number | null,
) {
  const dirs = await request(`${url}/library/sections`, { token, clientId, schema: sections });
  const raw: Metadata[] = [];
  for (const d of dirs.MediaContainer.Directory) {
    const type = d.type === "movie" ? "1" : d.type === "show" ? "4" : null;
    if (!type) continue;
    for (let start = 0, pages = 0; pages < MAX_PAGES; pages++) {
      const q = new URLSearchParams({
        type,
        includeGuids: "1",
        sort: "lastViewedAt:desc",
        "X-Plex-Container-Start": String(start),
        "X-Plex-Container-Size": String(PAGE),
      });
      // Plex's filter syntax: `field>>=value` is "greater than", so `viewCount>>=0` is "played",
      // and `lastViewedAt>>=` is "after that moment".
      const filter = `&viewCount%3E%3E=0${since ? `&lastViewedAt%3E%3E=${since}` : ""}`;
      const page = await request(
        `${url}/library/sections/${encodeURIComponent(d.key)}/all?${q}${filter}`,
        { token, clientId, schema: metadataPage, list: true },
      );
      const got = page.MediaContainer.Metadata;
      raw.push(...got);
      start += got.length;
      const total = page.MediaContainer.totalSize ?? null;
      if (got.length === 0 || (total !== null ? start >= total : got.length < PAGE)) break;
    }
  }
  const items = raw.flatMap((m) => plexItem(m) ?? []);
  return { items, series: await plexSeries(request, url, token, clientId, items) };
}

/**
 * The films, shows and seasons the token's account can see, newest first, page by page, until
 * `onPage` says stop. With `since` (seconds), only what was added after it. `libraries` is how
 * many film and show sections the account has.
 */
export async function plexLibrary(
  request: PlexRequest,
  o: { url: string; token: string; clientId: string; since: number | null },
  onPage: (entries: ListedEntry[]) => boolean,
): Promise<{ complete: boolean; libraries: number }> {
  const { token, clientId } = o;
  const dirs = await request(`${o.url}/library/sections`, { token, clientId, schema: sections });
  const mine = dirs.MediaContainer.Directory.filter((d) => d.type === "movie" || d.type === "show");
  let complete = true;
  for (const d of mine) {
    // Plex's item types: 1 films, 2 shows, 3 seasons.
    for (const type of d.type === "movie" ? ["1"] : ["2", "3"]) {
      // Fewer different items than the total says is not the whole list.
      const different = new Set<string>();
      for (let start = 0, pages = 0; ; pages++) {
        if (pages >= MAX_PAGES) {
          complete = false;
          break;
        }
        const q = new URLSearchParams({
          type,
          ...(type === "3" ? {} : { includeGuids: "1" }),
          sort: "addedAt:desc",
          "X-Plex-Container-Start": String(start),
          "X-Plex-Container-Size": String(PAGE),
        });
        const filter = o.since === null ? "" : `&addedAt%3E%3E=${o.since}`;
        const page = await request(
          `${o.url}/library/sections/${encodeURIComponent(d.key)}/all?${q}${filter}`,
          { token, clientId, schema: metadataPage, list: true },
        );
        const got = page.MediaContainer.Metadata;
        if (!onPage(got.flatMap(plexEntry))) return { complete: false, libraries: mine.length };
        for (const m of got) different.add(m.ratingKey);
        start += got.length;
        const total = page.MediaContainer.totalSize ?? null;
        if (total !== null ? start >= total : got.length < PAGE) {
          if (o.since === null && total !== null && different.size < total) complete = false;
          break;
        }
        if (got.length === 0) {
          complete = false;
          break;
        }
      }
    }
  }
  return { complete, libraries: mine.length };
}

function plexEntry(m: Metadata): ListedEntry[] {
  const addedAt = m.addedAt ? m.addedAt * 1000 : null;
  if (m.type === "season") {
    return m.parentRatingKey && m.index != null
      ? [{ kind: "season", seriesId: m.parentRatingKey, season: m.index, addedAt }]
      : [];
  }
  if (m.type !== "movie" && m.type !== "show") return [];
  return [
    {
      id: m.ratingKey,
      kind: m.type === "movie" ? "movie" : "tv",
      name: m.title,
      year: m.year ?? null,
      providerIds: plexIds(m.Guid),
      addedAt,
    },
  ];
}

/**
 * Films, shows or episodes by their keys, with their GUIDs (`/library/metadata/{keys}`, a comma
 * list). A key that is gone from the library (deleted media) is simply not in the answer: when
 * Plex refuses a whole batch for it, the keys of that batch are asked for one by one.
 */
async function plexByKeys(
  request: PlexRequest,
  url: string,
  token: string,
  clientId: string,
  keys: string[],
) {
  const out: Metadata[] = [];
  const ask = async (part: string[]) => {
    const page = await request(
      `${url}/library/metadata/${part.map(encodeURIComponent).join(",")}?includeGuids=1`,
      { token, clientId, schema: metadataPage, list: true },
    );
    out.push(...page.MediaContainer.Metadata);
  };
  const gone = (e: unknown) => (e as { status?: number }).status === 404;
  for (let i = 0; i < keys.length; i += SERIES_PAGE) {
    const part = keys.slice(i, i + SERIES_PAGE);
    try {
      await ask(part);
    } catch (e) {
      if (!gone(e)) throw e;
      if (part.length === 1) continue;
      for (const k of part) {
        await ask([k]).catch((e2) => {
          if (!gone(e2)) throw e2;
        });
      }
    }
  }
  return out;
}

/** The series of a set of episodes, with their GUIDs for the matcher. */
async function plexSeries(
  request: PlexRequest,
  url: string,
  token: string,
  clientId: string,
  items: MediaItem[],
) {
  const seriesKeys = [...new Set(items.flatMap((i) => (i.seriesId ? [i.seriesId] : [])))];
  const series = new Map<string, MediaSeries>();
  for (const m of await plexByKeys(request, url, token, clientId, seriesKeys)) {
    series.set(m.ratingKey, {
      id: m.ratingKey,
      name: m.title,
      year: m.year ?? null,
      providerIds: plexIds(m.Guid),
    });
  }
  return series;
}

/** A key as Plex gives it: a string, or now and then a number. */
export const anyKey = z.union([z.string(), z.number()]).transform(String);
/** The last part of `/library/metadata/123`: a rating key, for an entry that gives only its path. */
const keyOfPath = (path: string | null | undefined) =>
  /\/library\/metadata\/(\d+)$/.exec(path ?? "")?.[1] ?? null;

/** The server's accounts (`GET /accounts`, admin only): Home users, managed ones too, and friends. */
const accounts = z.object({
  MediaContainer: z.object({
    Account: z.array(z.object({ id: z.number(), name: text })).default([]),
  }),
});

/**
 * Everyone with an account on the server except its system account (0) and the owner (1 there,
 * or the owner's plex.tv ID), who is linked through the owner's token instead.
 */
export async function plexServerAccounts(
  request: PlexRequest,
  url: string,
  token: string,
  clientId: string,
  ownerId: string,
) {
  const r = await request(`${url}/accounts`, {
    token,
    clientId,
    schema: accounts,
    maxBytes: RESOURCES_MAX_BYTES,
  });
  return r.MediaContainer.Account.filter(
    (a) => a.id > 1 && String(a.id) !== ownerId && a.name.trim() !== "",
  ).map((a) => ({ id: String(a.id), name: a.name }));
}

/** One entry in the server's play history: one viewing of one item by one account. */
const historyEntry = z.object({
  ratingKey: anyKey.nullish(),
  key: z.string().nullish(),
  type: text,
  title: text,
  grandparentRatingKey: anyKey.nullish(),
  grandparentKey: z.string().nullish(),
  grandparentTitle: z.string().nullish(),
  parentIndex: z.number().nullish(),
  index: z.number().nullish(),
  originallyAvailableAt: z.string().nullish(),
  viewedAt: z.number().nullish(),
  accountID: z.number().nullish(),
});
type HistoryEntry = z.infer<typeof historyEntry>;
const historyPage = z.object({
  MediaContainer: z.object({
    totalSize: z.number().nullish(),
    Metadata: z.array(historyEntry).default([]),
  }),
});

/**
 * What one account on the server played, from the server's own history
 * (`/status/sessions/history/all`, read with the owner's token and narrowed by `accountID`): for
 * Home users without a plex.tv sign-in of their own (ADR 0008). Each entry is one dated viewing,
 * so the items come with their viewings (`plays`, newest first) and their play count is how many
 * there are. With `since` (seconds), only what was viewed after it (`viewedAt>`). The entries carry
 * no GUIDs: films get theirs from the library, episodes go through their series; an item that is
 * gone from the library keeps only its name, so it is searched for or waits in the queue.
 */
export async function plexHistory(
  request: PlexRequest,
  o: { url: string; token: string; clientId: string; account: string; since: number | null },
) {
  const raw: HistoryEntry[] = [];
  for (let start = 0, pages = 0; pages < MAX_PAGES; pages++) {
    const q = new URLSearchParams({
      accountID: o.account,
      sort: "viewedAt:desc",
      "X-Plex-Container-Start": String(start),
      "X-Plex-Container-Size": String(PAGE),
    });
    if (o.since !== null) q.set("viewedAt>", String(o.since));
    const page = await request(`${o.url}/status/sessions/history/all?${q}`, {
      token: o.token,
      clientId: o.clientId,
      schema: historyPage,
      list: true,
    });
    const got = page.MediaContainer.Metadata;
    raw.push(...got);
    start += got.length;
    const total = page.MediaContainer.totalSize ?? null;
    if (got.length === 0 || (total !== null ? start >= total : got.length < PAGE)) break;
  }

  // An entry of another account, or from before `since`, is not this one's.
  const plays: PlexPlay[] = [];
  for (const e of raw) {
    if (e.accountID != null && String(e.accountID) !== o.account) continue;
    if (e.type !== "movie" && e.type !== "episode") continue;
    if (!e.viewedAt || (o.since !== null && e.viewedAt <= o.since)) continue;
    const id = e.ratingKey ?? keyOfPath(e.key);
    if (!id) continue;
    const year = Number(e.originallyAvailableAt?.slice(0, 4));
    plays.push({
      ratingKey: id,
      type: e.type,
      title: e.title,
      year: Number.isInteger(year) && year > 0 ? year : null,
      grandparentRatingKey: e.grandparentRatingKey ?? keyOfPath(e.grandparentKey),
      grandparentTitle: e.grandparentTitle ?? null,
      season: e.parentIndex ?? null,
      number: e.index ?? null,
      at: e.viewedAt,
    });
  }
  return plexPlayItems(request, o, plays);
}

/** One dated viewing of a film or episode on a Plex server, from any history of it. */
export interface PlexPlay {
  ratingKey: string;
  type: "movie" | "episode";
  title: string;
  year: number | null;
  /** The show of an episode. */
  grandparentRatingKey: string | null;
  grandparentTitle: string | null;
  season: number | null;
  number: number | null;
  /** Seconds. */
  at: number;
}

/**
 * Dated viewings (the server's own history, or Tautulli's) as items with their viewings (`plays`,
 * newest first), whose play count is how many there are. A history carries no GUIDs: films get
 * theirs from the library, episodes go through their series; an item that is gone from the library
 * keeps only its name, so it is searched for or waits in the queue.
 */
export async function plexPlayItems(
  request: PlexRequest,
  o: { url: string; token: string; clientId: string },
  history: PlexPlay[],
) {
  const byItem = new Map<string, { entry: PlexPlay; plays: number[] }>();
  for (const e of history) {
    const hit = byItem.get(e.ratingKey) ?? { entry: e, plays: [] };
    hit.plays.push(e.at * 1000);
    byItem.set(e.ratingKey, hit);
  }
  const films = [...byItem].filter(([, v]) => v.entry.type === "movie").map(([k]) => k);
  const library = new Map(
    (await plexByKeys(request, o.url, o.token, o.clientId, films)).map((m) => [m.ratingKey, m]),
  );
  const plays = new Map<string, number[]>();
  const items: MediaItem[] = [];
  for (const [id, { entry: e, plays: times }] of byItem) {
    const newest = [...times].sort((a, b) => b - a);
    plays.set(id, newest);
    const there = library.get(id);
    items.push({
      id,
      type: e.type === "movie" ? "Movie" : "Episode",
      name: there?.title || e.title,
      year: there?.year ?? e.year,
      providerIds: plexIds(there?.Guid),
      seriesId: e.grandparentRatingKey,
      seriesName: e.grandparentTitle,
      season: e.season,
      number: e.number,
      playCount: newest.length,
      lastPlayedAt: newest[0] ?? null,
      played: true,
    });
  }
  return {
    items,
    plays,
    series: await plexSeries(request, o.url, o.token, o.clientId, items),
  };
}

/** Where playback stands in an item, 0 to 1; null when the server does not say. */
const share = (offset: number | null | undefined, duration: number | null | undefined) =>
  offset && duration && duration > 0 ? Math.min(1, Math.max(0, offset / duration)) : null;

/** An item that is playing or on deck. */
export interface NowItem {
  item: MediaItem;
  progress: number | null;
}

/**
 * Continue watching: what this person stopped halfway, from On Deck with the person's own
 * token (On Deck also lists next episodes not yet started; those are Up Next's work). Now playing:
 * the server's sessions, which only its owner's token may read, narrowed to this person's account.
 */
export async function plexNow(
  request: PlexRequest,
  o: {
    url: string;
    /** The person's own token; null for an account the admin linked, which has no On Deck here. */
    token: string | null;
    ownerToken: string;
    clientId: string;
    account: string | null;
  },
) {
  const deck = o.token
    ? await request(`${o.url}/library/onDeck?includeGuids=1`, {
        token: o.token,
        clientId: o.clientId,
        schema: metadataPage,
      })
    : { MediaContainer: { Metadata: [] as Metadata[] } };
  const sessions = await request(`${o.url}/status/sessions`, {
    token: o.ownerToken,
    clientId: o.clientId,
    schema: metadataPage,
  }).catch(() => ({ MediaContainer: { Metadata: [] as Metadata[] } }));
  const pick = (list: Metadata[], started: boolean) =>
    list.flatMap((m): NowItem[] => {
      const item = plexItem(m);
      const progress = share(m.viewOffset, m.duration);
      if (!item || (started && !progress)) return [];
      return [{ item, progress }];
    });
  const resume = pick(deck.MediaContainer.Metadata, true);
  const playing = pick(
    sessions.MediaContainer.Metadata.filter(
      (m) => o.account !== null && String(m.User?.id ?? "") === o.account,
    ),
    false,
  );
  const series = await plexSeries(request, o.url, o.token ?? o.ownerToken, o.clientId, [
    ...resume.map((r) => r.item),
    ...playing.map((r) => r.item),
  ]);
  return { resume, playing, series };
}

/** Search results come back as hubs, with films as Metadata and shows as Directory entries. */
const hubs = z.object({
  MediaContainer: z.object({
    Hub: z
      .array(
        z.object({
          type: text,
          Metadata: z.array(z.object({ ratingKey: z.string().nullish(), type: text })).nullish(),
          Directory: z.array(z.object({ ratingKey: z.string().nullish(), type: text })).nullish(),
        }),
      )
      .default([]),
  }),
});

/**
 * A film or show on the server for write back: Plex's search hub by name, each candidate confirmed
 * by its GUIDs (`/library/metadata/{key}?includeGuids=1`), as the token's account sees the library.
 */
export async function plexFind(
  request: PlexRequest,
  o: {
    url: string;
    token: string;
    clientId: string;
    kind: "movie" | "tv";
    terms: string[];
    same: (ids: Record<string, string>) => boolean;
  },
) {
  const want = o.kind === "movie" ? "movie" : "show";
  for (const term of o.terms) {
    const q = new URLSearchParams({ query: term, limit: "10" });
    const found = await request(`${o.url}/hubs/search?${q}`, {
      token: o.token,
      clientId: o.clientId,
      schema: hubs,
    });
    const keys = found.MediaContainer.Hub.flatMap((h) => [
      ...(h.Metadata ?? []),
      ...(h.Directory ?? []),
    ])
      .filter((m) => m.type === want && m.ratingKey)
      .map((m) => m.ratingKey as string);
    for (const key of [...new Set(keys)].slice(0, 10)) {
      const page = await request(
        `${o.url}/library/metadata/${encodeURIComponent(key)}?includeGuids=1`,
        { token: o.token, clientId: o.clientId, schema: metadataPage },
      );
      if (page.MediaContainer.Metadata.some((m) => o.same(plexIds(m.Guid)))) return key;
    }
  }
  return null;
}

/** A film's or episode's place and state on a server, for write back. */
export interface ServerState {
  id: string;
  played: boolean;
  playCount: number;
  lastPlayedAt: number | null;
}

/** An episode in a season or show list, with the IDs the server gives it. */
export interface ServerEpisode {
  id: string;
  season: number | null;
  number: number | null;
  ids: Record<string, string>;
}

/** A show's episodes with their GUIDs (`/library/metadata/{key}/allLeaves`). */
export async function plexEpisodes(
  request: PlexRequest,
  o: { url: string; token: string; clientId: string },
  showKey: string,
): Promise<ServerEpisode[]> {
  const page = await request(
    `${o.url}/library/metadata/${encodeURIComponent(showKey)}/allLeaves?includeGuids=1`,
    { token: o.token, clientId: o.clientId, schema: metadataPage, list: true },
  );
  return page.MediaContainer.Metadata.map((m) => ({
    id: m.ratingKey,
    season: m.parentIndex ?? null,
    number: m.index ?? null,
    ids: plexIds(m.Guid),
  }));
}

/** An item's state for the token's account; a missing item is a 404 from Plex. */
export async function plexState(
  request: PlexRequest,
  o: { url: string; token: string; clientId: string },
  key: string,
): Promise<ServerState> {
  const page = await request(`${o.url}/library/metadata/${encodeURIComponent(key)}`, {
    token: o.token,
    clientId: o.clientId,
    schema: metadataPage,
  });
  const m = page.MediaContainer.Metadata[0];
  const count = m?.viewCount ?? 0;
  return {
    id: key,
    played: count > 0,
    playCount: count,
    lastPlayedAt: m?.lastViewedAt ? m.lastViewedAt * 1000 : null,
  };
}

/**
 * Marks an item played or unplayed for the token's account (`PUT /:/scrobble`, `/:/unscrobble`,
 * from Plex's API document; neither adds to Plex's view history).
 */
export async function plexScrobble(
  request: PlexRequest,
  o: { url: string; token: string; clientId: string },
  key: string,
  played: boolean,
) {
  const q = new URLSearchParams({ identifier: "com.plexapp.plugins.library", key });
  await request(`${o.url}/:/${played ? "scrobble" : "unscrobble"}?${q}`, {
    method: "PUT",
    token: o.token,
    clientId: o.clientId,
    schema: z.unknown(),
  });
}
