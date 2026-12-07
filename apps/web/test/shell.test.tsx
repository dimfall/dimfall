import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { ProfilePage } from "../src/features/profile/ProfilePage.tsx";
import { AppShell } from "../src/features/shell/AppShell.tsx";
import { keys } from "../src/features/tracking/keys.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const stats = {
  years: [2026],
  totals: { minutes: 600, filmMinutes: 200, episodes: 12, films: 2, titles: 3, activeDays: 5 },
  perMonth: [],
  perDay: { "2026-01-02": 3 },
  byWeekday: [0, 0, 0, 0, 0, 0, 0],
  byHour: Array.from({ length: 24 }, () => 0),
  busiestDay: null,
  streaks: { longest: 3, current: 1 },
  topTitles: [
    {
      titleKey: "tv:1",
      title: "The Lantern Keepers",
      posterPath: null,
      kind: "tv",
      minutes: 500,
      count: 10,
    },
  ],
  topGenres: [{ genreId: 18, minutes: 300, share: 0.5 }],
  undated: 0,
};

const diaryRow = (id: string, titleKey: string, title: string) => ({
  id,
  eventIds: [id],
  titleKey,
  kind: "tv",
  title,
  posterPath: null,
  episodeId: 1,
  season: 1,
  number: 1,
  episodeName: "x",
  watchedAt: "2026-10-20T20:00:00.000Z",
  precision: "exact",
  source: "manual",
  rewatchNo: 0,
  rating: null,
  reaction: null,
});

const server = setupServer(
  http.get("*/api/v1/stats", () => HttpResponse.json(stats)),
  http.get("*/api/v1/genres", () => HttpResponse.json({ items: [{ id: 18, name: "Drama" }] })),
  http.get("*/api/v1/diary", () =>
    HttpResponse.json({
      items: [
        diaryRow("a", "tv:1", "The Lantern Keepers"),
        diaryRow("b", "tv:1", "The Lantern Keepers"),
        diaryRow("c", "tv:2", "Harbour Lights"),
      ],
      months: [],
      sources: [],
      nextCursor: null,
    }),
  ),
  http.get("*/api/v1/lists", () =>
    HttpResponse.json({
      items: [{ id: "l1", name: "Movie night", count: 4, posters: [], updatedAt: "x" }],
    }),
  ),
  http.get("*/api/v1/library", () => HttpResponse.json({ items: [], nextCursor: null })),
  http.get("*/api/v1/search", () =>
    HttpResponse.json({
      items: [
        { key: "tv:1", kind: "tv", title: "The Lantern Keepers", year: 2024, posterPath: null },
      ],
      people: [],
      nextCursor: null,
    }),
  ),
  http.get("*/api/v1/notifications", () =>
    HttpResponse.json({ items: [], unread: 0, nextCursor: null }),
  ),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

function renderAt(node: ReactNode, role = "user") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.session, {
    user: { id: "u1", name: "Robin", username: "robin", role },
    session: {},
  });
  const root = createRootRoute({
    component: () => <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return Object.assign(render(<RouterProvider router={router} />), { router });
}

describe("the app frame", () => {
  test("the sidebar has the sections and the account, with settings as its own icon", async () => {
    renderAt(<AppShell>page</AppShell>);
    const side = await screen.findByRole("complementary", { name: "Main" });
    expect(within(side).getByRole("link", { name: /Robin/ })).toHaveAttribute("href", "/profile");
    expect(within(side).getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/settings",
    );
    // Search and the bell live in the top bar, not in the sidebar.
    expect(within(side).queryByRole("link", { name: /Search/ })).toBeNull();
    expect(within(side).queryByRole("button", { name: /Notifications/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  test("the operator sees how many reported comments wait; nobody else asks", async () => {
    let asked = 0;
    server.use(
      http.get("*/api/v1/instance", () =>
        HttpResponse.json({
          name: "Dimfall",
          version: "1",
          mode: "public",
          supportUrl: null,
          publicComments: true,
        }),
      ),
      http.get("*/api/v1/comments/reports", () => {
        asked += 1;
        return HttpResponse.json({ open: 2, items: [] });
      }),
    );
    const { unmount } = renderAt(<AppShell>page</AppShell>);
    await screen.findByRole("complementary", { name: "Main" });
    await new Promise((r) => setTimeout(r, 50));
    expect(asked).toBe(0);
    unmount();

    renderAt(<AppShell>page</AppShell>, "admin");
    const side = await screen.findByRole("complementary", { name: "Main" });
    expect(
      await within(side).findByRole("link", { name: "Settings, 2 reported comments wait" }),
    ).toHaveAttribute("href", "/settings");
  });

  test("the sidebar folds to icons and stays folded", async () => {
    const user = userEvent.setup();
    const view = renderAt(<AppShell>page</AppShell>);
    const fold = await screen.findByRole("button", { name: "Collapse the sidebar" });
    expect(fold).toHaveAttribute("aria-expanded", "true");
    await user.click(fold);
    const unfold = screen.getByRole("button", { name: "Expand the sidebar" });
    expect(unfold).toHaveAttribute("aria-expanded", "false");
    // The labels stay for screen readers.
    expect(screen.getAllByRole("link", { name: "Up Next" }).length).toBeGreaterThan(0);

    view.unmount();
    renderAt(<AppShell>page</AppShell>);
    expect(await screen.findByRole("button", { name: "Expand the sidebar" })).toBeInTheDocument();
  });

  test("the top bar search shows results under the field and stays on the page; Enter opens Search", async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<AppShell>page</AppShell>);
    const field = await screen.findByRole("searchbox", { name: "Search films and series" });
    await user.type(field, "lantern");
    const panel = await screen.findByRole("region", { name: "Search results" });
    expect(
      await within(panel).findByRole("link", { name: /The Lantern Keepers/ }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");

    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/search"));
    expect(router.state.location.search).toEqual({ q: "lantern" });
  });

  test("Ctrl+K opens search", async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<AppShell>page</AppShell>);
    await screen.findByRole("complementary", { name: "Main" });
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/search"));
  });
});

describe("the profile", () => {
  test("who you are, this year in numbers, what you watch most and lately, and your lists", async () => {
    renderAt(
      <ToastProvider>
        <ProfilePage />
      </ToastProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Robin" })).toBeInTheDocument();
    expect(screen.getByText("@robin")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");

    // The numbers count up on the first view.
    expect(await screen.findByText("10 h", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText("12", {}, { timeout: 3000 })).toBeInTheDocument();
    // All time, under my name.
    expect(screen.getByText("2 films · 12 episodes · 10 h")).toBeInTheDocument();
    expect(await screen.findByText("Drama")).toBeInTheDocument();

    const top = await screen.findByRole("region", { name: "Most watched" });
    expect(within(top).getByText("The Lantern Keepers")).toBeInTheDocument();
    const recent = await screen.findByRole("region", { name: "Recently watched" });
    // A series shows once, however many episodes were watched.
    expect(within(recent).getAllByText("The Lantern Keepers")).toHaveLength(1);
    expect(within(recent).getByText("Harbour Lights")).toBeInTheDocument();

    const lists = screen.getByRole("region", { name: "Lists" });
    expect(await within(lists).findByText("Movie night")).toBeInTheDocument();
  });
});
