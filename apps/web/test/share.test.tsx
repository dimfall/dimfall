import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { SharePage, type ShareParams } from "../src/features/share/SharePage.tsx";

const server = setupServer(
  http.get("*/api/v1/lookup/imdb/:id", ({ params }) =>
    params.id === "tt0133093"
      ? HttpResponse.json({ key: "movie:603" })
      : HttpResponse.json(
          { type: "x", title: "No", status: 404, code: "title_not_found" },
          { status: 404 },
        ),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function Title() {
  const { key } = useParams({ strict: false }) as { key: string };
  return <p>{`Opened title ${key}`}</p>;
}
function Search() {
  const { q } = useSearch({ strict: false }) as { q?: string };
  return <p>{`Searching for ${q}`}</p>;
}

function renderShare(params: ShareParams) {
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={new QueryClient()}>
        <Outlet />
      </QueryClientProvider>
    ),
  });
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <SharePage params={params} />,
  });
  const title = createRoute({ getParentRoute: () => root, path: "/title/$key", component: Title });
  const search = createRoute({
    getParentRoute: () => root,
    path: "/search",
    validateSearch: (s: Record<string, unknown>): { q?: string } =>
      typeof s.q === "string" ? { q: s.q } : {},
    component: Search,
  });
  const router = createRouter({
    routeTree: root.addChildren([index, title, search]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

// The share route renders its own page at "/", and the routes it navigates to replace it.
test("a TMDB link opens the title", async () => {
  renderShare({ url: "https://www.themoviedb.org/tv/1399-game-of-thrones" });
  expect(await screen.findByText("Opened title tv:1399")).toBeInTheDocument();
});

test("an IMDb link is looked up and opens the title", async () => {
  renderShare({ url: "https://www.imdb.com/title/tt0133093/" });
  expect(await screen.findByText("Opened title movie:603")).toBeInTheDocument();
});

test("an IMDb link nobody knows says so and offers search", async () => {
  renderShare({ url: "https://www.imdb.com/title/tt7654321/" });
  expect(await screen.findByRole("heading", { name: "Title not found" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Search" })).toBeInTheDocument();
});

test("a shared title becomes a search", async () => {
  renderShare({
    title: "Stranger Things | Netflix Official Site",
    url: "https://www.netflix.com/title/1",
  });
  expect(await screen.findByText("Searching for Stranger Things")).toBeInTheDocument();
});

test("a Letterboxd link searches by the film's name", async () => {
  renderShare({ url: "https://letterboxd.com/film/the-matrix/" });
  await waitFor(() => expect(screen.getByText("Searching for the matrix")).toBeInTheDocument());
});

test("nothing usable says so", async () => {
  renderShare({});
  expect(await screen.findByRole("heading", { name: "Nothing to add" })).toBeInTheDocument();
});
