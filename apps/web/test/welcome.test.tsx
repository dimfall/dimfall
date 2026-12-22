import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { nextPick, WelcomePage } from "../src/features/welcome/WelcomePage.tsx";

const popular = {
  tv: [
    { key: "tv:1", kind: "tv", title: "The Lantern Keepers", year: 2024, posterPath: null },
    { key: "tv:2", kind: "tv", title: "Harbour Lights", year: 2023, posterPath: null },
  ],
  movie: [{ key: "movie:7", kind: "movie", title: "Northbound", year: 2022, posterPath: null }],
};

const statuses: unknown[] = [];
const events: { titleKey: string; episodeId: number | null; precision: string }[] = [];
const prefs: unknown[] = [];

const server = setupServer(
  http.get("*/api/v1/discover", ({ request }) => {
    const kind = new URL(request.url).searchParams.get("kind") as "tv" | "movie";
    return HttpResponse.json({ items: popular[kind] ?? [], nextCursor: null });
  }),
  http.get("*/api/v1/titles/:key", () =>
    HttpResponse.json({
      key: "tv:2",
      seasons: [
        { number: 0, episodes: [{ id: 99, airDate: "2020-01-01" }] },
        {
          number: 1,
          episodes: [
            { id: 21, number: 1, airDate: "2023-01-01" },
            { id: 22, number: 2, airDate: "2023-01-08" },
            { id: 23, number: 3, airDate: "2999-01-01" },
          ],
        },
      ],
    }),
  ),
  http.patch("*/api/v1/library/titles/:key", async ({ request, params }) => {
    statuses.push({ key: params.key, ...((await request.json()) as object) });
    return HttpResponse.json({});
  }),
  http.post("*/api/v1/events", async ({ request }) => {
    events.push(...((await request.json()) as { events: typeof events }).events);
    return HttpResponse.json({ added: 1 });
  }),
  // A Jellyfin server the admin connected: signing in to it belongs to where I watch.
  http.get("*/api/v1/me/media-servers", () =>
    HttpResponse.json({
      servers: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          kind: "jellyfin",
          name: "Home Jellyfin",
          link: null,
        },
      ],
    }),
  ),
  http.patch("*/api/v1/me/preferences", async ({ request }) => {
    prefs.push(await request.json());
    return HttpResponse.json({
      spoilerShield: true,
      country: null,
      timezone: null,
      stoppedAfterMonths: 6,
      services: [],
      onboarded: true,
    });
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  statuses.length = 0;
  events.length = 0;
  prefs.length = 0;
});
afterAll(() => server.close());

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  registerMutationDefaults(client);
  const root = createRootRoute({
    component: () => (
      // No ToastProvider: the welcome route is outside the app frame, as in the app.
      <QueryClientProvider client={client}>
        <WelcomePage />
      </QueryClientProvider>
    ),
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/welcome"] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe("picking what you watch", () => {
  test("a tap cycles a series through watching, seen and want, a film through seen and want", () => {
    expect(nextPick("tv", undefined)).toBe("watching");
    expect(nextPick("tv", "watching")).toBe("seen");
    expect(nextPick("tv", "seen")).toBe("want");
    expect(nextPick("tv", "want")).toBeUndefined();
    expect(nextPick("movie", undefined)).toBe("seen");
    expect(nextPick("movie", "seen")).toBe("want");
    expect(nextPick("movie", "want")).toBeUndefined();
  });

  test("picks are saved as follows, viewings and a watchlist, then Up Next opens", async () => {
    const user = userEvent.setup();
    const router = renderPage();
    const lantern = await screen.findByRole("button", { name: "The Lantern Keepers: tap to pick" });
    await user.click(lantern);
    expect(
      screen.getByRole("button", { name: "The Lantern Keepers: Watching" }),
    ).toBeInTheDocument();
    // Harbour Lights: watching, then seen.
    await user.click(screen.getByRole("button", { name: "Harbour Lights: tap to pick" }));
    await user.click(screen.getByRole("button", { name: "Harbour Lights: Watching" }));
    expect(screen.getByRole("status")).toHaveTextContent("2 picked");

    await user.click(screen.getByRole("radio", { name: "Films" }));
    await user.click(await screen.findByRole("button", { name: "Northbound: tap to pick" }));
    await user.click(screen.getByRole("button", { name: "Northbound: Seen" }));
    expect(screen.getByRole("button", { name: "Northbound: Want to watch" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    // How far along the series I am watching is: up to its first episode.
    expect(await screen.findByRole("heading", { name: "Where are you?" })).toBeInTheDocument();
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Last episode seen of The Lantern Keepers" }),
      "Seen up to S1E1",
    );
    await user.click(screen.getByRole("button", { name: "Next" }));
    // Then where I watch and notifications, each one skippable.
    expect(await screen.findByRole("heading", { name: "Where do you watch?" })).toBeInTheDocument();
    expect(await screen.findByText(/Home Jellyfin/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Hear when it airs" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    await waitFor(() =>
      expect(statuses).toEqual(
        expect.arrayContaining([
          { key: "tv:1", status: "watching" },
          { key: "movie:7", status: "want" },
        ]),
      ),
    );
    // Seen a whole series: the aired episodes, no specials, no date. Watching one, up to S1E1.
    await waitFor(() => expect(events.map((e) => e.episodeId).sort()).toEqual([21, 21, 22]));
    expect(events.filter((e) => e.titleKey === "tv:1").map((e) => e.episodeId)).toEqual([21]);
    expect(events.every((e) => e.precision === "unknown")).toBe(true);
    expect(prefs[0]).toEqual({ onboarded: true });
  });

  test("coming from another tracker goes straight to the import", async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await user.click(await screen.findByRole("button", { name: "Bring your history" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/import"));
    expect(prefs[0]).toEqual({ onboarded: true });
  });

  test("watching on a connected media server leads straight to linking it", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(
      await screen.findByText("Watch on Home Jellyfin? Link your account", { exact: false }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Link your account" }));
    expect(await screen.findByRole("heading", { name: "Where do you watch?" })).toBeInTheDocument();
    expect(statuses).toEqual([]);
    expect(prefs[0]).toEqual({ onboarded: true });
  });

  test("already linked to a media server, nothing is picked by hand", async () => {
    server.use(
      http.get("*/api/v1/me/media-servers", () =>
        HttpResponse.json({
          servers: [
            {
              id: "22222222-2222-4222-8222-222222222222",
              kind: "jellyfin",
              name: "Home Jellyfin",
              link: {
                remoteName: "robin",
                importedAt: null,
                error: null,
                writeBack: false,
                canWriteBack: true,
              },
            },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Your history is on its way" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/What you watched on Home Jellyfin comes in/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /tap to pick/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Where do you watch?" })).toBeInTheDocument();
    expect(statuses).toEqual([]);
    expect(prefs).toContainEqual({ onboarded: true });
  });

  test("skipping saves nothing but is remembered", async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await user.click(
      await screen.findByRole("button", { name: "The Lantern Keepers: tap to pick" }),
    );
    await user.click(screen.getAllByRole("button", { name: "Skip for now" })[0] as HTMLElement);
    await screen.findByRole("heading", { name: "Where do you watch?" });
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
    await screen.findByRole("heading", { name: "Hear when it airs" });
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(statuses).toEqual([]);
    expect(prefs[0]).toEqual({ onboarded: true });
  });

  test("after skipping, Back returns to the picks, and picking then still saves", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("button", { name: "The Lantern Keepers: tap to pick" });
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Skip for now" })[0] as HTMLElement);
    await screen.findByRole("heading", { name: "Where do you watch?" });
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
    await screen.findByRole("heading", { name: "Hear when it airs" });
    await user.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "Where do you watch?" });
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(
      await screen.findByRole("button", { name: "The Lantern Keepers: tap to pick" }),
    );
    expect(statuses).toEqual([]);
  });
});
