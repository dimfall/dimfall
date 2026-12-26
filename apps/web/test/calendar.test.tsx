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
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { CalendarPage } from "../src/features/calendar/CalendarPage.tsx";
import { dayLabel } from "../src/lib.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const entry = (over: Record<string, unknown>) => ({
  kind: "episode",
  titleKey: "tv:1",
  title: "The Lantern Keepers",
  posterPath: null,
  episodeId: 11,
  season: 1,
  number: 2,
  episodeName: "The Storm",
  airstamp: null,
  airDate: day(0),
  runtime: 50,
  premiere: null,
  finale: false,
  watched: false,
  ...over,
});

let entries: unknown[] = [];
let feed = { enabled: false, createdAt: null as string | null };
const queries: string[] = [];
const feedCalls: string[] = [];

const server = setupServer(
  http.get("*/api/v1/me/preferences", () =>
    HttpResponse.json({
      spoilerShield: true,
      country: null,
      timezone: "UTC",
      stoppedAfterMonths: 6,
    }),
  ),
  http.get("*/api/v1/calendar", ({ request }) => {
    const url = new URL(request.url);
    queries.push(url.search);
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "9999";
    return HttpResponse.json({
      entries: entries.filter((e) => {
        const d = (e as { airDate: string }).airDate;
        return d >= from && d <= to;
      }),
    });
  }),
  http.get("*/api/v1/calendar/feed", () => HttpResponse.json(feed)),
  http.post("*/api/v1/calendar/feed", () => {
    feedCalls.push("create");
    feed = { enabled: true, createdAt: "2026-10-18T10:00:00.000Z" };
    return HttpResponse.json({ token: "T".repeat(43), createdAt: feed.createdAt });
  }),
  http.delete("*/api/v1/calendar/feed", () => {
    feedCalls.push("delete");
    feed = { enabled: false, createdAt: null };
    return HttpResponse.json({ enabled: false });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  entries = [];
  feed = { enabled: false, createdAt: null };
  queries.length = 0;
  feedCalls.length = 0;
});
afterAll(() => server.close());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <CalendarPage />
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

describe("day labels", () => {
  test("today, tomorrow and yesterday in words, other days with the weekday", () => {
    const today = "2026-10-18";
    expect(dayLabel("2026-10-18", today, "en")).toBe("Today");
    expect(dayLabel("2026-10-19", today, "en")).toBe("Tomorrow");
    expect(dayLabel("2026-10-17", today, "en")).toBe("Yesterday");
    expect(dayLabel("2026-10-23", today, "en")).toMatch(/Friday/);
  });
});

describe("the calendar", () => {
  test("episodes by day with relative day names, S/E, time, premiere and finale", async () => {
    entries = [
      entry({ airstamp: `${day(0)}T20:30:00.000Z`, airDate: day(0), premiere: "series" }),
      entry({ episodeId: 12, number: 3, airDate: day(1), finale: true }),
    ];
    renderPage();
    expect(await screen.findByRole("heading", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tomorrow" })).toBeInTheDocument();
    const list = screen.getAllByRole("listitem");
    expect(within(list[0] as HTMLElement).getByText(/S1E2/)).toBeInTheDocument();
    expect(within(list[0] as HTMLElement).getByText(/20:30/)).toBeInTheDocument();
    expect(within(list[0] as HTMLElement).getByText("Series premiere")).toBeInTheDocument();
    expect(within(list[1] as HTMLElement).getByText("Season finale")).toBeInTheDocument();
    // Premiere and finale chips look the same: neutral info, never amber against grey.
    expect(within(list[0] as HTMLElement).getByText("Series premiere")).toHaveClass("text-info");
    expect(within(list[1] as HTMLElement).getByText("Season finale")).toHaveClass("text-info");
    expect(within(list[1] as HTMLElement).getByText(/Time not known yet/)).toBeInTheDocument();
    // The spoiler shield: the episode name is never in the calendar.
    expect(screen.queryByText("The Storm")).toBeNull();
  });

  test("a film is its title; watched episodes say so", async () => {
    entries = [
      entry({
        kind: "film",
        titleKey: "movie:7",
        title: "Northbound",
        episodeId: null,
        season: undefined,
        number: undefined,
      }),
      entry({ watched: true }),
    ];
    renderPage();
    expect(await screen.findByText("Northbound")).toBeInTheDocument();
    expect(screen.getByText(/Watched/)).toBeInTheDocument();
  });

  test("the filter asks the server again", async () => {
    renderPage();
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Show" }), "watchlist");
    await waitFor(() => expect(queries.some((q) => q.includes("filter=watchlist"))).toBe(true));
    expect(queries[0]).toContain("filter=all");
    // Remembered, like the view.
    expect(localStorage.getItem("calendar-filter")).toBe("watchlist");
    localStorage.clear();
  });

  test("nothing coming up says so and points to Discover", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Nothing coming up" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find a series" })).toBeInTheDocument();
  });

  test("a failed load can be tried again", async () => {
    server.use(http.get("*/api/v1/calendar", () => new HttpResponse(null, { status: 500 })));
    renderPage();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  test("more days can be asked for, up to 90", async () => {
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Show 30 more days" }));
    await waitFor(() => expect(queries.length).toBeGreaterThan(1));
    await user.click(await screen.findByRole("button", { name: "Show 30 more days" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Show 30 more days" })).toBeNull(),
    );
  });
});

describe("the calendar link", () => {
  test("turn on shows the link once, turn off removes it", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Subscribe" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Turn on the calendar link" }));
    const link = await within(sheet).findByLabelText("Your calendar link");
    expect((link as HTMLInputElement).value).toBe(`${location.origin}/ical/${"T".repeat(43)}.ics`);
    expect(feedCalls).toEqual(["create"]);
    await user.click(within(sheet).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(feedCalls).toEqual(["create", "delete"]));
    expect(
      await within(sheet).findByRole("button", { name: "Turn on the calendar link" }),
    ).toBeInTheDocument();
  });

  test("when it is already on, the link is not shown again; it can be renewed", async () => {
    feed = { enabled: true, createdAt: "2026-10-01T10:00:00.000Z" };
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Subscribe" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText(/is on/)).toBeInTheDocument();
    expect(within(sheet).queryByLabelText("Your calendar link")).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: "Make a new link" }));
    expect(await within(sheet).findByLabelText("Your calendar link")).toBeInTheDocument();
  });
});

describe("a calendar that reads at a glance", () => {
  afterEach(() => localStorage.clear());

  test("episodes of one series on one day are one row", async () => {
    entries = [1, 2, 3].map((n) => entry({ episodeId: 10 + n, number: n }));
    renderPage();
    const today = await screen.findByRole("region", { name: dayLabel(day(0), day(0)) });
    expect(within(today).getAllByRole("link")).toHaveLength(1);
    expect(within(today).getByText(/S1E1–E3 · 3 episodes/)).toBeInTheDocument();
  });

  test("the month in squares: today's titles below, another day on a tap, and it is remembered", async () => {
    const user = userEvent.setup();
    entries = [entry({}), entry({ titleKey: "tv:2", title: "Harbour Lights", airDate: day(0) })];
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Month" }));
    const todayCell = await screen.findByRole("button", {
      name: new RegExp(`^${dayLabel(day(0), day(0))}: 2 titles`),
    });
    expect(todayCell).toHaveAttribute("aria-pressed", "true");
    const below = screen.getByRole("region", { name: dayLabel(day(0), day(0)) });
    expect(within(below).getByText("Harbour Lights")).toBeInTheDocument();
    // The query covers the six weeks of the grid.
    expect(queries.at(-1)).toMatch(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
    expect(localStorage.getItem("calendar-view")).toBe("month");
  });

  test("a wide screen opens on the month, unless the list was picked there", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(min-width: 768px)",
      addEventListener() {},
      removeEventListener() {},
    }));
    entries = [entry({})];
    const { unmount } = renderPage();
    expect(await screen.findByRole("button", { name: "Month" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(localStorage.getItem("calendar-view")).toBeNull();
    unmount();
    localStorage.setItem("calendar-view", "list");
    renderPage();
    expect(await screen.findByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    vi.unstubAllGlobals();
  });
});

describe("episodes that aired today", () => {
  test("the list row has its own mark button; a future one does not", async () => {
    entries = [
      entry({ episodeId: 41, number: 4 }),
      entry({
        titleKey: "tv:2",
        title: "Later Show",
        episodeId: 42,
        airstamp: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    ];
    renderPage();
    const today = await screen.findByRole("region", { name: dayLabel(day(0), day(0)) });
    expect(
      within(today).getByRole("button", { name: /Mark S1E4.*of The Lantern Keepers/ }),
    ).toBeInTheDocument();
    expect(within(today).queryByRole("button", { name: /Later Show/ })).toBeNull();
  });
});

describe("missed this week", () => {
  test("episodes of the last days not watched yet, one row per series, marked in one tap", async () => {
    entries = [
      entry({ episodeId: 21, number: 1, airDate: day(-3) }),
      entry({ episodeId: 22, number: 2, airDate: day(-2) }),
      entry({
        titleKey: "tv:2",
        title: "Seen Show",
        episodeId: 31,
        airDate: day(-2),
        watched: true,
      }),
    ];
    const user = userEvent.setup();
    renderPage();
    const missed = await screen.findByRole("region", { name: "Missed this week" });
    expect(within(missed).getByText("The Lantern Keepers")).toBeInTheDocument();
    expect(within(missed).queryByText("Seen Show")).toBeNull();
    await user.click(
      within(missed).getByRole("button", { name: /Mark S1E1.*of The Lantern Keepers/ }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Missed this week" })).toBeNull(),
    );
  });
});
