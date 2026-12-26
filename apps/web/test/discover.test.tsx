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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { DiscoverPage } from "../src/features/browse/DiscoverPage.tsx";
import { QuickSearch } from "../src/features/browse/QuickSearch.tsx";
import { Bell } from "../src/features/notifications/Bell.tsx";
import { MyServices } from "../src/features/shell/MyServices.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const item = (key: string, title: string) => ({
  key,
  kind: key.startsWith("tv") ? "tv" : "movie",
  title,
  year: 2024,
  overview: "",
  posterPath: null,
  voteAverage: 7,
});

let searched: string[] = [];

const server = setupServer(
  http.get("*/api/v1/discover", () =>
    HttpResponse.json({ items: [item("movie:1", "Trending Film")] }),
  ),
  http.get("*/api/v1/genres", () => HttpResponse.json({ genres: [{ id: 18, name: "Drama" }] })),
  http.get("*/api/v1/search", ({ request }) => {
    const q = new URL(request.url).searchParams.get("q") ?? "";
    searched.push(q);
    return HttpResponse.json({ items: [item("tv:2", `Found ${q}`)] });
  }),
  http.get("*/api/v1/library/titles", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/recommendations", () => HttpResponse.json({ rails: [] })),
  http.get("*/api/v1/notifications", () =>
    HttpResponse.json({ items: [], unread: 3, nextCursor: null }),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  searched = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPage(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  registerMutationDefaults(client);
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

const openFilters = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: /^Filters/ }));
/** The grid's heading names the list shown; it stays readable behind an open sheet. */
const shownList = () => screen.getByRole("heading", { level: 2, hidden: true, name: /^[^F]/ });

describe("Discover with search", () => {
  test("shows the lists first, with a search field above them", async () => {
    renderPage(<DiscoverPage />);
    expect(
      await screen.findByRole("searchbox", { name: "Search films and series" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Trending" })).toBeInTheDocument();
    expect(searched).toEqual([]);
  });

  test("typing replaces the lists with results; clearing brings the lists back", async () => {
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    await screen.findByRole("region", { name: "Trending" });
    const field = screen.getByRole("searchbox", { name: "Search films and series" });
    await user.type(field, "lantern");
    expect(await screen.findByText("Found lantern")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Trending" })).toBeNull();

    await user.clear(field);
    expect(await screen.findByRole("region", { name: "Trending" })).toBeInTheDocument();
  });
});

describe("the bell", () => {
  test("an icon with the unread count that opens the notifications as a panel", async () => {
    const user = userEvent.setup();
    renderPage(<Bell />);
    const bell = await screen.findByRole("button", { name: "Notifications, 3 unread" });
    expect(bell).toHaveTextContent("3");
    await user.click(bell);
    expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
  });
});

/** Opens a rail's "See all": the filterable grid. */
async function seeAll(user: ReturnType<typeof userEvent.setup>, rail: string) {
  const region = await screen.findByRole("region", { name: rail });
  await user.click(within(region).getByRole("button", { name: "See all" }));
}

describe("where to watch", () => {
  const providers = [
    { id: 8, name: "Netflix", logoPath: "/netflix.jpg" },
    { id: 337, name: "Disney Plus", logoPath: null },
  ];
  let prefs = {
    spoilerShield: true,
    country: "BE",
    timezone: null,
    stoppedAfterMonths: 6,
    services: [8] as number[],
  };
  let discoverQueries: Record<string, string>[] = [];
  const patches: unknown[] = [];

  beforeEach(() => {
    prefs = {
      spoilerShield: true,
      country: "BE",
      timezone: null,
      stoppedAfterMonths: 6,
      services: [8],
    };
    discoverQueries = [];
    patches.length = 0;
    server.use(
      http.get("*/api/v1/me/preferences", () => HttpResponse.json(prefs)),
      http.patch("*/api/v1/me/preferences", async ({ request }) => {
        const body = (await request.json()) as Partial<typeof prefs>;
        patches.push(body);
        prefs = { ...prefs, ...body };
        return HttpResponse.json(prefs);
      }),
      http.get("*/api/v1/providers", () => HttpResponse.json({ items: providers })),
      http.get("*/api/v1/discover", ({ request }) => {
        discoverQueries.push(Object.fromEntries(new URL(request.url).searchParams));
        return HttpResponse.json({ items: [item("movie:1", "Trending Film")] });
      }),
    );
  });

  test("choosing my services filters the list and leaves trending for popular", async () => {
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    await seeAll(user, "Trending");
    await openFilters(user);
    const where = await screen.findByRole("combobox", { name: "Where to watch" });
    expect(shownList()).toHaveTextContent("Trending");
    await user.selectOptions(where, "On my services");
    // Trending cannot be filtered, so the grid moves to Popular.
    await waitFor(() => expect(shownList()).toHaveTextContent("Popular"));
  });

  test("a single service can be picked from the ones I have", async () => {
    prefs.services = [8, 337];
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    await seeAll(user, "Trending");
    await openFilters(user);
    const where = await screen.findByRole("combobox", { name: "Where to watch" });
    await screen.findByRole("option", { name: "Disney Plus" });
    discoverQueries.length = 0;
    await user.selectOptions(where, "Disney Plus");
    await waitFor(() =>
      expect(discoverQueries).toContainEqual(expect.objectContaining({ provider: "337" })),
    );
  });

  test("without services there is a way to choose them", async () => {
    prefs.services = [];
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    await seeAll(user, "Trending");
    await openFilters(user);
    expect(await screen.findByRole("link", { name: "Choose your services" })).toHaveAttribute(
      "href",
      "/profile",
    );
    expect(screen.queryByRole("combobox", { name: "Where to watch" })).toBeNull();
  });

  test("the profile lists the services of my country and saves the ones I pick", async () => {
    const user = userEvent.setup();
    renderPage(<MyServices />);
    const disney = await screen.findByRole("button", { name: "Disney Plus" });
    expect(screen.getByRole("button", { name: "Netflix" })).toHaveAttribute("aria-pressed", "true");
    await user.click(disney);
    await waitFor(() => expect(patches).toContainEqual({ services: [8, 337] }));
    await user.click(screen.getByRole("button", { name: "Netflix" }));
    await waitFor(() => expect(patches).toContainEqual({ services: [337] }));
  });

  test("without a country it says to choose one first", async () => {
    prefs.country = null as unknown as string;
    renderPage(<MyServices />);
    expect(await screen.findByText(/Choose your country above first/)).toBeInTheDocument();
  });
});

describe("the rails", () => {
  const prefsBase = { spoilerShield: true, country: "BE", timezone: null, stoppedAfterMonths: 6 };
  let queries: Record<string, string>[] = [];

  function answer(services: number[]) {
    server.use(
      http.get("*/api/v1/me/preferences", () => HttpResponse.json({ ...prefsBase, services })),
      http.get("*/api/v1/providers", () => HttpResponse.json({ items: [] })),
      http.get("*/api/v1/discover", ({ request }) => {
        const q = Object.fromEntries(new URL(request.url).searchParams);
        queries.push(q);
        return HttpResponse.json({ items: [item("movie:1", `${q.list} ${q.kind}`)] });
      }),
    );
  }
  beforeEach(() => {
    queries = [];
  });

  test("shows trending, popular series and films, upcoming and top rated", async () => {
    answer([]);
    renderPage(<DiscoverPage />);
    for (const name of ["Trending", "Popular series", "Popular films", "Upcoming", "Top rated"]) {
      expect(await screen.findByRole("region", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("region", { name: "On my services" })).toBeNull();
    expect(queries).toContainEqual(expect.objectContaining({ list: "top_rated", kind: "all" }));
    expect(queries).toContainEqual(expect.objectContaining({ list: "popular", kind: "tv" }));
  });

  test("with my services chosen, a rail of what I can watch comes first", async () => {
    answer([8, 337]);
    renderPage(<DiscoverPage />);
    const mine = await screen.findByRole("region", { name: "On my services" });
    expect(mine).toBeInTheDocument();
    await waitFor(() =>
      expect(queries).toContainEqual(
        expect.objectContaining({ list: "popular", provider: "8|337", country: "BE" }),
      ),
    );
    const regions = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(regions[0]).toBe("On my services");
  });

  test("See all opens the grid with that rail's settings, and Back returns", async () => {
    answer([]);
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    await seeAll(user, "Popular series");
    expect(await screen.findByRole("radio", { name: "Series" })).toBeChecked();
    expect(shownList()).toHaveTextContent("Popular");
    await user.click(screen.getByRole("link", { name: "Back to Discover" }));
    expect(await screen.findByRole("region", { name: "Popular films" })).toBeInTheDocument();
  });

  test("the top ten series of the week, each with its rank", async () => {
    answer([]);
    renderPage(<DiscoverPage />);
    const top = await screen.findByRole("region", { name: "Top 10 series this week" });
    expect(
      await within(top).findByRole("link", { name: "Number 1: trending tv" }),
    ).toBeInTheDocument();
    expect(queries).toContainEqual(expect.objectContaining({ list: "trending", kind: "tv" }));
  });

  test("a genre tile opens the grid on that genre", async () => {
    answer([]);
    server.use(
      http.get("*/api/v1/genres", () => HttpResponse.json({ items: [{ id: 18, name: "Drama" }] })),
    );
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    const genres = await screen.findByRole("region", { name: "Browse by genre" });
    await user.click(await within(genres).findByRole("button", { name: "Drama" }));
    await waitFor(() =>
      expect(queries).toContainEqual(
        expect.objectContaining({ list: "popular", kind: "tv", genre: "18" }),
      ),
    );
    expect(await screen.findByRole("radio", { name: "Series" })).toBeChecked();
  });

  test("a network tile shows only its titles, until it is cleared", async () => {
    answer([]);
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    const networks = await screen.findByRole("region", { name: "Networks and studios" });
    await user.click(within(networks).getByRole("button", { name: /Netflix/ }));
    await waitFor(() =>
      expect(queries).toContainEqual(
        expect.objectContaining({ list: "popular", kind: "tv", network: "213" }),
      ),
    );
    await user.click(await screen.findByRole("button", { name: "Remove filter: Netflix" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Remove filter: Netflix/ })).toBeNull(),
    );
    // Popular series without a network is the grid again (it may come from the cache).
    expect(screen.getByRole("radio", { name: "Series" })).toBeChecked();
  });

  test("a rail that fails to load stays out of the way", async () => {
    answer([]);
    server.use(
      http.get("*/api/v1/discover", ({ request }) => {
        const q = Object.fromEntries(new URL(request.url).searchParams);
        return q.list === "top_rated"
          ? new HttpResponse(null, { status: 502 })
          : HttpResponse.json({ items: [item("movie:1", "A film")] });
      }),
    );
    renderPage(<DiscoverPage />);
    await screen.findByRole("region", { name: "Trending" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Top rated" })).toBeNull());
  });
});

describe("year and rating filters", () => {
  test("they are sent to the server, and a filter on trending moves to popular", async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get("*/api/v1/me/preferences", () =>
        HttpResponse.json({
          spoilerShield: true,
          country: null,
          timezone: null,
          stoppedAfterMonths: 6,
          services: [],
        }),
      ),
      http.get("*/api/v1/discover", ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return HttpResponse.json({ items: [item("movie:1", "A film")] });
      }),
    );
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    await seeAll(user, "Trending");
    await openFilters(user);
    await user.selectOptions(await screen.findByRole("combobox", { name: "Year" }), "2019");
    await user.selectOptions(screen.getByRole("combobox", { name: "Rating" }), "7+ rating");
    await waitFor(() =>
      expect(queries).toContainEqual(
        expect.objectContaining({ list: "popular", year: "2019", minRating: "7" }),
      ),
    );
    expect(shownList()).toHaveTextContent("Popular");
  });
});

describe("language and seen filters", () => {
  test("the original language goes to the server; what I have seen can be left out", async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get("*/api/v1/library/titles", () =>
        HttpResponse.json({ items: [{ key: "movie:1", status: "watched" }] }),
      ),
      http.get("*/api/v1/discover", ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return HttpResponse.json({
          items: [item("movie:1", "Seen film"), item("movie:2", "New film")],
        });
      }),
    );
    const user = userEvent.setup();
    renderPage(<DiscoverPage />);
    await seeAll(user, "Trending");
    await openFilters(user);
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Original language" }),
      "ko",
    );
    await waitFor(() =>
      expect(queries).toContainEqual(expect.objectContaining({ list: "popular", language: "ko" })),
    );
    expect(await screen.findByText("Seen film")).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Hide what I've seen" }));
    await waitFor(() => expect(screen.queryByText("Seen film")).toBeNull());
    expect(screen.getByText("New film")).toBeInTheDocument();
  });
});

describe("the quick-add", () => {
  test("says what it does when you hover it", async () => {
    server.use(
      http.get("*/api/v1/me/preferences", () =>
        HttpResponse.json({
          spoilerShield: true,
          country: null,
          timezone: null,
          stoppedAfterMonths: 6,
          services: [],
        }),
      ),
    );
    renderPage(<DiscoverPage />);
    const buttons = await screen.findAllByRole("button", { name: /Trending Film/ });
    expect(buttons[0]?.parentElement).toHaveAttribute("title", "Add to my watchlist");
  });
});

describe("because you watched, and anticipated", () => {
  test("a rail for each title the recommendations are based on, and an Anticipated rail", async () => {
    server.use(
      http.get("*/api/v1/me/preferences", () =>
        HttpResponse.json({
          spoilerShield: true,
          country: null,
          timezone: null,
          stoppedAfterMonths: 6,
          services: [],
        }),
      ),
      http.get("*/api/v1/recommendations", () =>
        HttpResponse.json({
          rails: [
            {
              because: { key: "movie:1", title: "Northbound" },
              items: [item("movie:7101", "Southbound"), item("movie:7102", "Eastbound")],
            },
          ],
        }),
      ),
    );
    renderPage(<DiscoverPage />);
    const because = await screen.findByRole("region", { name: "Because you watched Northbound" });
    expect(within(because).getByRole("link", { name: /Southbound/ })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Anticipated" })).toBeInTheDocument();
  });
});

describe("the banner", () => {
  test("trending titles over their wide image, one at a time, with arrows", async () => {
    const user = userEvent.setup();
    const slide = (n: number) => ({
      key: `tv:${n}`,
      kind: "tv",
      title: `Show ${n}`,
      year: 2026,
      overview: "",
      posterPath: null,
      backdropPath: `/b${n}.jpg`,
      voteAverage: 8,
    });
    server.use(
      http.get("*/api/v1/discover", () =>
        HttpResponse.json({ items: [slide(1), slide(2), slide(3)], nextCursor: null }),
      ),
    );
    renderPage(<DiscoverPage />);
    const banner = await screen.findByRole("region", { name: "Trending now" });
    expect(within(banner).getByRole("link", { name: "Show 1" })).toBeInTheDocument();
    await user.click(within(banner).getByRole("button", { name: "Next" }));
    expect(within(banner).getByRole("link", { name: "Show 2" })).toBeInTheDocument();
    await user.click(within(banner).getByRole("button", { name: "Show 3: Show 3" }));
    expect(within(banner).getByRole("link", { name: "Show 3" })).toBeInTheDocument();
  });
});

describe("labels from the media server", () => {
  test("posters show what is on the server, with one request for the whole screen", async () => {
    const asked: string[] = [];
    server.use(
      http.get("*/api/v1/server/labels", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("keys") ?? "");
        return HttpResponse.json({ connected: true, labels: { "movie:1": "available" } });
      }),
    );
    renderPage(<DiscoverPage />);
    const rail = await screen.findByRole("region", { name: "Trending" });
    expect(await within(rail).findByText("On server")).toBeInTheDocument();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.split(",")).toContain("movie:1");
  });
});

describe("quick search", () => {
  test("a title opened from the results comes back in the empty field, until cleared", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const ref = { current: null as HTMLInputElement | null };
    renderPage(<QuickSearch inputRef={ref} className="relative" />);
    const field = await screen.findByRole("searchbox", { name: "Search films and series" });
    await user.type(field, "lantern");
    await user.click(await screen.findByRole("link", { name: /Found lantern/ }));
    await user.click(field);
    // The typed words are gone; once the field is empty again, the panel shows what was opened.
    await screen.findByText("Recently opened");
    const recent = screen.getByRole("region", { name: "Search results" });
    expect(within(recent).getByRole("link", { name: /Found lantern/ })).toBeInTheDocument();
    await user.click(within(recent).getByRole("button", { name: "Clear" }));
    expect(screen.queryByText("Recently opened")).toBeNull();
  });

  test("the result count is announced", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const ref = { current: null as HTMLInputElement | null };
    renderPage(<QuickSearch inputRef={ref} className="relative" />);
    const field = await screen.findByRole("searchbox", { name: "Search films and series" });
    // A search field may not carry aria-expanded (axe: aria-allowed-attr); the panel is a region.
    expect(field).not.toHaveAttribute("aria-expanded");
    await user.type(field, "lantern");
    await screen.findByRole("link", { name: /Found lantern/ });
    screen.getByRole("region", { name: "Search results" });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 result"));
  });
});

describe("a poster in a grid", () => {
  const library = (status: string) =>
    server.use(
      http.get("*/api/v1/library/titles", () =>
        HttpResponse.json({ items: [{ key: "movie:1", status }] }),
      ),
    );

  test("a title I am watching has one marker: the eye, and no second chip", async () => {
    library("watching");
    renderPage(<DiscoverPage />);
    const trending = await screen.findByRole("region", { name: "Trending" });
    await waitFor(() => expect(within(trending).getByText("Watching")).toBeInTheDocument());
    expect(within(trending).queryByText("In my titles")).toBeNull();
    expect(within(trending).queryByRole("button", { name: /my titles/ })).toBeNull();
  });

  test("a title I want shows a bookmark that takes it off again", async () => {
    library("want");
    renderPage(<DiscoverPage />);
    const trending = await screen.findByRole("region", { name: "Trending" });
    const remove = await within(trending).findByRole("button", {
      name: "Remove Trending Film from my titles",
    });
    expect(remove.querySelector("svg.lucide-bookmark")).not.toBeNull();
    expect(within(trending).queryByText("Watching")).toBeNull();
  });
});
