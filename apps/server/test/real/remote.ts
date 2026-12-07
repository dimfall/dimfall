// A small client for a real Jellyfin or Emby, for setting one up and for acting as a person
// watching on it in the real-server test. Only what the test needs; the paths are the ones each
// server documents (Jellyfin 10.9+ without the user in the path, Emby with it).

export type Kind = "jellyfin" | "emby";

/** The device the test acts as on the server; Dimfall itself signs in as another. */
const DEVICE =
  'Client="Dimfall real-server test", Device="CI", DeviceId="dimfall-real-ci", Version="1.0.0"';

export type Remote = ReturnType<typeof remote>;

export function remote(kind: Kind, base: string, token = "") {
  const headers = (body: boolean): Record<string, string> => ({
    ...(kind === "jellyfin"
      ? { authorization: `MediaBrowser ${DEVICE}${token ? `, Token="${token}"` : ""}` }
      : {
          // Emby ties playback reports to a device: in its header, and in the separate headers
          // its own clients send (a report without one fails with "Value cannot be null (key)").
          "x-emby-authorization": `Emby ${DEVICE}${token ? `, Token="${token}"` : ""}`,
          "x-emby-client": "Dimfall real-server test",
          "x-emby-device-name": "CI",
          "x-emby-device-id": "dimfall-real-ci",
          "x-emby-client-version": "1.0.0",
          ...(token ? { "x-emby-token": token } : {}),
        }),
    ...(body ? { "content-type": "application/json" } : {}),
  });

  async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: headers(body !== undefined),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Signs in as a person there; the client then acts as them. */
  async function signIn(name: string, password: string) {
    const s = await api<{ AccessToken: string; User: { Id: string } }>(
      "POST",
      "/Users/AuthenticateByName",
      { Username: name, Pw: password },
    );
    return { client: remote(kind, base, s.AccessToken), userId: s.User.Id };
  }

  /** What the server says about an item for a person: played, its date, the resume point. */
  const userData = async (userId: string, item: string) => {
    const path =
      kind === "jellyfin" ? `/Items/${item}?userId=${userId}` : `/Users/${userId}/Items/${item}`;
    const i = await api<{ UserData?: Record<string, unknown> }>("GET", path);
    return (i.UserData ?? {}) as {
      Played?: boolean;
      PlayCount?: number;
      LastPlayedDate?: string;
      PlaybackPositionTicks?: number;
    };
  };

  const playedPath = (userId: string, item: string) =>
    kind === "jellyfin"
      ? `/UserPlayedItems/${item}?userId=${userId}`
      : `/Users/${userId}/PlayedItems/${item}`;

  /** Every film, series and episode in the libraries, as a person sees them. */
  const items = async (userId: string) => {
    const q = "Recursive=true&IncludeItemTypes=Movie,Series,Episode&Fields=ProviderIds,ParentId";
    const path =
      kind === "jellyfin" ? `/Items?userId=${userId}&${q}` : `/Users/${userId}/Items?${q}`;
    return (
      await api<{
        Items: {
          Id: string;
          Name: string;
          Type: string;
          SeriesId?: string;
          ParentIndexNumber?: number;
          IndexNumber?: number;
          ProviderIds?: Record<string, string>;
        }[];
      }>("GET", path)
    ).Items;
  };

  /** One playback report: the item, where it is, and the play session it belongs to. */
  const report = (item: string, seconds: number) => ({
    ItemId: item,
    MediaSourceId: item,
    PlaySessionId: `dimfall-real-${item}`,
    PositionTicks: seconds * 1e7,
    CanSeek: true,
    PlayMethod: "DirectPlay",
  });

  return {
    kind,
    base,
    api,
    signIn,
    userData,
    items,
    played: (userId: string, item: string) => api("POST", playedPath(userId, item)),
    unplayed: (userId: string, item: string) => api("DELETE", playedPath(userId, item)),
    /** Playback as a client reports it, on the signed-in person's own session. */
    // Emby keys a playback by its play session and media source: without them it answers 400.
    playing: {
      start: (item: string, seconds: number) =>
        api("POST", "/Sessions/Playing", report(item, seconds)),
      progress: (item: string, seconds: number) =>
        api("POST", "/Sessions/Playing/Progress", {
          ...report(item, seconds),
          EventName: "timeupdate",
        }),
      stop: (item: string, seconds: number) =>
        api("POST", "/Sessions/Playing/Stopped", report(item, seconds)),
    },
  };
}
