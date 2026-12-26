import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { groupSources } from "../src/features/stats/Advanced.tsx";
import { StatsPage } from "../src/features/stats/StatsPage.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const downloads = vi.hoisted(() => [] as { name: string; data: Blob }[]);
vi.mock("../src/platform/index.ts", async (orig) => ({
  ...(await orig<typeof import("../src/platform/index.ts")>()),
  downloadFile: (name: string, data: Blob) => downloads.push({ name, data }),
}));

const months = (year: number, scale: number) =>
  Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, "0")}`,
    minutes: (i + 1) * 60 * scale,
    episodes: i * scale,
    films: 0,
  }));

const heat = Array.from({ length: 7 }, (_, d) =>
  Array.from({ length: 24 }, (_, h) => (h === 21 ? d + 1 : 0)),
);

const person = (n: number) => ({ titleKey: `tv:${n}`, title: `Title ${n}`, posterPath: null });

const full = {
  years: [2026, 2025],
  totals: {
    minutes: 23_400,
    filmMinutes: 960,
    episodes: 118,
    films: 8,
    titles: 14,
    activeDays: 60,
  },
  perMonth: months(2026, 1),
  perDay: {},
  byWeekday: [0, 0, 0, 0, 0, 0, 0],
  byHour: Array(24).fill(0),
  busiestDay: null,
  streaks: { longest: 3, current: 1 },
  topTitles: [],
  topGenres: [],
  topPeople: [],
  topNetworks: [],
  first: null,
  ratings: { count: 0, average: null, distribution: Array(10).fill(0) },
  undated: 0,
  advanced: {
    compare: {
      period: { from: "2025-01-01", to: "2025-12-31" },
      totals: {
        minutes: 19_800,
        filmMinutes: 0,
        episodes: 100,
        films: 10,
        titles: 9,
        activeDays: 40,
      },
      perMonth: months(2025, 1),
      perDay: null,
    },
    perDay: null,
    rewatched: [
      { ...person(7), kind: "movie", count: 3, minutes: 360 },
      { ...person(8), kind: "tv", count: 12, minutes: 540 },
    ],
    heat: { cells: heat, noTime: 3, total: 40 },
    bySource: {
      sources: ["manual", "jellyfin"],
      perMonth: [
        { month: "2026-01", counts: [2, 5] },
        { month: "2026-02", counts: [1, 0] },
      ],
    },
    sessions: [
      {
        ...person(1),
        day: "2026-03-08",
        startAt: 1,
        count: 9,
        minutes: 400,
      },
    ],
    seriesOutcome: {
      started: 10,
      finished: 5,
      watching: 3,
      stopped: 2,
      seasonsFinished: 4,
      medianDaysToFinishSeason: 11,
    },
    vsTmdb: {
      count: 4,
      average: 0.4,
      above: [{ ...person(2), stars: 4.5, tmdb: 2.5, diff: 2 }],
      below: [{ ...person(3), stars: 1, tmdb: 4, diff: -3 }],
    },
    crew: {
      directors: [{ name: "Ines Varga", titles: 3, minutes: 540 }],
      actors: [{ id: 5, name: "Marit Solberg", profilePath: null, titles: 4, minutes: 900 }],
    },
    facets: {
      sources: ["manual", "jellyfin", "trakt"],
      genres: [18],
      networks: ["HBO"],
      languages: ["en", "nl"],
      friends: [{ id: "u2", name: "Sam" }],
    },
  },
};

const hollow = {
  ...full,
  advanced: {
    ...full.advanced,
    compare: null,
    rewatched: [],
    heat: { cells: heat.map((r) => r.map(() => 0)), noTime: 0, total: 0 },
    bySource: { sources: [], perMonth: [] },
    sessions: [],
    seriesOutcome: {
      started: 0,
      finished: 0,
      watching: 0,
      stopped: 0,
      seasonsFinished: 0,
      medianDaysToFinishSeason: null,
    },
    vsTmdb: { count: 0, average: null, above: [], below: [] },
    crew: { directors: [], actors: [] },
  },
};

const asked: URLSearchParams[] = [];
let answer: object = full;

const server = setupServer(
  http.get("*/api/v1/stats", ({ request }) => {
    asked.push(new URL(request.url).searchParams);
    return HttpResponse.json(answer);
  }),
  http.get("*/api/v1/genres", () => HttpResponse.json({ items: [{ id: 18, name: "Drama" }] })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  asked.length = 0;
  downloads.length = 0;
  answer = full;
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

let history = createMemoryHistory({ initialEntries: ["/"] });
function renderPage(url = "/") {
  history = createMemoryHistory({ initialEntries: [url] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <StatsPage />
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const router = createRouter({ routeTree: root.addChildren([home, any]), history });
  return render(<RouterProvider router={router} />);
}

const phone = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe("statistics: simple and advanced", () => {
  test("opens in Simple, and the choice is not remembered", async () => {
    const user = userEvent.setup();
    const first = renderPage();
    expect(await screen.findByRole("region", { name: "Per month" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Simple" })).toBeChecked();
    expect(screen.queryByRole("group", { name: "Filters" })).toBeNull();
    expect(asked[0]?.get("advanced")).toBeNull();

    await user.click(screen.getByRole("radio", { name: "Advanced" }));
    expect(await screen.findByRole("group", { name: "Filters" })).toBeInTheDocument();
    expect(asked.at(-1)?.get("advanced")).toBe("true");

    first.unmount();
    renderPage();
    await screen.findByRole("region", { name: "Per month" });
    expect(screen.getByRole("radio", { name: "Simple" })).toBeChecked();
    expect(screen.queryByRole("group", { name: "Filters" })).toBeNull();
  });

  test("the tiles show the change against the comparison", async () => {
    renderPage("/?period=2026");
    // 390 h against 330 h: +18%.
    expect(await screen.findByText("+18% vs 2025 (330 h)")).toBeInTheDocument();
    expect(screen.getByText("+18% vs 2025 (100)")).toBeInTheDocument();
    expect(screen.getByText("−20% vs 2025 (10)")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
    expect(screen.getByText("5 of 10 started")).toBeInTheDocument();
    // The period and its comparison went to the server as days.
    const q = asked.at(-1);
    expect([q?.get("from"), q?.get("to")]).toEqual(["2026-01-01", "2026-12-31"]);
    expect([q?.get("compareFrom"), q?.get("compareTo")]).toEqual(["2025-01-01", "2025-12-31"]);
  });

  test("filters live in the URL and in the question to the server", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("radio", { name: "Advanced" }));
    const bar = await screen.findByRole("group", { name: "Filters" });
    expect(within(bar).queryByRole("button", { name: "Clear" })).toBeNull();

    await user.click(within(bar).getByRole("radio", { name: "Films" }));
    await waitFor(() => expect(history.location.search).toContain("type=movie"));
    await waitFor(() => expect(asked.at(-1)?.get("type")).toBe("movie"));

    await user.click(within(bar).getByRole("radio", { name: "Plays" }));
    await waitFor(() => expect(history.location.search).toContain("by=plays"));

    // What sits behind Filters shows as a chip, and a tap takes it off.
    await user.click(within(bar).getByRole("button", { name: "Filters" }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await user.click(within(sheet).getByRole("switch", { name: "Rewatches counted" }));
    await user.click(within(sheet).getByRole("button", { name: /^Show \d+ viewings$/ }));
    await user.click(
      await screen.findByRole("button", { name: "Remove filter: Rewatches left out" }),
    );
    await waitFor(() => expect(history.location.search).not.toContain("rw="));
    expect(history.location.search).toContain("type=movie");
  });

  test("a link with filters opens in Advanced with them set", async () => {
    renderPage("/?type=tv&src=import&net=HBO&rw=false");
    expect(await screen.findByRole("group", { name: "Filters" })).toBeInTheDocument();
    await waitFor(() => expect(asked.at(-1)?.get("type")).toBe("tv"));
    expect(screen.getByRole("radio", { name: "Advanced" })).toBeChecked();
    const q = asked.at(-1);
    expect(q?.get("networks")).toBe("HBO");
    expect(q?.get("rewatches")).toBe("false");
    // "Import" stands for every raw source that is not a named one, once the server has listed them.
    await waitFor(() => expect(asked.at(-1)?.get("sources")).toBe("trakt"));
  });

  test("the rest is behind Filters with a count, Clear and the number of viewings", async () => {
    phone();
    const user = userEvent.setup();
    renderPage("/?type=tv&rw=false");
    const bar = await screen.findByRole("group", { name: "Filters" });
    // Period, type and measure stay in view; the rest is in the sheet.
    expect(within(bar).getByRole("radio", { name: "Hours" })).toBeInTheDocument();
    expect(within(bar).getByRole("radio", { name: "Series" })).toBeChecked();
    expect(within(bar).queryByRole("switch")).toBeNull();
    await user.click(within(bar).getByRole("button", { name: "Filters, 1 on" }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    expect(within(sheet).getByRole("button", { name: "Clear" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Show 126 viewings" })).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Clear" }));
    // Clear takes off what is behind Filters; the type stays.
    await waitFor(() => expect(history.location.search).toBe("?type=tv"));
  });

  test("the cards: heatmap, sources, sessions, outcome, TMDB, people", async () => {
    const user = userEvent.setup();
    renderPage("/?period=2026");
    const when = await screen.findByRole("region", { name: "When you watch" });
    expect(
      within(when).getByText("3 viewings had no exact time and are left out."),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "By source" })).getAllByText("Jellyfin").length,
    ).toBeGreaterThan(0);
    const sessions = screen.getByRole("region", { name: "Longest sessions" });
    expect(within(sessions).getByRole("link", { name: /Title 1/ })).toBeInTheDocument();
    expect(within(sessions).getByText(/9 episodes/)).toBeInTheDocument();
    const outcome = screen.getByRole("region", { name: "Series you started" });
    expect(
      within(outcome).getByText("Median time to finish a season: 11 days."),
    ).toBeInTheDocument();
    const vs = screen.getByRole("region", { name: "You against TMDB" });
    expect(within(vs).getByText("You 4.5 · TMDB 2.5")).toBeInTheDocument();
    expect(within(vs).getByText("On average you rate 0.4 stars above TMDB.")).toBeInTheDocument();
    const crew = screen.getByRole("region", { name: "People behind it" });
    expect(within(crew).getByText("Ines Varga")).toBeInTheDocument();
    await user.click(within(crew).getByRole("radio", { name: "Actors" }));
    expect(within(crew).getByRole("link", { name: /Marit Solberg/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/person/5"),
    );
  });

  test("a card with too little data says so in one line", async () => {
    answer = hollow;
    renderPage("/?period=all");
    const region = (name: string) => screen.findByRole("region", { name });
    expect(
      within(await region("When you watch")).getByText(/Not enough viewings with a time/),
    ).toBeInTheDocument();
    expect(within(await region("By source")).getByText("Not enough here yet.")).toBeInTheDocument();
    expect(
      within(await region("Longest sessions")).getByText(/No two episodes of a series/),
    ).toBeInTheDocument();
    expect(
      within(await region("Series you started")).getByText("No series started in this period."),
    ).toBeInTheDocument();
    expect(
      within(await region("You against TMDB")).getByText(/Rate a few more titles/),
    ).toBeInTheDocument();
    expect(
      within(await region("People behind it")).getByText("No credits for these titles yet."),
    ).toBeInTheDocument();
    // Nothing to download from an empty card.
    expect(screen.queryByRole("button", { name: "Download Longest sessions as CSV" })).toBeNull();
  });

  test("no viewing matches: say so, and Clear filters puts everything back", async () => {
    const user = userEvent.setup();
    answer = { ...full, totals: { ...full.totals, episodes: 0, films: 0, minutes: 0 } };
    renderPage("/?type=movie");
    expect(await screen.findByText("No viewings match these filters")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(history.location.search).toBe(""));
  });

  test("the CSV button hands the file to the platform's download", async () => {
    const user = userEvent.setup();
    renderPage("/?period=2026");
    await user.click(
      await screen.findByRole("button", { name: "Download Longest sessions as CSV" }),
    );
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.name).toBe("longest-sessions.csv");
    const text = await downloads[0]?.data.text();
    expect(text).toContain("Title 1,2026-03-08,9,400");
  });

  test("while it loads there are card-shaped placeholders, and a failure offers a retry", async () => {
    server.use(http.get("*/api/v1/stats", () => HttpResponse.json({}, { status: 500 })));
    renderPage("/?period=2026");
    expect(
      await screen.findByRole("status", { name: "Loading your statistics" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe("statistics: UX review fixes", () => {
  test("a filter chip focuses its first control, closes on Escape and gives focus back", async () => {
    const user = userEvent.setup();
    renderPage("/?period=2026");
    const bar = await screen.findByRole("group", { name: "Filters" });
    const chip = within(bar).getByRole("button", { name: /^Period/ });
    expect(chip).not.toHaveAttribute("aria-haspopup");
    await user.click(chip);
    const panel = await screen.findByRole("region", { name: "Period" });
    expect(chip).toHaveAttribute("aria-controls", panel.id);
    expect(within(panel).getByRole("combobox", { name: "Period" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Period" })).toBeNull();
    expect(chip).toHaveFocus();
    expect(chip).not.toHaveAttribute("aria-controls");

    await user.click(chip);
    await screen.findByRole("region", { name: "Period" });
    await user.click(document.body);
    expect(screen.queryByRole("region", { name: "Period" })).toBeNull();
  });

  test("a chip with nothing to offer says why it is off", async () => {
    answer = {
      ...full,
      advanced: { ...full.advanced, facets: { ...full.advanced.facets, networks: [] } },
    };
    renderPage("/?period=2026");
    const user = userEvent.setup();
    const bar = await screen.findByRole("group", { name: "Filters" });
    await user.click(within(bar).getByRole("button", { name: "Filters" }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await waitFor(() =>
      expect(within(sheet).getByRole("button", { name: /Network/ })).toBeDisabled(),
    );
    expect(within(sheet).getByRole("button", { name: /Network/ })).toHaveAttribute(
      "title",
      "None in your history",
    );
  });

  test("file imports are one Import series and what is past five folds into Other", () => {
    const one = groupSources({
      sources: ["manual", "trakt", "letterboxd", "jellyfin"],
      perMonth: [{ month: "2026-01", counts: [1, 2, 3, 4] }],
    });
    expect(one.sources).toEqual(["manual", "import", "jellyfin"]);
    expect(one.perMonth[0]?.counts).toEqual([1, 5, 4]);

    const many = groupSources({
      sources: ["manual", "jellyfin", "emby", "plex", "trakt", "other"],
      perMonth: [{ month: "2026-01", counts: [5, 4, 3, 2, 1, 7] }],
    });
    expect(many.sources).toEqual(["manual", "jellyfin", "emby", "plex", "import", "other"]);
    expect(many.perMonth[0]?.counts).toEqual([5, 4, 3, 2, 1, 7]);
  });

  test("an error reads as statistics, keeps the filters and sits under them", async () => {
    server.use(http.get("*/api/v1/stats", () => HttpResponse.json({}, { status: 500 })));
    renderPage("/?period=2026");
    expect(await screen.findByText("Statistics could not load")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Filters" })).toBeInTheDocument();
  });

  test("offline says so, with the filters still there", async () => {
    onlineManager.setOnline(false);
    try {
      renderPage("/?period=2026");
      expect(await screen.findByText("You are offline")).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Filters" })).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("the per-month caption follows the measure", async () => {
    renderPage("/?period=2026&by=plays");
    expect(await screen.findByRole("table", { name: "Viewings per month" })).toBeInTheDocument();
  });

  test("switching to Simple clears the filters from the URL", async () => {
    const user = userEvent.setup();
    renderPage("/?type=tv&period=2026");
    await screen.findByRole("group", { name: "Filters" });
    await user.click(screen.getByRole("radio", { name: "Simple" }));
    await waitFor(() => expect(history.location.search).toBe(""));
    expect(screen.queryByRole("group", { name: "Filters" })).toBeNull();
  });

  test("the heatmap has one tab stop per row and arrows fill the details line", async () => {
    const user = userEvent.setup();
    renderPage("/?period=2026");
    const when = await screen.findByRole("region", { name: "When you watch" });
    const rows = when.querySelectorAll<SVGRectElement>('rect[tabindex="0"]');
    expect(rows).toHaveLength(7);
    act(() => rows[0]?.focus());
    expect(within(when).getByTestId("chart-detail")).toHaveTextContent("20:00");
    await user.keyboard("{ArrowRight}");
    expect(within(when).getByTestId("chart-detail")).toHaveTextContent("21:00");
    await user.keyboard("{ArrowDown}");
    expect(rows[1]).toHaveFocus();
    expect(within(when).getByTestId("chart-detail")).toHaveTextContent("21:00");
  });

  test("the month charts are not hidden from assistive tech as a whole", async () => {
    renderPage("/?period=2026");
    await screen.findByRole("region", { name: "Per month" });
    expect(document.querySelectorAll("svg[aria-hidden='true'] [tabindex='0']")).toHaveLength(0);
  });
});

const days = (from: string, n: number, scale: number) =>
  Array.from({ length: n }, (_, i) => ({
    day: new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
    minutes: (i + 1) * 60 * scale,
    plays: i * scale,
  }));

describe("statistics: per day and most rewatched", () => {
  test("a short period is charted per day, the comparison by day number, and the CSV follows", async () => {
    const user = userEvent.setup();
    answer = {
      ...full,
      advanced: {
        ...full.advanced,
        perDay: days("2026-03-01", 31, 1),
        compare: {
          ...full.advanced.compare,
          perDay: days("2026-02-01", 28, 1),
        },
      },
    };
    renderPage(
      "/?period=custom&from=2026-03-01&to=2026-03-31&vsFrom=2026-02-01&vsTo=2026-02-28&vs=custom",
    );
    const card = await screen.findByRole("region", { name: "Per day" });
    expect(screen.queryByRole("region", { name: "Per month" })).toBeNull();
    // Day 1 is set against day 1; the table for screen readers has a row per day.
    expect(within(card).getAllByRole("row")).toHaveLength(32);
    await user.click(within(card).getByRole("button", { name: "Download Per day as CSV" }));
    expect(downloads.at(-1)?.name).toContain("per-day");
  });

  test("a long period stays per month", async () => {
    renderPage("/?period=2026");
    expect(await screen.findByRole("region", { name: "Per month" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Per day" })).toBeNull();
  });

  test("most rewatched: films by times seen, series by episodes again, with hours", async () => {
    const user = userEvent.setup();
    renderPage("/?period=2026");
    const card = await screen.findByRole("region", { name: "Most rewatched" });
    expect(within(card).getByText("Seen 4 times")).toBeInTheDocument();
    expect(within(card).getByText("12 episodes again")).toBeInTheDocument();
    expect(within(card).getByText("6 h")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Title 7/ })).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Download Most rewatched as CSV" }));
    expect(downloads.at(-1)?.name).toContain("most-rewatched");
  });

  test("most rewatched: nothing rewatched says so, with no download", async () => {
    answer = hollow;
    renderPage("/?period=all");
    const card = await screen.findByRole("region", { name: "Most rewatched" });
    expect(within(card).getByText("Nothing rewatched in this period.")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /CSV/ })).toBeNull();
  });

  test("most rewatched: with rewatches off the card says so and a button turns them on", async () => {
    const user = userEvent.setup();
    renderPage("/?period=2026&rw=false");
    const card = await screen.findByRole("region", { name: "Most rewatched" });
    expect(within(card).getByText("Rewatches are left out.")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Count rewatches" }));
    await waitFor(() => expect(history.location.search).not.toContain("rw="));
  });
});
