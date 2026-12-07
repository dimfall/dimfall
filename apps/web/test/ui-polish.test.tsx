import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { delay, HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { Manage } from "../src/features/admin/Manage.tsx";
import { friendKeys } from "../src/features/friends/queries.ts";
import { AppShell } from "../src/features/shell/AppShell.tsx";
import { SettingsPage } from "../src/features/shell/SettingsPage.tsx";
import { keys } from "../src/features/tracking/keys.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

let mode = "selfhosted";
let upNextDelay = false;

const next = (season: number, number: number) => ({
  id: season * 100 + number,
  season,
  number,
  name: "x",
  overview: "",
  airDate: "2026-01-01",
  runtime: 40,
  stillPath: null,
});
const series = (n: number, watched: number) => ({
  key: `tv:${n}`,
  title: `Series number ${n} with a very long name that has to be cut off`,
  posterPath: null,
  backdropPath: null,
  state: "watching",
  next: next(2, n),
  watchedCount: watched,
  airedCount: 10,
});

const server = setupServer(
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ name: "Dimfall", version: "1", mode, supportUrl: null }),
  ),
  http.get("*/api/v1/up-next", async () => {
    if (upNextDelay) await delay("infinite");
    return HttpResponse.json({
      items: [1, 2, 3, 4, 5].map((n) => series(n, n)),
      startWatching: [],
      newEpisodes: [],
    });
  }),
  http.get("*/api/v1/notifications", () =>
    HttpResponse.json({ items: [], unread: 0, nextCursor: null }),
  ),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
  upNextDelay = false;
  mode = "selfhosted";
});
afterAll(() => server.close());

function renderAt(node: ReactNode, opts: { role?: string; incoming?: number } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.session, {
    user: { id: "u1", name: "Robin", username: "robin", role: opts.role ?? "user" },
    session: {},
  });
  client.setQueryData(friendKeys.all, {
    friends: [],
    incoming: Array.from({ length: opts.incoming ?? 0 }, (_, i) => ({
      id: `p${i}`,
      name: "P",
      username: "p",
    })),
    outgoing: [],
    everyoneConnected: false,
    canAddByEmail: false,
    canInvite: false,
    canSearch: false,
    findableByEmail: false,
    shareActivity: false,
  });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>{node}</ToastProvider>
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

describe("the sidebar's second group and Watching", () => {
  test("Statistics, Lists and Friends sit under a You label, with a count of waiting requests", async () => {
    renderAt(<AppShell>page</AppShell>, { incoming: 2 });
    const side = await screen.findByRole("complementary", { name: "Main" });
    const group = within(side).getByRole("navigation", { name: "You" });
    expect(within(group).getByRole("link", { name: "Statistics" })).toHaveAttribute(
      "href",
      "/stats",
    );
    expect(within(group).getByRole("link", { name: "Lists" })).toHaveAttribute("href", "/lists");
    expect(
      within(group).getByRole("link", { name: /Friends.*2 friend requests waiting/ }),
    ).toHaveAttribute("href", "/friends");
  });

  test("no badge without waiting requests", async () => {
    renderAt(<AppShell>page</AppShell>);
    const side = await screen.findByRole("complementary", { name: "Main" });
    expect(within(side).getByRole("link", { name: "Friends" })).toBeInTheDocument();
  });

  test("Watching lists four series with the next episode, each opening the title page", async () => {
    renderAt(<AppShell>page</AppShell>);
    const watching = await screen.findByRole("region", { name: "Watching" });
    const links = await within(watching).findAllByRole("link");
    expect(links).toHaveLength(4);
    expect(links[0]?.getAttribute("href")).toMatch(/^\/title\/tv(:|%3A)1$/);
    // A long name is cut to one line, with the full name in the title.
    expect(links[0]?.getAttribute("title")).toMatch(/Series number 1 with a very long name/);
    expect(within(links[0] as HTMLElement).getByText("S2E1")).toBeInTheDocument();
  });

  test("while Up Next loads, three skeleton rows; nothing is hidden or broken", async () => {
    upNextDelay = true;
    renderAt(<AppShell>page</AppShell>);
    await screen.findByRole("complementary", { name: "Main" });
    const loading = document.querySelector('[aria-busy="true"]');
    expect(loading?.children).toHaveLength(3);
    expect(screen.queryByRole("region", { name: "Watching" })).toBeNull();
  });

  test("with nothing to continue there is no Watching block", async () => {
    server.use(
      http.get("*/api/v1/up-next", () =>
        HttpResponse.json({ items: [], startWatching: [], newEpisodes: [] }),
      ),
    );
    renderAt(<AppShell>page</AppShell>);
    await screen.findByRole("complementary", { name: "Main" });
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole("region", { name: "Watching" })).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  test("folded, the second group stays as icons with labels and Watching goes", async () => {
    const user = userEvent.setup();
    renderAt(<AppShell>page</AppShell>);
    await screen.findByRole("region", { name: "Watching" });
    await user.click(screen.getByRole("button", { name: "Collapse the sidebar" }));
    expect(screen.queryByRole("region", { name: "Watching" })).toBeNull();
    const side = screen.getByRole("complementary", { name: "Main" });
    expect(within(side).getByRole("link", { name: "Statistics" })).toHaveAttribute(
      "title",
      "Statistics",
    );
  });
});

describe("Manage has its own menu", () => {
  test("self-hosted: the title is Server and the menu follows the planned order", async () => {
    renderAt(<Manage myId="u1" />, { role: "admin" });
    expect(await screen.findByRole("heading", { level: 1, name: "Server" })).toBeInTheDocument();
    const menu = await screen.findByRole("navigation", { name: "Server sections" });
    expect(
      within(menu)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([
      "Accounts",
      "Invitations",
      "Sign-in",
      "Friends",
      "Media servers",
      "Seerr, Sonarr and Radarr",
      "Address and proxies",
      "Titles (TMDB)",
      "Updates",
      "System",
      "Backups",
    ]);
    for (const id of ["tmdb", "system", "backups", "updates", "accounts"]) {
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  test("a public instance keeps the operator title and its own sections in the same menu", async () => {
    mode = "public";
    renderAt(<Manage myId="u1" />, { role: "admin" });
    expect(await screen.findByRole("heading", { level: 1, name: "Operator" })).toBeInTheDocument();
    const menu = await screen.findByRole("navigation", { name: "Server sections" });
    const names = within(menu)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toContain("Service health");
    expect(names).not.toContain("Backups");
  });

  test("the Radarr example address uses Radarr's port", async () => {
    const off = { connected: false, url: null, shared: false };
    server.use(
      http.get("*/api/v1/integrations", () =>
        HttpResponse.json({ seerr: off, sonarr: off, radarr: off }),
      ),
    );
    renderAt(<Manage myId="u1" />, { role: "admin" });
    expect((await screen.findAllByText("http://192.168.1.10:7878")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("http://192.168.1.10:8989").length).toBeGreaterThan(0);
  });
});

describe("Settings leads to Manage", () => {
  test("the button says Manage this server, with a line saying what is there", async () => {
    renderAt(<SettingsPage />, { role: "admin" });
    expect(await screen.findByRole("link", { name: "Manage this server" })).toHaveAttribute(
      "href",
      "/manage",
    );
    expect(screen.getByText(/Accounts, invitations, media servers/)).toBeInTheDocument();
  });
});
