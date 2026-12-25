import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { DiscoverPage } from "../src/features/browse/DiscoverPage.tsx";
import { discoverSearch } from "../src/features/browse/discoverSearch.ts";
import { keys } from "../src/features/tracking/keys.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";
import { renderSettings } from "./settings-app.tsx";

const item = (o: Record<string, unknown>) => ({
  id: 11,
  titleKey: "movie:7001",
  title: "Northbound",
  year: 2024,
  posterPath: null,
  seasons: null,
  status: "pending",
  requestedAt: "2020-12-19T10:00:00.000Z",
  requestedBy: null,
  ...o,
});

const mineItems = [
  item({ status: "available" }),
  item({ id: 12, titleKey: "tv:9001", title: "Lantern", seasons: [1, 2], status: "approved" }),
  item({ id: 13, titleKey: "movie:7002", title: "Qualm", status: "pending" }),
  item({ id: 14, titleKey: "movie:7003", title: "Ms", status: "declined" }),
];
const waiting = () => [
  item({
    id: 21,
    titleKey: "tv:9002",
    title: "Second Bell",
    seasons: [3],
    requestedBy: "Sam",
    requestedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  }),
];

/** The date as the app writes it for someone on this system. */
const day = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
}).format(new Date("2020-12-19T10:00:00.000Z"));

let asked: string[] = [];
let decided: string[] = [];
let pending = waiting();
let mine: { connected: boolean; source: string | null; seerrDown?: boolean; items: unknown[] };
const connected = (items: unknown[] = mineItems) => ({
  connected: true,
  source: "seerr",
  seerrDown: false,
  items,
});

const server = setupServer(
  http.get("*/api/v1/server/requests", () => {
    asked.push("mine");
    return HttpResponse.json(mine);
  }),
  http.get("*/api/v1/server/requests/pending", () => {
    asked.push("pending");
    return HttpResponse.json({ items: pending });
  }),
  http.post("*/api/v1/server/requests/:id/:action", ({ params }) => {
    decided.push(`${params.id} ${params.action}`);
    pending = pending.filter((p) => String(p.id) !== params.id);
    return HttpResponse.json({ status: "approved" });
  }),
  http.get("*/api/v1/discover", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/genres", () => HttpResponse.json({ genres: [] })),
  http.get("*/api/v1/library/titles", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/recommendations", () => HttpResponse.json({ rails: [] })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  asked = [];
  decided = [];
  pending = waiting();
  onlineManager.setOnline(true);
});
afterAll(() => server.close());

function open({
  at = "/discover",
  role = "user",
  cached,
}: {
  at?: string;
  role?: string;
  cached?: unknown;
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.session, { user: { id: "u1", name: "Robin", role } });
  if (cached) client.setQueryData(["server-requests", "mine"], cached);
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <Outlet />
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  const discover = createRoute({
    getParentRoute: () => root,
    path: "/discover",
    validateSearch: discoverSearch,
    component: DiscoverPage,
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([discover, any]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

const tab = (name: RegExp) => screen.findByRole("radio", { name });
const row = (list: HTMLElement, title: string) =>
  within(list).getByRole("link", { name: title }).closest("li") as HTMLElement;

describe("Discover tabs", () => {
  test("without Seerr the page is as before: no tabs, one request, no queue", async () => {
    mine = { connected: false, source: null, items: [] };
    open({ role: "admin" });
    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
    await waitFor(() => expect(asked).toEqual(["mine"]));
    expect(screen.queryByRole("radiogroup", { name: "Sections of Discover" })).toBeNull();
  });

  test("without Seerr a link to the requests tab shows Discover itself", async () => {
    mine = { connected: false, source: null, items: [] };
    open({ at: "/discover?tab=requests" });
    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Sections of Discover" })).toBeNull();
  });

  test("no tabs while the answer is on its way", async () => {
    server.use(http.get("*/api/v1/server/requests", () => new Promise<never>(() => {})));
    open();
    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Sections of Discover" })).toBeNull();
  });

  test("a tab is in the address, and Back returns", async () => {
    mine = connected();
    const user = userEvent.setup();
    const router = open();
    await user.click(await tab(/^Requests/));
    expect(await screen.findByRole("list", { name: "My requests" })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tab: "requests" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    act(() => router.history.back());
    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
    expect(await tab(/^Everything/)).toBeChecked();
  });

  test("a link opens the tab directly and the grid filters do not matter there", async () => {
    mine = connected();
    open({ at: "/discover?tab=requests&list=popular&year=2020" });
    expect(await screen.findByRole("list", { name: "My requests" })).toBeInTheDocument();
    expect(await tab(/^Requests/)).toBeChecked();
  });

  test("the arrow keys move between the tabs", async () => {
    mine = connected();
    const user = userEvent.setup();
    const router = open();
    (await tab(/^Everything/)).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: "requests" }));
  });
});

describe("the requests tab", () => {
  test("says where each request stands, and never asks for the queue as a normal user", async () => {
    mine = connected();
    open({ at: "/discover?tab=requests" });
    const list = await screen.findByRole("list", { name: "My requests" });
    const ready = row(list, "Northbound");
    expect(within(ready).getByText(`Film · ${day}`)).toBeInTheDocument();
    expect(within(ready).getByText("Ready on your server")).toBeInTheDocument();
    expect(within(ready).getByRole("link", { name: "Open Northbound" })).toHaveAttribute(
      "href",
      "/title/movie%3A7001",
    );
    const series = row(list, "Lantern");
    expect(within(series).getByText(`Seasons 1 and 2 · ${day}`)).toBeInTheDocument();
    expect(within(series).getByText("Approved, being looked for")).toBeInTheDocument();
    expect(within(row(list, "Qualm")).getByText("Waiting for approval")).toBeInTheDocument();
    expect(within(row(list, "Ms")).getByText("Declined")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Waiting for your approval" })).toBeNull();
    expect(asked).toEqual(["mine"]);
  });

  test("an admin sees the number on the tab, and the waiting requests first", async () => {
    mine = connected();
    const user = userEvent.setup();
    open({ at: "/discover?tab=requests", role: "admin" });
    expect(await tab(/1 request waiting for approval/)).toBeInTheDocument();
    const queue = await screen.findByRole("list", { name: "Waiting for your approval" });
    expect(within(queue).getByText("Season 3 · asked by Sam, 2 hours ago")).toBeInTheDocument();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Waiting for your approval", "My requests"]);

    await user.click(within(queue).getByRole("button", { name: "Approve Second Bell" }));
    expect(await screen.findByText("Approved: Second Bell")).toBeInTheDocument();
    expect(decided).toEqual(["21 approve"]);
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Waiting for your approval" })).toBeNull(),
    );
    expect(screen.getByRole("radio", { name: "Requests" })).toBeInTheDocument();
  });

  test("declining asks for a second tap, then takes the row away and keeps the focus going", async () => {
    mine = connected();
    const user = userEvent.setup();
    open({ at: "/discover?tab=requests", role: "admin" });
    await user.click(await screen.findByRole("button", { name: "Decline Second Bell" }));
    expect(decided).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Decline this request?" }));
    expect(await screen.findByText("Declined: Second Bell")).toBeInTheDocument();
    expect(decided).toEqual(["21 decline"]);
    expect(screen.getByRole("heading", { name: "My requests" })).toHaveFocus();
  });

  test("approving by keyboard goes on to the next request", async () => {
    mine = connected();
    pending = [...waiting(), item({ id: 22, titleKey: "movie:7009", title: "Tidewater" })];
    const user = userEvent.setup();
    open({ at: "/discover?tab=requests", role: "admin" });
    (await screen.findByRole("button", { name: "Approve Second Bell" })).focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Approve Tidewater" })).toHaveFocus(),
    );
    expect(decided).toEqual(["21 approve"]);
  });

  test("a member hears that Seerr is down, and an empty list then claims nothing", async () => {
    mine = { ...connected([]), source: "local", seerrDown: true };
    open({ at: "/discover?tab=requests" });
    expect(await screen.findByText("Seerr does not answer")).toBeInTheDocument();
    expect(screen.queryByText("Nothing requested yet")).toBeNull();
    expect(screen.getByRole("radio", { name: "Everything" })).toBeInTheDocument();
  });

  test("nothing requested yet leads back to Discover", async () => {
    mine = connected([]);
    const user = userEvent.setup();
    const router = open({ at: "/discover?tab=requests" });
    expect(
      await screen.findByRole("heading", { name: "Nothing requested yet" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Look around in Discover" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  test("an admin with a queue and nothing of their own sees both", async () => {
    mine = connected([]);
    open({ at: "/discover?tab=requests", role: "admin" });
    expect(await screen.findByRole("list", { name: "Waiting for your approval" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "My requests" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Look around in Discover" })).toBeInTheDocument();
  });

  test("Settings has my own list on a page of its own, without the queue", async () => {
    mine = connected();
    renderSettings("/settings/my-requests", { role: "admin" });
    expect(await screen.findByRole("list", { name: "My requests" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "My requests" })).toHaveLength(1);
    expect(screen.queryByRole("list", { name: "Waiting for your approval" })).toBeNull();
  });

  test("says so when Seerr does not answer, without claiming a time", async () => {
    mine = connected();
    server.use(
      http.get("*/api/v1/server/requests/pending", () =>
        HttpResponse.json({ code: "rejected", title: "Seerr answered 503" }, { status: 502 }),
      ),
    );
    open({ at: "/discover?tab=requests", role: "admin" });
    expect(await screen.findByText("Seerr does not answer")).toBeInTheDocument();
    expect(screen.queryByText(/minutes ago/)).toBeNull();
    expect(await screen.findByRole("list", { name: "My requests" })).toBeInTheDocument();
  });

  test("offline it keeps the last states and holds back the decisions", async () => {
    mine = connected();
    open({ at: "/discover?tab=requests", role: "admin" });
    const approve = await screen.findByRole("button", { name: "Approve Second Bell" });
    act(() => onlineManager.setOnline(false));
    expect(
      await screen.findByText("You are offline. These are the states from before."),
    ).toBeInTheDocument();
    expect(approve).toBeDisabled();
    expect(screen.getByRole("list", { name: "My requests" })).toBeInTheDocument();
  });

  test("offline with nothing kept, it says the list comes back", async () => {
    onlineManager.setOnline(false);
    server.use(http.get("*/api/v1/server/requests", () => HttpResponse.error()));
    open({ at: "/discover?tab=requests" });
    expect(
      await screen.findByText("You are offline. Your requests show again when you are back."),
    ).toBeInTheDocument();
  });

  test("a list that cannot be loaded offers to try again", async () => {
    mine = connected();
    server.use(http.get("*/api/v1/server/requests", () => HttpResponse.json({}, { status: 500 })));
    const user = userEvent.setup();
    open({ at: "/discover?tab=requests" });
    expect(await screen.findByText("Your requests could not be loaded.")).toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "My requests" })).toBeInTheDocument();
  });

  test("loading shows the shape of the list", async () => {
    server.use(http.get("*/api/v1/server/requests", () => new Promise<never>(() => {})));
    open({ at: "/discover?tab=requests" });
    expect(await screen.findByRole("status", { name: "Loading requests" })).toBeInTheDocument();
  });
});
