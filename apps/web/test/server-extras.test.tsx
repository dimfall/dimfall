// Opening, requesting and hearing about titles on one's own media server.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { MediaAddress } from "../src/features/admin/MediaAddress.tsx";
import { TitleGrid } from "../src/features/browse/TitleGrid.tsx";
import { UpNextPage } from "../src/features/home/UpNextPage.tsx";
import { NotificationSettings } from "../src/features/notifications/NotificationSettings.tsx";
import { NotificationList } from "../src/features/notifications/NotificationsPage.tsx";
import { SeasonRequestProvider } from "../src/features/requests/SeasonRequest.tsx";
import { ServerStatus } from "../src/features/title/ServerStatus.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const place = (over: Record<string, unknown> = {}) => ({
  serverId: "s1",
  name: "Living room",
  kind: "jellyfin",
  url: "https://tv.example.com/web/#/details?id=1",
  hasSeason: true,
  ...over,
});
const season = (number: number, state: string) => ({
  number,
  name: null,
  episodeCount: 8,
  state,
});
const status = (over: Record<string, unknown> = {}) => ({
  canRequest: true,
  seerr: { status: null, requested: false, seasons: null },
  library: null,
  ...over,
});
const upNext = {
  items: [
    {
      key: "tv:1",
      title: "Lantern",
      posterPath: null,
      backdropPath: null,
      state: "returning",
      next: {
        id: 31,
        season: 3,
        number: 1,
        name: "First Light",
        airDate: "2026-01-01",
        runtime: 50,
        stillPath: null,
      },
      progress: 0.5,
      watched: 16,
      aired: 24,
      left: 7,
      seasonLeft: 7,
      lastWatchedAt: "2026-10-01T00:00:00Z",
    },
  ],
  newEpisodes: [],
  startWatching: [],
};

let places: { linked: boolean; places: unknown[] };
let server: ReturnType<typeof status>;
let sent: { path: string; body: unknown }[];
let asked: string[];
let news: { watchlist: boolean; weekly: boolean };
let notices: unknown[];
let linked: string;

const msw = setupServer(
  http.get("*/api/v1/titles/:key/places", ({ request }) => {
    asked.push(new URL(request.url).search);
    return HttpResponse.json(places);
  }),
  http.get("*/api/v1/titles/:key/server", () => HttpResponse.json(server)),
  http.post("*/api/v1/titles/:key/request", async ({ request, params }) => {
    const text = await request.text();
    sent.push({ path: String(params.key), body: text ? JSON.parse(text) : null });
    server = status({
      seerr: { status: "pending", requested: true, seasons: [season(3, "requested")] },
    });
    return HttpResponse.json({ asOwnAccount: true, status: server });
  }),
  http.get("*/api/v1/up-next", () => HttpResponse.json(upNext)),
  http.get("*/api/v1/library/titles", () => HttpResponse.json({ items: [] })),
  http.patch("*/api/v1/library/titles/:key", async ({ request }) => {
    sent.push({ path: "status", body: await request.json() });
    return HttpResponse.json({});
  }),
  http.get("*/api/v1/server/labels", () => HttpResponse.json({ connected: true, labels: {} })),
  http.get("*/api/v1/my-server/state", () => HttpResponse.json({ state: linked })),
  http.get("*/api/v1/notifications/server", () => HttpResponse.json(news)),
  http.put("*/api/v1/notifications/server", async ({ request }) => {
    news = (await request.json()) as typeof news;
    return HttpResponse.json(news);
  }),
  http.get("*/api/v1/notifications", () =>
    HttpResponse.json({ items: notices, unread: 0, nextCursor: null }),
  ),
  http.put("*/api/v1/media-servers/:id/open-url", async ({ request }) => {
    sent.push({ path: "open-url", body: await request.json() });
    return HttpResponse.json({ servers: [] });
  }),
  http.get("*/api/v1/*", () => HttpResponse.json({}, { status: 404 })),
);
beforeAll(() => msw.listen());
beforeEach(() => {
  places = { linked: true, places: [place()] };
  server = status();
  sent = [];
  asked = [];
  news = { watchlist: true, weekly: false };
  notices = [];
  linked = "ready";
});
afterEach(() => msw.resetHandlers());
afterAll(() => msw.close());

function show(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  registerMutationDefaults(client);
  const root = createRootRoute({ component: Outlet });
  const at = (path: string, component?: () => ReactNode) =>
    createRoute({ getParentRoute: () => root, path, ...(component ? { component } : {}) });
  const router = createRouter({
    routeTree: root.addChildren([
      at("/", () => ui),
      at("/discover"),
      at("/title/$key"),
      at("/settings"),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <SeasonRequestProvider>
          <RouterProvider router={router} />
        </SeasonRequestProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe("Up Next's hero", () => {
  const dateButton = () => screen.queryByRole("button", { name: "Pick a date" });

  test("opens the next episode, with the date behind More", async () => {
    const user = show(<UpNextPage />);
    const open = await screen.findByRole("link", { name: /^Open in Jellyfin/ });
    expect(open).toHaveAttribute("href", "https://tv.example.com/web/#/details?id=1");
    expect(asked).toEqual(["?episode=31"]);
    expect(dateButton()).toBeNull();
    await user.click(screen.getByRole("button", { name: "More options for Lantern" }));
    await user.click(await screen.findByRole("menuitem", { name: "Pick a date" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  test("without a server nothing changes", async () => {
    places = { linked: false, places: [] };
    show(<UpNextPage />);
    expect(await screen.findByRole("button", { name: "Pick a date" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /More options/ })).toBeNull();
  });

  test("a missing season can be asked for, and then says so", async () => {
    places = { linked: true, places: [place({ hasSeason: false })] };
    server = status({
      seerr: {
        status: "partial",
        requested: false,
        seasons: [season(2, "available"), season(3, "none")],
      },
    });
    const user = show(<UpNextPage />);
    const ask = await screen.findByRole("button", { name: "Request season 3" });
    expect(screen.getByText("Season 3 is not on your server yet.")).toBeInTheDocument();
    await user.click(ask);
    expect(await screen.findByRole("link", { name: "Requested" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Requested" })).toHaveFocus();
    expect(screen.getByText("Season 3 is requested.")).toBeInTheDocument();
    expect(sent).toEqual([{ path: "tv:1", body: { seasons: [3] } }]);
  });

  test("missing, and no Seerr to ask: the date stays", async () => {
    places = { linked: true, places: [] };
    server = status({ canRequest: false, seerr: null });
    show(<UpNextPage />);
    expect(await screen.findByRole("button", { name: "Pick a date" })).toBeInTheDocument();
  });
});

describe("the title page", () => {
  test("a button to open it stands in for the label", async () => {
    server = status({ seerr: { status: "available", requested: false, seasons: null } });
    show(<ServerStatus titleKey="movie:2" />);
    expect(await screen.findByRole("link", { name: /^Open in Jellyfin/ })).toBeInTheDocument();
    expect(screen.queryByText("On your server")).toBeNull();
  });

  test("the label stays when there is no address to open", async () => {
    places = { linked: true, places: [place({ url: null })] };
    server = status({ canRequest: false, seerr: null });
    show(<ServerStatus titleKey="movie:2" />);
    expect(await screen.findByText("On your server")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  test("with two servers one button asks which", async () => {
    places = {
      linked: true,
      places: [place(), place({ serverId: "s2", name: "Attic", kind: "plex", url: "https://b/" })],
    };
    const user = show(<ServerStatus titleKey="movie:2" />);
    await user.click(await screen.findByRole("button", { name: "Open on your server" }));
    const attic = await screen.findByRole("menuitem", { name: /Attic/ });
    expect(attic).toHaveAttribute("href", "https://b/");
  });

  test("a film on my server is not offered for request, whatever Seerr thinks", async () => {
    show(<ServerStatus titleKey="movie:2" />);
    await screen.findByRole("link", { name: /^Open in Jellyfin/ });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Request" })).toBeNull());
  });
});

describe("requesting from a poster", () => {
  const grid = (key: string) => (
    <TitleGrid
      items={[
        {
          key,
          kind: key.startsWith("tv") ? "tv" : "movie",
          title: "Juno",
          year: 2025,
          posterPath: null,
        },
      ]}
    />
  );
  const add = () => screen.findByRole("button", { name: /Juno/ });
  const toast = () => within(document.querySelector("[data-toast]") as HTMLElement);

  test("a film: Request beside Undo", async () => {
    const user = show(grid("movie:2"));
    await user.click(await add());
    await user.click(await screen.findByRole("button", { name: "Request" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ path: "movie:2", body: null }));
    expect(await screen.findByText("Requested through Seerr")).toBeInTheDocument();
  });

  test("a series asks which seasons", async () => {
    server = status({
      seerr: { status: null, requested: false, seasons: [season(1, "none"), season(2, "none")] },
    });
    const user = show(grid("tv:1"));
    await user.click(await add());
    await user.click(await screen.findByRole("button", { name: "Request" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Juno")).toBeInTheDocument();
    await user.click(await screen.findByRole("checkbox", { name: /Season 2/ }));
    await user.click(screen.getByRole("button", { name: "Request 1 season" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ path: "tv:1", body: { seasons: [2] } }));
  });

  test("a late answer does not bring back a title taken off again", async () => {
    let answer = () => {};
    const wait = new Promise<void>((r) => {
      answer = r;
    });
    msw.use(
      http.get("*/api/v1/titles/:key/server", async () => {
        await wait;
        return HttpResponse.json(server);
      }),
    );
    const user = show(grid("movie:2"));
    await user.click(await add());
    await user.click(await add());
    expect(toast().getByText(/Removed|Took/)).toBeInTheDocument();
    answer();
    await new Promise((r) => setTimeout(r, 80));
    expect(screen.queryByRole("button", { name: "Request" })).toBeNull();
    expect(toast().getByText(/Removed|Took/)).toBeInTheDocument();
  });

  test("not without Seerr, and Undo takes it off again", async () => {
    server = status({ canRequest: false, seerr: null });
    const user = show(grid("movie:2"));
    await user.click(await add());
    await waitFor(() => expect(toast().getByRole("button", { name: "Undo" })).toBeVisible());
    expect(screen.queryByRole("button", { name: "Request" })).toBeNull();
    await user.click(toast().getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent.at(-1)?.body).toMatchObject({ status: null }));
    expect(await screen.findByRole("button", { name: /^Add Juno|Juno.*watch/i })).toBeVisible();
  });
});

describe("notices", () => {
  const notice = (over: Record<string, unknown>) => ({
    id: String(over.kind),
    titleKey: "movie:2",
    title: "Juno",
    posterPath: null,
    createdAt: new Date().toISOString(),
    readAt: null,
    episodeId: null,
    server: null,
    fromWatchlist: false,
    ...over,
  });

  test("say what arrived, and lead to it", async () => {
    notices = [
      notice({ kind: "on_server", fromWatchlist: true }),
      notice({
        kind: "on_server_many",
        server: { films: 3, series: 2, titles: ["Juno", "Moth"] },
      }),
      notice({ kind: "server_week", server: { films: 8, series: 2, titles: ["Juno"] } }),
    ];
    show(<NotificationList />);
    expect(await screen.findByText("From your watchlist, on your server now")).toBeInTheDocument();
    expect(screen.getByText("5 titles from your watchlist")).toBeInTheDocument();
    expect(screen.getByText("Juno, Moth and 3 more are on your server now")).toBeInTheDocument();
    const week = screen.getByText("8 films and 2 series, with Juno").closest("a");
    expect(week).toHaveAttribute("href", "/discover?tab=server");
  });

  test("two switches, only with a linked server", async () => {
    const user = show(<NotificationSettings />);
    const weekly = await screen.findByRole("switch", { name: "New on my server, every Friday" });
    expect(weekly).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "From my watchlist, on my server" })).toBeChecked();
    await user.click(weekly);
    await waitFor(() => expect(news).toEqual({ watchlist: true, weekly: true }));
  });

  test("no switches without one", async () => {
    linked = "none";
    show(<NotificationSettings />);
    await screen.findByText("When");
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("switch", { name: /my server/ })).toBeNull();
  });
});

test("the address for people: checked before it is saved", async () => {
  const saved: unknown[] = [];
  const user = show(
    <MediaAddress
      server={{
        id: "s1",
        kind: "jellyfin",
        url: "http://jellyfin:8096",
        openUrl: null,
        opens: false,
      }}
      name="Jellyfin"
      onSaved={(s) => saved.push(s)}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "Address for people" }));
  const field = screen.getByRole("textbox", { name: "Web address" });
  await user.type(field, "tv.example.com");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/Fill in a full web address/)).toBeInTheDocument();
  await user.clear(field);
  await user.type(field, "https://tv.example.com/web/");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(sent).toEqual([{ path: "open-url", body: { url: "https://tv.example.com" } }]);
});
