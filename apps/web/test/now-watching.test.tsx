import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { NowWatching } from "../src/features/home/NowWatching.tsx";

let items: unknown[] = [];
let asked = 0;
const server = setupServer(
  http.get("*/api/v1/me/now-watching", () => {
    asked++;
    return HttpResponse.json({ items });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  items = [];
  asked = 0;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <NowWatching />
      </QueryClientProvider>
    ),
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

const entry = (o: Record<string, unknown>) => ({
  titleKey: "movie:7001",
  kind: "movie",
  title: "Northbound",
  posterPath: null,
  backdropPath: null,
  episodeId: null,
  season: null,
  number: null,
  progress: 0.25,
  playing: false,
  server: "Home",
  ...o,
});

describe("Now playing and Pick up where you left off", () => {
  test("without a media server there is nothing on Up Next", async () => {
    const { container } = renderIt();
    await waitFor(() => expect(asked).toBe(1));
    expect(container.querySelector("section")).toBeNull();
  });

  test("what plays now and what was stopped halfway, each in its own row, with the episode", async () => {
    items = [
      entry({
        titleKey: "tv:9001",
        kind: "tv",
        title: "The Lantern Keepers",
        episodeId: 900_101,
        season: 1,
        number: 1,
        progress: 0.5,
        playing: true,
      }),
      entry({}),
    ];
    renderIt();
    const playing = await screen.findByRole("region", { name: "Now playing" });
    // The name is the words that are seen (title, episode, server) plus where playback stands, so
    // the visible label is part of it.
    const link = within(playing).getByRole("link", {
      name: "The Lantern Keepers S1E1 · Home 50% watched",
    });
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toBe("/title/tv:9001");
    expect(within(playing).getByText("S1E1 · Home")).toBeInTheDocument();
    const resume = screen.getByRole("region", { name: "Pick up where you left off" });
    expect(
      within(resume).getByRole("link", { name: "Northbound Home 25% watched" }),
    ).toBeInTheDocument();
  });
});
