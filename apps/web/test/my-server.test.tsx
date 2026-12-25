import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { DiscoverPage } from "../src/features/browse/DiscoverPage.tsx";
import { discoverSearch } from "../src/features/browse/discoverSearch.ts";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const item = (key: string, title: string, over: Record<string, unknown> = {}) => ({
  key,
  kind: key.startsWith("tv") ? "tv" : "movie",
  title,
  year: 2025,
  posterPath: null,
  score: 8.4,
  minutes: 52,
  addedAt: "2020-12-19T10:00:00.000Z",
  progress: null,
  next: null,
  onWatchlist: false,
  ...over,
});
const lantern = item("tv:1", "Lantern");
const juno = item("movie:2", "Juno", { minutes: 112, onWatchlist: true });
const rails = {
  top: [lantern, juno],
  watchlist: [juno],
  started: [],
  new: [lantern],
  because: [{ because: { key: "movie:9", title: "Moth", stars: 4.5 }, items: [juno] }],
};
const home = (over: Record<string, unknown> = {}) => ({
  state: "ready",
  asOf: "2020-12-19T06:10:00.000Z",
  servers: ["Living room"],
  count: 412,
  suggestions: [
    { item: lantern, reason: { code: "top", because: null, since: null } },
    { item: juno, reason: { code: "watchlist", because: null, since: "2020-06-01T00:00:00Z" } },
  ],
  rails,
  moods: ["funny", "tense"],
  ...over,
});
const nothing = home({
  count: 0,
  suggestions: [],
  rails: { top: [], watchlist: [], started: [], new: [], because: [] },
});

let answer = home();
let state = "ready";
let linkable: unknown[] = [];
let asked: string[] = [];
let statuses: unknown[] = [];

const server = setupServer(
  http.get("*/api/v1/my-server/home", ({ request }) => {
    const q = new URL(request.url).searchParams;
    asked.push(q.toString());
    return HttpResponse.json({ ...answer, count: q.get("mood") ? 3 : answer.count });
  }),
  http.get("*/api/v1/my-server/state", () => HttpResponse.json({ state })),
  http.get("*/api/v1/my-server", ({ request }) => {
    const q = new URL(request.url).searchParams;
    asked.push(`list ${q.toString()}`);
    const more = q.get("cursor");
    return HttpResponse.json({
      ...answer,
      items: more ? [juno] : [lantern],
      nextCursor: more ? null : "1",
    });
  }),
  http.get("*/api/v1/me/media-servers", () => HttpResponse.json({ servers: linkable })),
  http.get("*/api/v1/library/titles", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/server/requests", () =>
    HttpResponse.json({ connected: false, source: null, items: [] }),
  ),
  http.patch("*/api/v1/library/titles/:key", async ({ request }) => {
    statuses.push(await request.json());
    return HttpResponse.json({});
  }),
  http.get("*/api/v1/discover", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/genres", () => HttpResponse.json({ genres: [] })),
  http.get("*/api/v1/recommendations", () => HttpResponse.json({ rails: [] })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  onlineManager.setOnline(true);
  answer = home();
  state = "ready";
  linkable = [];
  asked = [];
  statuses = [];
});
afterAll(() => server.close());

function renderAt(at = "/discover?tab=server") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  registerMutationDefaults(client);
  const root = createRootRoute({ component: Outlet });
  const discover = createRoute({
    getParentRoute: () => root,
    path: "/discover",
    validateSearch: discoverSearch,
    component: DiscoverPage,
  });
  const title = createRoute({ getParentRoute: () => root, path: "/title/$key" });
  const settings = createRoute({ getParentRoute: () => root, path: "/settings" });
  const router = createRouter({
    routeTree: root.addChildren([discover, title, settings]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return router;
}
const pick = () => screen.findByRole("region", { name: "Tonight, maybe" });

describe("the On my server tab", () => {
  test("shows only with a linked server, and keeps itself in the address", async () => {
    const user = userEvent.setup();
    const router = renderAt("/discover");
    await user.click(await screen.findByRole("radio", { name: "On my server" }));
    expect(router.state.location.search).toEqual({ tab: "server" });
    expect(await pick()).toBeInTheDocument();
  });

  test("there is no tab without one", async () => {
    state = "none";
    renderAt("/discover");
    await screen.findByRole("heading", { name: "Discover" });
    await waitFor(() => expect(screen.queryByRole("radio", { name: "On my server" })).toBeNull());
  });

  test("a suggestion with its reason, the rails and the way to everything", async () => {
    renderAt();
    const card = await pick();
    expect(within(card).getByRole("heading", { name: "Lantern" })).toBeInTheDocument();
    expect(card).toHaveTextContent("One of the best rated here that you have not seen.");
    expect(card).toHaveTextContent("52 min an episode, 8.4 on TMDB.");
    for (const name of [
      "Top rated on your server",
      "On your watchlist, and here",
      "New on your server",
      "Because you gave Moth 4.5 stars",
    ]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
    }
    // Nothing started: no empty rail.
    expect(screen.queryByRole("region", { name: "Started, not finished" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Everything on your server (412)" }),
    ).toBeInTheDocument();
    // One server is not named.
    expect(screen.queryByText(/Living room/)).toBeNull();
  });

  test("Another one walks the suggestions without asking again, and says which", async () => {
    const user = userEvent.setup();
    renderAt();
    const card = await pick();
    const before = asked.length;
    await user.click(within(card).getByRole("button", { name: "Another one" }));
    expect(within(card).getByRole("heading", { name: "Juno" })).toBeInTheDocument();
    expect(within(card).getByRole("status")).toHaveTextContent("Juno. On your watchlist for");
    await user.click(within(card).getByRole("button", { name: "Another one" }));
    expect(within(card).getByRole("heading", { name: "Lantern" })).toBeInTheDocument();
    expect(asked).toHaveLength(before);
  });

  test("adding the suggestion to the watchlist shows at once, with Undo", async () => {
    const user = userEvent.setup();
    renderAt();
    const card = await pick();
    await user.click(await within(card).findByRole("button", { name: "Want to watch" }));
    expect(within(card).queryByRole("button", { name: "Want to watch" })).toBeNull();
    // View takes its place, and the focus.
    expect(within(card).getByRole("link", { name: "View" })).toHaveFocus();
    await waitFor(() => expect(statuses).toEqual([{ status: "want" }]));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(statuses).toEqual([{ status: "want" }, { status: null }]));
  });

  test("where it can be opened, that is the main button, and the watchlist is on the poster", async () => {
    server.use(
      http.get("*/api/v1/titles/:key/places", () =>
        HttpResponse.json({
          linked: true,
          places: [
            {
              serverId: "s1",
              name: "Living room",
              kind: "jellyfin",
              url: "https://tv.example.com/web/#/details?id=1",
              hasSeason: true,
            },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderAt();
    const card = await pick();
    const open = await within(card).findByRole("link", { name: /^Open in Jellyfin/ });
    expect(open).toHaveAttribute("href", "https://tv.example.com/web/#/details?id=1");
    expect(within(card).queryByRole("button", { name: "Want to watch" })).toBeNull();
    await user.click(within(card).getByRole("button", { name: /Lantern/ }));
    await waitFor(() => expect(statuses).toEqual([{ status: "want" }]));
    expect(open).toBeInTheDocument();
  });

  test("filters: a live count, the address, what is on, and clearing", async () => {
    const user = userEvent.setup();
    const router = renderAt();
    await pick();
    await user.click(screen.getByRole("radio", { name: "Films" }));
    await user.click(screen.getByRole("button", { name: "Filters" }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    expect(within(sheet).getByRole("button", { name: "Show 412 titles" })).toBeInTheDocument();
    await user.selectOptions(within(sheet).getByLabelText("In the mood for"), "tense");
    await user.selectOptions(within(sheet).getByLabelText("Length"), "95");
    await user.click(await within(sheet).findByRole("button", { name: "Show 3 titles" }));
    expect(router.state.location.search).toEqual({
      tab: "server",
      kind: "movie",
      mood: "tense",
      max: 95,
    });
    expect(asked.at(-1)).toContain("mood=tense");
    expect(screen.getByRole("button", { name: "Filters, 2 on" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove filter: Tense" }));
    expect(router.state.location.search).not.toHaveProperty("mood");
    expect(screen.getByRole("button", { name: "Filters, 1 on" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  test("the whole list keeps the choice, sorts, and loads the next page", async () => {
    const user = userEvent.setup();
    const router = renderAt("/discover?tab=server&kind=tv");
    await user.click(await screen.findByRole("button", { name: /^Everything on your server/ }));
    expect(
      await screen.findByRole("heading", { name: "Everything on your server" }),
    ).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tab: "server", kind: "tv", all: 1 });
    await user.click(screen.getByRole("button", { name: "Filters" }));
    await user.selectOptions(await screen.findByLabelText("Sort by"), "name");
    await waitFor(() => expect(asked.at(-1)).toContain("sort=name"));
    await user.click(screen.getByRole("button", { name: /^Show \d+ titles$/ }));
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("link", { name: /Juno/ })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "On my server" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ tab: "server", kind: "tv" }),
    );
  });

  test("loading keeps the shape", async () => {
    server.use(http.get("*/api/v1/my-server/home", () => new Promise(() => {})));
    renderAt();
    expect(
      await screen.findByRole("status", { name: "Loading what is on your server" }),
    ).toBeInTheDocument();
  });

  test("the first look, and a server that does not answer", async () => {
    answer = home({ state: "building", count: 0, suggestions: [] });
    renderAt();
    expect(await screen.findByText(/first look at your server/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing left to watch here")).toBeNull();
  });

  test("a server that does not answer keeps the last list, with its time", async () => {
    answer = home({ state: "down" });
    renderAt();
    expect(await screen.findByText("Your server does not answer")).toBeInTheDocument();
    expect(screen.getByText(/This is what it had 19 Dec 2020/)).toBeInTheDocument();
    expect(await pick()).toBeInTheDocument();
  });

  test("two servers are named", async () => {
    answer = home({ servers: ["Living room", "Attic"] });
    renderAt();
    expect(await screen.findByText(/From Living room and Attic/)).toBeInTheDocument();
  });

  test("nothing fits the filters", async () => {
    answer = nothing;
    const user = userEvent.setup();
    const router = renderAt("/discover?tab=server&kind=tv");
    await user.click(await screen.findByRole("button", { name: "Clear the filter" }));
    expect(router.state.location.search).toEqual({ tab: "server" });
    expect(screen.getByRole("button", { name: "Filters" })).toHaveFocus();
    expect(await screen.findByText("Nothing left to watch here")).toBeInTheDocument();
  });

  test("a link without a linked account offers linking only where there is a server", async () => {
    state = "none";
    answer = home({ state: "none" });
    linkable = [{ id: "s", name: "Living room", link: null }];
    renderAt();
    expect(await screen.findByRole("link", { name: "Link my account" })).toBeInTheDocument();
  });

  test("and says so where there is none", async () => {
    state = "none";
    answer = home({ state: "none" });
    renderAt();
    expect(await screen.findByText("There is no media server to choose from.")).toBeInTheDocument();
  });

  test("an error offers to try again, and offline says why", async () => {
    server.use(http.get("*/api/v1/my-server/home", () => new HttpResponse(null, { status: 500 })));
    const user = userEvent.setup();
    renderAt();
    const again = await screen.findByRole("button", { name: "Try again" });
    server.resetHandlers();
    await user.click(again);
    expect(await pick()).toBeInTheDocument();
  });

  test("offline with nothing kept", async () => {
    onlineManager.setOnline(false);
    server.use(http.get("*/api/v1/my-server/home", () => HttpResponse.error()));
    renderAt();
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
  });
});

describe("the On my server tab, what stays put", () => {
  test("the controls stay while loading and on an error, so a choice can be undone", async () => {
    server.use(http.get("*/api/v1/my-server/home", () => HttpResponse.json({}, { status: 500 })));
    renderAt("/discover?tab=server&mood=tense");
    expect(await screen.findByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove filter: Tense" })).toBeInTheDocument();
  });

  test("offline, a choice that was never loaded says so instead of showing other titles", async () => {
    const user = userEvent.setup();
    renderAt();
    await pick();
    onlineManager.setOnline(false);
    await user.click(screen.getByRole("radio", { name: "Films" }));
    expect(await screen.findByText(/this choice has not been loaded yet/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Tonight, maybe" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Films" })).toBeChecked();
  });

  test("while the count for a new choice is unknown, the button gives no number", async () => {
    const user = userEvent.setup();
    renderAt();
    await pick();
    await user.click(screen.getByRole("button", { name: "Filters" }));
    server.use(http.get("*/api/v1/my-server/home", () => new Promise(() => {})));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await user.selectOptions(within(sheet).getByLabelText("Length"), "95");
    expect(await within(sheet).findByRole("button", { name: "Show titles" })).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: /Show \d/ })).toBeNull();
  });

  test("the title is the link, and the suggestion looked at is still there on the way back", async () => {
    const user = userEvent.setup();
    const router = renderAt();
    const card = await pick();
    await user.click(within(card).getByRole("button", { name: "Another one" }));
    await user.click(within(card).getByRole("link", { name: "Juno" }));
    expect(decodeURIComponent(router.state.location.pathname)).toBe("/title/movie:2");
    router.history.back();
    await waitFor(async () =>
      expect(within(await pick()).getByRole("heading", { name: "Juno" })).toBeInTheDocument(),
    );
  });

  test("Everything and back keeps the choice", async () => {
    const user = userEvent.setup();
    const router = renderAt("/discover?tab=server&kind=movie&max=95");
    await pick();
    await user.click(screen.getByRole("radio", { name: "Everything" }));
    expect(router.state.location.search).toEqual({});
    await user.click(await screen.findByRole("radio", { name: "On my server" }));
    expect(router.state.location.search).toEqual({ tab: "server", kind: "movie", max: 95 });
  });
});
