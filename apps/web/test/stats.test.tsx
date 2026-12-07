import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { Review } from "../src/features/stats/Review.tsx";
import { StatsPage } from "../src/features/stats/StatsPage.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const base = {
  years: [2026, 2025],
  totals: { minutes: 7_800, filmMinutes: 960, episodes: 120, films: 8, titles: 14, activeDays: 60 },
  perMonth: Array.from({ length: 12 }, (_, i) => ({
    month: `2026-${String(i + 1).padStart(2, "0")}`,
    minutes: i * 60,
    episodes: i,
    films: 0,
  })),
  perDay: { "2026-01-02": 3, "2026-01-03": 1 },
  byWeekday: [5, 1, 2, 3, 4, 20, 25],
  byHour: Array.from({ length: 24 }, (_, h) => (h === 21 ? 30 : 1)),
  busiestDay: { day: "2026-01-02", count: 3 },
  streaks: { longest: 12, current: 4 },
  topTitles: [
    {
      titleKey: "tv:1",
      title: "The Lantern Keepers",
      posterPath: null,
      kind: "tv",
      minutes: 900,
      count: 20,
    },
  ],
  topGenres: [{ genreId: 18, minutes: 3_900, share: 0.5 }],
  topPeople: [{ id: 1, name: "Ada Vos", profilePath: null, titles: 3, minutes: 600 }],
  topNetworks: [{ name: "HBO", titles: 2, minutes: 1_200 }],
  first: { titleKey: "tv:1", day: "2026-01-02", title: "The Lantern Keepers", posterPath: null },
  ratings: { count: 2, average: 4.3, distribution: [0, 0, 0, 0, 0, 0, 0, 1, 1, 0] },
  undated: 2,
};

const asked: string[] = [];
let answer: typeof base = base;

const server = setupServer(
  http.get("*/api/v1/stats", ({ request }) => {
    asked.push(new URL(request.url).searchParams.get("year") ?? "");
    return HttpResponse.json(answer);
  }),
  http.get("*/api/v1/genres", () => HttpResponse.json({ items: [{ id: 18, name: "Drama" }] })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  asked.length = 0;
  answer = base;
});
afterAll(() => server.close());

let history = createMemoryHistory({ initialEntries: ["/"] });
function renderPage(page: React.ReactNode = <StatsPage />) {
  history = createMemoryHistory({ initialEntries: ["/"] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>{page}</ToastProvider>
      </QueryClientProvider>
    ),
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history,
  });
  return render(<RouterProvider router={router} />);
}

describe("statistics", () => {
  test("the numbers: time as hours, counts, the streak and the busiest day", async () => {
    renderPage();
    // The numbers count up on the first view, then stay.
    expect(await screen.findByText("120", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText("12 days", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getAllByText("130 h").length).toBeGreaterThan(0);
    expect(screen.getByText("Now: 4 days")).toBeInTheDocument();
    expect(screen.getByText(/Busiest: .*3 viewings/)).toBeInTheDocument();
    expect(asked).toEqual(["all"]);
  });

  test("most watched with the time and the number of viewings, and the genres by name", async () => {
    renderPage();
    const top = await screen.findByRole("region", { name: "Most watched" });
    expect(within(top).getByRole("link", { name: /The Lantern Keepers/ })).toHaveAttribute(
      "href",
      expect.stringMatching(/\/title\/tv(:|%3A)1/),
    );
    expect(within(top).getByText("15 h · 20 viewings")).toBeInTheDocument();
    const genres = await screen.findByRole("region", { name: "Favourite genres" });
    expect(await within(genres).findByText("Drama")).toBeInTheDocument();
    expect(within(genres).getByText("50%")).toBeInTheDocument();
  });

  test("choosing a year asks for it and shows that year's heatmap", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("region", { name: "Per month" });
    expect(screen.queryByRole("region", { name: /day by day/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "2026" }));
    await waitFor(() => expect(asked).toContain("2026"));
    const heat = await screen.findByRole("region", { name: "Your 2026, day by day" });
    expect(within(heat).getByRole("img")).toHaveAccessibleName(
      "Heatmap of 2026: something watched on 2 days",
    );
  });

  test("a viewing without a date is mentioned, not counted", async () => {
    renderPage();
    expect(
      await screen.findByText("2 viewings have no date and are not counted here."),
    ).toBeInTheDocument();
  });

  test("with nothing watched it says how to start, not a wall of zeros", async () => {
    answer = {
      ...base,
      years: [],
      totals: { minutes: 0, filmMinutes: 0, episodes: 0, films: 0, titles: 0, activeDays: 0 },
      topTitles: [],
      topGenres: [],
      busiestDay: null as never,
      undated: 0,
    };
    renderPage();
    expect(await screen.findByText(/Nothing to count yet/)).toBeInTheDocument();
    expect(screen.queryByText("0 h")).toBeNull();
  });
});

describe("people, networks and ratings", () => {
  test("the faces seen most, the networks and the spread of ratings", async () => {
    renderPage();
    const people = await screen.findByRole("region", { name: "Faces you saw most" });
    expect(within(people).getByRole("link", { name: /Ada Vos/ })).toBeInTheDocument();
    expect(within(people).getByText("In 3 titles")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Networks" })).toHaveTextContent("HBO");
    expect(screen.getByText("4.3 stars on average, from 2 ratings")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /recap/ })).toBeInTheDocument();
  });
});

describe("the year in review", () => {
  test("story cards, one highlight each, moved through with the sides or the arrows", async () => {
    const user = userEvent.setup();
    renderPage(<Review period="2026" />);
    expect(await screen.findByText("Your 2026")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Card 1 of 7" })).toHaveTextContent("130 h");
    await user.click(screen.getAllByRole("button", { name: "Next card" })[0] as HTMLElement);
    expect(screen.getByText("Your series of the year")).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("What you watched most")).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByText("Your 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share this card" })).toBeInTheDocument();
  });

  test("cards move on by themselves when their time is up, a swipe moves too, and they can be paused", async () => {
    const user = userEvent.setup();
    renderPage(<Review period="2026" />);
    expect(await screen.findByText("Your 2026")).toBeInTheDocument();
    // The current card's bar fills; when it ends, the next card comes.
    const fill = document.querySelector(".story-fill") as HTMLElement;
    // jsdom has no AnimationEvent, so React listens for the prefixed name there.
    fireEvent.animationEnd(fill);
    fill.dispatchEvent(new Event("webkitAnimationEnd", { bubbles: true }));
    expect(await screen.findByText("Your series of the year")).toBeInTheDocument();
    // A swipe to the left moves on as well, and only once.
    const carousel = screen.getByRole("region", { name: "2026" });
    fireEvent.pointerDown(carousel, { clientX: 300 });
    fireEvent.pointerUp(carousel, { clientX: 150 });
    fireEvent.click(screen.getAllByRole("button", { name: "Next card" })[0] as HTMLElement);
    expect(screen.getByRole("article", { name: "Card 3 of 7" })).toBeInTheDocument();
    // Paused, nothing fills any more.
    await user.click(screen.getByRole("button", { name: "Pause the cards" }));
    expect(document.querySelector(".story-fill")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Play the cards" }));
    expect(document.querySelector(".story-fill")).not.toBeNull();
  });

  test("the story is a full-screen dialog with real buttons, a live region, a focus trap and Escape", async () => {
    const user = userEvent.setup();
    renderPage(<Review period="2026" />);
    const dialog = await screen.findByRole("dialog", { name: "2026" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    // While cards advance on their own the region is quiet; paused, it is polite.
    const slide = () => screen.getByRole("article", { name: /Card \d of 7/ });
    expect(slide()).toHaveAttribute("aria-live", "off");
    await user.click(screen.getByRole("button", { name: "Pause the cards" }));
    expect(slide()).toHaveAttribute("aria-live", "polite");
    // Focus moved inside when it opened.
    expect(dialog.contains(document.activeElement)).toBe(true);
    // Previous, Pause and Next are real buttons: Next moves on, Previous goes back.
    const next = screen.getAllByRole("button", { name: "Next card" }).at(-1) as HTMLElement;
    await user.click(next);
    expect(screen.getByRole("article", { name: "Card 2 of 7" })).toBeInTheDocument();
    const prev = screen.getAllByRole("button", { name: "Previous card" }).at(-1) as HTMLElement;
    await user.click(prev);
    expect(screen.getByRole("article", { name: "Card 1 of 7" })).toBeInTheDocument();
    // Tab never leaves the story: past the last control it wraps to the first.
    const items = [
      ...dialog.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]):not([tabindex='-1'])",
      ),
    ];
    (items.at(-1) as HTMLElement).focus();
    await user.tab();
    expect(document.activeElement).toBe(items[0]);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(items.at(-1));
    // Escape closes it: back to Statistics.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(history.location.pathname).toBe("/stats"));
  });

  test("with reduced motion the story never moves on by itself", async () => {
    document.documentElement.dataset.motion = "reduce";
    try {
      renderPage(<Review period="2026" />);
      expect(await screen.findByText("Your 2026")).toBeInTheDocument();
      expect(document.querySelector(".story-fill")).toBeNull();
      expect(screen.queryByRole("button", { name: "Pause the cards" })).toBeNull();
    } finally {
      delete document.documentElement.dataset.motion;
    }
  });

  test("a period with nothing in it says so", async () => {
    answer = {
      ...base,
      totals: { minutes: 0, filmMinutes: 0, episodes: 0, films: 0, titles: 0, activeDays: 0 },
    };
    renderPage(<Review period="2026-02" />);
    expect(await screen.findByText(/nothing to look back on/)).toBeInTheDocument();
  });
});
