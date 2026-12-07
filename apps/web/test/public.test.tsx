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
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { PublicLink } from "../src/features/public/PublicLink.tsx";
import { PublicPage } from "../src/features/public/PublicPage.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const LINK = "AbCdEfGhIjKlMnOpQrStUv";
let links: { id: string; kind: string; target: string; createdAt: string }[] = [];

const server = setupServer(
  http.get(`*/api/v1/public/${LINK}`, () =>
    HttpResponse.json({
      kind: "list",
      by: { name: "Robin" },
      list: {
        name: "Movie night",
        description: "For a night in",
        items: [
          { key: "movie:1", kind: "movie", title: "Northbound", year: 2022, posterPath: "/n.jpg" },
        ],
      },
    }),
  ),
  http.get("*/api/v1/public/:id", () =>
    HttpResponse.json({ type: "x", title: "no", status: 404, code: "not_found" }, { status: 404 }),
  ),
  http.get("*/api/v1/links", () => HttpResponse.json({ items: links })),
  http.post("*/api/v1/links", async ({ request }) => {
    const b = (await request.json()) as { kind: string; target: string };
    const l = { id: LINK, kind: b.kind, target: b.target, createdAt: "2026-10-24T10:00:00.000Z" };
    links = [l];
    return HttpResponse.json(l, { status: 201 });
  }),
  http.delete("*/api/v1/links/:id", () => {
    links = [];
    return new HttpResponse(null, { status: 204 });
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  links = [];
});
afterAll(() => server.close());

function renderAt(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>{ui}</ToastProvider>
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

describe("a public page", () => {
  test("a shared list, readable without an account, its posters through the link", async () => {
    renderAt(<PublicPage id={LINK} />);
    expect(await screen.findByRole("heading", { name: "Movie night" })).toBeInTheDocument();
    expect(screen.getByText("A list by Robin")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Northbound" })).toHaveAttribute(
      "src",
      `/api/images/w342/n.jpg?link=${LINK}`,
    );
  });

  test("a year in review: its story cards, artwork through the link, nothing else", async () => {
    const RECAP = "recaplink-recaplink-0001";
    server.use(
      http.get(`*/api/v1/public/${RECAP}`, () =>
        HttpResponse.json({
          kind: "recap",
          by: { name: "Robin" },
          recap: {
            period: "2026",
            totals: {
              minutes: 7_800,
              filmMinutes: 960,
              episodes: 120,
              films: 8,
              titles: 14,
              activeDays: 60,
            },
            topTitles: [
              {
                titleKey: "tv:1",
                title: "The Lantern Keepers",
                posterPath: "/l.jpg",
                kind: "tv",
                minutes: 900,
                count: 20,
              },
            ],
            topGenres: [{ genreId: 18, name: "Drama", minutes: 3_900, share: 0.5 }],
            streaks: { longest: 12, current: 0 },
            busiestDay: null,
            topPeople: [],
            ratings: { count: 0, average: null, distribution: Array(10).fill(0) },
            first: null,
          },
        }),
      ),
    );
    const user = userEvent.setup();
    renderAt(<PublicPage id={RECAP} />);
    expect(await screen.findByRole("heading", { name: "Robin's 2026" })).toBeInTheDocument();
    expect(screen.getByText("130 h")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "The Lantern Keepers" })).toHaveAttribute(
      "src",
      `/api/images/w342/l.jpg?link=${RECAP}`,
    );
    await user.click(screen.getAllByRole("button", { name: "Next card" })[0] as HTMLElement);
    expect(screen.getByText("Your series of the year")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share this card" })).toBeNull();
  });

  test("a link that was taken back says so", async () => {
    renderAt(<PublicPage id="gone-gone-gone-gone-gone" />);
    expect(await screen.findByRole("heading", { name: "This link does not work" })).toBeVisible();
  });
});

describe("making and taking back a public link", () => {
  test("make it, see it, stop sharing", async () => {
    const user = userEvent.setup();
    renderAt(<PublicLink kind="list" target="l1" hint="Anyone can see it" />);
    await user.click(await screen.findByRole("button", { name: "Make a public link" }));
    const field = await screen.findByRole("textbox", { name: "Public link" });
    expect((field as HTMLInputElement).value).toMatch(new RegExp(`/p/${LINK}$`));
    await user.click(screen.getByRole("button", { name: "Stop sharing" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Make a public link" })).toBeInTheDocument(),
    );
  });
});
