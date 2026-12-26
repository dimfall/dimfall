/**
 * A Jellyfin, Emby or Plex server with libraries per person, as far as the index of what is on the
 * server asks for them. Invented items; the answers have the shapes of the servers' API documents.
 */

export interface Thing {
  id: string;
  type: "movie" | "show" | "season";
  name: string;
  year?: number;
  tmdb?: number | undefined;
  /** When it was added to the server, milliseconds. */
  added: number;
  showId?: string;
  index?: number;
  played?: boolean;
}

type Person = "rowan" | "sam";
type Init = { method?: string; headers?: Record<string, string> };

const KEY = "good-key-123";
const PLEX_SAM = "sam-account-token";
const PLEX_SAM_SERVER = "sam-server-token";
const PAGE_TYPES = { movie: "Movie", show: "Series", season: "Season" } as const;

export function fakeLibrary(kind: "jellyfin" | "emby" | "plex", lists: Record<Person, Thing[]>) {
  const state = {
    /** The list fails (Plex: only its shows and seasons). */
    broken: false,
    /** The list says it has more than it gives. */
    cut: false,
    down: false,
    noLibraries: false,
    revoked: false,
    /** A person deleted on the server: not in the users list, and their list is a 404. */
    gone: null as string | null,
    /** Every address is a 404, as behind a changed proxy path. */
    wrongPath: false,
    /** A page repeats one item instead of giving another. */
    repeat: false,
    /** The server gives everything at once, whatever page size was asked. */
    ignoreLimit: false,
    /** Jellyfin and Emby: episodes, found when asked for by their series. */
    episodes: [] as { id: string; showId: string; season: number; number: number }[],
    seerr: [] as { tmdbId: number; mediaType: string; status: number }[],
  };
  const calls: string[] = [];
  const ids = kind === "plex" ? { rowan: "1", sam: "2" } : { rowan: "u1", sam: "u2" };
  const ok = (v: unknown) => ({ status: 200, text: JSON.stringify(v) });

  /** One page of a list, newest first when asked for by date added. */
  function paged<T extends Thing>(all: T[], start: number, size: number) {
    const sorted = [...all].sort((a, b) => b.added - a.added || a.id.localeCompare(b.id));
    const items = sorted.slice(start, state.ignoreLimit ? undefined : start + size);
    if (state.repeat && items.length > 1) items[items.length - 1] = items[0] as T;
    return { items, total: sorted.length + (state.cut ? 1 : 0) };
  }

  function jellyfin(u: URL) {
    const embyUser = /^\/Users\/(u\d)\/(Items|Views)$/.exec(u.pathname);
    const userId = embyUser?.[1] ?? u.searchParams.get("userId");
    const who: Person = userId === "u2" ? "sam" : "rowan";
    if (u.pathname === "/System/Info/Public") return ok({ ServerName: "Home", Version: "12.3.0" });
    if (u.pathname === "/Users") {
      return ok(
        [
          { Id: "u1", Name: "rowan" },
          { Id: "u2", Name: "sam" },
        ].filter((x) => x.Id !== state.gone),
      );
    }
    if (u.pathname === "/UserViews" || embyUser?.[2] === "Views") {
      return ok({
        Items: state.noLibraries ? [] : [{ Id: "lib", Name: "Films", CollectionType: "movies" }],
      });
    }
    if (u.pathname !== "/Items" && embyUser?.[2] !== "Items") return { status: 404, text: "" };
    if (userId && userId === state.gone) return { status: 404, text: "" };
    const shape = (x: Thing) => ({
      Id: x.id,
      Name: x.name,
      Type: PAGE_TYPES[x.type],
      ProductionYear: x.year,
      ProviderIds: x.tmdb ? { Tmdb: String(x.tmdb) } : {},
      SeriesId: x.showId,
      IndexNumber: x.index,
      DateCreated: new Date(x.added).toISOString(),
      UserData: x.played
        ? { PlayCount: 1, LastPlayedDate: "2026-09-01T20:00:00Z", Played: true }
        : undefined,
    });
    const episode = (e: (typeof state.episodes)[number]) => ({
      Id: e.id,
      Name: "Episode",
      Type: "Episode",
      SeriesId: e.showId,
      ParentIndexNumber: e.season,
      IndexNumber: e.number,
      ProviderIds: {},
    });
    const wanted = u.searchParams.get("ids");
    if (wanted) {
      const eps = state.episodes.filter((e) => wanted.split(",").includes(e.id));
      if (eps.length) return ok({ Items: eps.map(episode) });
      return ok({ Items: lists[who].filter((x) => wanted.split(",").includes(x.id)).map(shape) });
    }
    if (u.searchParams.get("isPlayed") === "true") {
      const seen = lists[who].filter((x) => x.played).map(shape);
      return ok({ Items: seen, TotalRecordCount: seen.length });
    }
    const types = (u.searchParams.get("includeItemTypes") ?? "").split(",");
    const parent = u.searchParams.get("parentId");
    if (parent && types.includes("Episode")) {
      const eps = state.episodes.filter(
        (e) => e.showId === parent && String(e.season) === u.searchParams.get("parentIndexNumber"),
      );
      return ok({ Items: eps.map(episode), TotalRecordCount: eps.length });
    }
    if (!types.includes("Series")) return ok({ Items: [], TotalRecordCount: 0 });
    const start = Number(u.searchParams.get("startIndex") ?? 0);
    if (state.broken && start === 0) return { status: 503, text: "" };
    const page = paged(lists[who], start, Number(u.searchParams.get("limit") ?? 500));
    return ok({ Items: page.items.map(shape), TotalRecordCount: page.total });
  }

  function plex(u: URL, init: Init) {
    const token = init.headers?.["x-plex-token"];
    if (u.host === "plex.tv") {
      if (u.pathname === "/api/v2/pins" && init.method === "POST") {
        return ok({ id: 77, code: "ABCD" });
      }
      if (u.pathname === "/api/v2/pins/77") {
        return ok({ id: 77, code: "ABCD", authToken: PLEX_SAM });
      }
      if (u.pathname === "/api/v2/user") {
        return ok(
          token === PLEX_SAM
            ? { id: 2, username: "sam", title: "Sam" }
            : { id: 1, username: "rowan", title: "Rowan" },
        );
      }
      if (u.pathname === "/api/v2/resources") {
        return ok([{ clientIdentifier: "m1", provides: "server", accessToken: PLEX_SAM_SERVER }]);
      }
      return { status: 404, text: "" };
    }
    if (u.pathname === "/identity") {
      return ok({ MediaContainer: { friendlyName: "Home", machineIdentifier: "m1" } });
    }
    const who: Person | null =
      token === KEY ? "rowan" : token === PLEX_SAM_SERVER && !state.revoked ? "sam" : null;
    if (!who) return { status: 401, text: "" };
    if (u.pathname === "/accounts") {
      return ok({ MediaContainer: { Account: [{ id: 5001, name: "Kid" }] } });
    }
    if (u.pathname === "/status/sessions/history/all") {
      return ok({ MediaContainer: { totalSize: 0, Metadata: [] } });
    }
    if (u.pathname === "/library/sections") {
      return ok({
        MediaContainer: {
          Directory: state.noLibraries
            ? []
            : [
                { key: "1", type: "movie" },
                { key: "2", type: "show" },
              ],
        },
      });
    }
    const section = /^\/library\/sections\/(\d)\/all$/.exec(u.pathname)?.[1];
    if (!section) return { status: 404, text: "" };
    const type = u.searchParams.get("type");
    if (u.search.includes("viewCount")) return ok({ MediaContainer: { Metadata: [] } });
    if (state.broken && type !== "1") return { status: 503, text: "" };
    const want = type === "1" ? "movie" : type === "2" ? "show" : type === "3" ? "season" : null;
    const since = /addedAt%3E%3E=(\d+)/.exec(u.search)?.[1];
    const page = paged(
      lists[who].filter((x) => x.type === want && (!since || x.added / 1000 > Number(since))),
      Number(u.searchParams.get("X-Plex-Container-Start") ?? 0),
      Number(u.searchParams.get("X-Plex-Container-Size") ?? 500),
    );
    return ok({
      MediaContainer: {
        totalSize: page.total,
        Metadata: page.items.map((x) => ({
          ratingKey: x.id,
          type: x.type,
          title: x.name,
          year: x.year,
          addedAt: Math.floor(x.added / 1000),
          Guid: x.tmdb ? [{ id: `tmdb://${x.tmdb}` }] : [],
          parentRatingKey: x.showId,
          index: x.index,
        })),
      },
    });
  }

  const url = kind === "plex" ? "https://plex.lan:32400" : "https://media.lan";
  async function send(address: string, init: Init) {
    const u = new URL(address);
    if (u.host === "seerr.lan") {
      return u.pathname === "/api/v1/media"
        ? ok({ pageInfo: { pages: 1 }, results: state.seerr })
        : ok({});
    }
    if (state.down && u.host !== "plex.tv") throw new Error("ECONNREFUSED");
    calls.push(u.pathname + u.search);
    if (kind === "plex") return plex(u, init);
    const mine =
      init.headers?.authorization?.includes(`Token="${KEY}"`) ||
      init.headers?.["x-emby-token"] === KEY;
    if (state.wrongPath) return { status: 404, text: "" };
    return mine ? jellyfin(u) : { status: 401, text: "" };
  }

  return { send, state, calls, lists, ids, url, key: KEY };
}
