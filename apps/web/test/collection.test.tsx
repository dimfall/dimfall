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
import { CollectionPage } from "../src/features/title/CollectionPage.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const part = (key: string, title: string, year: number) => ({
  key,
  kind: "movie",
  title,
  year,
  overview: "",
  posterPath: null,
  voteAverage: 7,
});
const sent: unknown[] = [];

const server = setupServer(
  http.get("*/api/v1/collections/:id", () =>
    HttpResponse.json({
      id: 55,
      name: "The North Trilogy",
      overview: "Three films about one road.",
      posterPath: null,
      parts: [part("movie:1", "Northbound", 2019), part("movie:2", "Further North", 2021)],
    }),
  ),
  http.get("*/api/v1/library/titles", () =>
    HttpResponse.json({
      items: [
        {
          ...part("movie:1", "Northbound", 2019),
          status: "watched",
          watchedCount: 1,
          airedCount: 1,
          totalCount: 1,
          lastViewingAt: null,
          addedAt: "2026-10-01T00:00:00.000Z",
        },
      ],
    }),
  ),
  http.get("*/api/v1/library/titles/:key", () => HttpResponse.json({ items: {}, opinions: {} })),
  http.post("*/api/v1/events", async ({ request }) => {
    sent.push(await request.json());
    return HttpResponse.json({ added: 1, rejected: [] });
  }),
);
beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  registerMutationDefaults(client);
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <CollectionPage id={55} />
        </ToastProvider>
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

describe("a film series", () => {
  test("its films in order with how many I have seen; one tap marks the next", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole("heading", { name: "The North Trilogy" })).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: "1 of 2 seen" })).toBeInTheDocument();
    expect(screen.getByText(/Part 2/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mark Further North as watched" }));
    await waitFor(() =>
      expect(sent[0]).toMatchObject({ events: [{ titleKey: "movie:2", episodeId: null }] }),
    );
    expect(screen.getByRole("img", { name: "2 of 2 seen" })).toBeInTheDocument();
  });
});
