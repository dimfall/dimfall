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
import { UpNextPage } from "../src/features/home/UpNextPage.tsx";
import { LibraryPage } from "../src/features/library/LibraryPage.tsx";
import { TitlePage } from "../src/features/title/TitlePage.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

type Sent = {
  events: {
    id: string;
    episodeId: number;
    titleKey: string;
    watchedAt: string | null;
    precision: string;
  }[];
  ids: string[];
};
const sent: { path: string; body: Sent }[] = [];

/**
 * A date some local days ahead, as the app counts them: just after local midnight the UTC date is
 * still yesterday's, so `toISOString` would be a day short.
 */
const localDaysAhead = (days: number) => {
  const at = new Date();
  at.setDate(at.getDate() + days);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};
const episode = (id: number, n: number, name: string, airDate: string) => ({
  id,
  number: n,
  name,
  overview: "",
  airDate,
  runtime: 50,
  stillPath: null,
});

const title = {
  key: "tv:9001",
  kind: "tv",
  title: "The Lantern Keepers",
  originalTitle: "The Lantern Keepers",
  overview: "Keepers of a coastal light.",
  tagline: "",
  year: 2021,
  firstDate: "2021-01-01",
  lastAirDate: null,
  nextEpisodeAirDate: null,
  state: "returning",
  genres: [{ id: 18, name: "Drama" }],
  runtime: 50,
  posterPath: null,
  backdropPath: null,
  voteAverage: 8,
  imdbId: null,
  collectionId: null,
  cast: [],
  providers: [],
  attribution: { justwatch: true },
  seasons: [
    {
      number: 1,
      name: "Season 1",
      airDate: "2021-01-01",
      posterPath: null,
      episodes: [
        episode(11, 1, "Pilot", "2021-01-01"),
        episode(12, 2, "The Storm", "2021-01-08"),
        episode(13, 3, "The Secret", "2021-01-15"),
      ],
    },
  ],
};

const emptyState: Record<string, unknown> & {
  watchedCount: number;
  items: Record<string, unknown>;
} = {
  titleKey: "tv:9001",
  status: null,
  manualStatus: null,
  includeSpecials: false,
  watchedCount: 0,
  airedCount: 3,
  totalCount: 3,
  nextEpisodeId: 11,
  lastViewingAt: null,
  items: {},
  opinions: {},
};

let state = emptyState;
let upNextItems: unknown[] = [];
let startItems: unknown[] = [];
let newItems: unknown[] = [];
const other: { path: string; body: unknown }[] = [];

const server = setupServer(
  http.get("*/api/v1/titles/:key", () => HttpResponse.json(title)),
  http.get("*/api/v1/library/titles/:key", () => HttpResponse.json(state)),
  http.get("*/api/v1/me/preferences", () =>
    HttpResponse.json({
      spoilerShield: true,
      country: null,
      timezone: "UTC",
      stoppedAfterMonths: 6,
    }),
  ),
  http.get("*/api/v1/up-next", () =>
    HttpResponse.json({ items: upNextItems, startWatching: startItems, newEpisodes: newItems }),
  ),
  http.post("*/api/v1/up-next/seen", () => {
    other.push({ path: "seen", body: null });
    return HttpResponse.json({ seenAt: "2026-10-18T10:00:00.000Z" });
  }),
  http.post("*/api/v1/new-episodes/:id/dismiss", ({ params }) => {
    other.push({ path: "dismiss", body: params.id });
    return HttpResponse.json({ dismissed: [Number(params.id)] });
  }),
  http.delete("*/api/v1/new-episodes/:id/dismiss", ({ params }) => {
    other.push({ path: "undismiss", body: params.id });
    return new HttpResponse(null, { status: 204 });
  }),
  http.patch("*/api/v1/opinions/:target", async ({ request, params }) => {
    const body = (await request.json()) as Record<string, unknown>;
    other.push({ path: "opinion", body: { target: params.target, ...body } });
    return HttpResponse.json({
      target: params.target,
      titleKey: body.titleKey,
      rating: null,
      reaction: body.reaction ?? null,
      review: null,
      updatedAt: body.at,
    });
  }),
  http.get("*/api/v1/library/titles", () =>
    HttpResponse.json({
      items: [
        {
          key: "tv:9001",
          kind: "tv",
          title: "The Lantern Keepers",
          year: 2021,
          posterPath: null,
          status: "watching",
          watchedCount: 1,
          airedCount: 3,
          totalCount: 3,
          lastViewingAt: null,
          addedAt: "2026-10-01T00:00:00.000Z",
        },
        {
          key: "movie:7001",
          kind: "movie",
          title: "Northbound",
          year: 2019,
          posterPath: null,
          status: "want",
          watchedCount: 0,
          airedCount: 1,
          totalCount: 1,
          lastViewingAt: null,
          addedAt: "2026-10-02T00:00:00.000Z",
        },
      ],
    }),
  ),
  http.post("*/api/v1/events", async ({ request }) => {
    const body = await request.json();
    sent.push({ path: "add", body: body as Sent });
    // Like the real server: the viewings now count.
    const events = (body as { events: { id: string; episodeId: number }[] }).events;
    state = {
      ...state,
      status: "watching" as never,
      watchedCount: state.watchedCount + events.length,
      items: {
        ...state.items,
        ...Object.fromEntries(
          events.map((e) => [
            `episode:${e.episodeId}`,
            { count: 1, lastWatchedAt: null, eventIds: [e.id] },
          ]),
        ),
      } as never,
    };
    return HttpResponse.json({ created: events.map((e) => e.id), existing: [], rejected: [] });
  }),
  http.delete("*/api/v1/events", async ({ request }) => {
    sent.push({ path: "delete", body: (await request.json()) as Sent });
    return HttpResponse.json({ deleted: [] });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  sent.length = 0;
  state = emptyState;
  upNextItems = [];
  startItems = [];
  newItems = [];
  other.length = 0;
});
afterAll(() => server.close());

function renderScreen(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  registerMutationDefaults(client);
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>{ui}</ToastProvider>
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

describe("Up Next", () => {
  test("shows the next episode with its title hidden until tapped, and one tap marks it", async () => {
    upNextItems = [
      {
        key: "tv:9001",
        title: "The Lantern Keepers",
        posterPath: null,
        watchedCount: 1,
        airedCount: 3,
        lastViewingAt: null,
        next: {
          id: 12,
          season: 1,
          number: 2,
          name: "The Storm",
          airDate: "2021-01-08",
          runtime: 50,
          stillPath: null,
        },
      },
    ];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    expect(await screen.findByText("S1E2")).toBeInTheDocument();
    // The shield is on by default: the title is there for screen readers only after a tap.
    expect(
      await screen.findByRole("button", { name: "Show the title of S1E2" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /Mark S1E2 of The Lantern Keepers as watched/ }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body.events[0]).toMatchObject({
      titleKey: "tv:9001",
      episodeId: 12,
      precision: "exact",
    });
    expect(
      await screen.findByText("Marked S1E2 of The Lantern Keepers as watched"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(["add", "delete"]));
    expect(sent[1]?.body.ids).toEqual([sent[0]?.body.events[0]?.id]);
  });

  test("an empty list invites you to add a series", async () => {
    renderScreen(<UpNextPage />);
    expect(
      await screen.findByRole("heading", { name: "Nothing to watch next" }),
    ).toBeInTheDocument();
  });

  test("something stopped halfway on my media server is not 'nothing to watch'", async () => {
    server.use(
      http.get("*/api/v1/me/now-watching", () =>
        HttpResponse.json({
          items: [
            {
              titleKey: "movie:7001",
              kind: "movie",
              title: "Northbound",
              posterPath: null,
              backdropPath: null,
              episodeId: null,
              season: null,
              number: null,
              progress: 0.25,
              playing: false,
              server: "Home",
            },
          ],
        }),
      ),
    );
    renderScreen(<UpNextPage />);
    expect(
      await screen.findByRole("region", { name: "Pick up where you left off" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Nothing to watch next" })).toBeNull();
  });
});

describe("Up Next films", () => {
  test("a film on my watchlist is marked watched in one tap, and leaves the row", async () => {
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    const films = await screen.findByRole("region", { name: "Films to watch" });
    await user.click(within(films).getByRole("button", { name: "Mark Northbound as watched" }));
    await waitFor(() =>
      expect(sent.at(-1)?.body.events[0]).toMatchObject({
        titleKey: "movie:7001",
        episodeId: null,
      }),
    );
    expect(screen.queryByRole("region", { name: "Films to watch" })).toBeNull();
  });
});

describe("Up Next coming up", () => {
  test("the next new episode of each followed series in the coming two weeks, with how far away", async () => {
    // Coming up counts in the timezone of the preferences, which are UTC here.
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    server.use(
      http.get("*/api/v1/calendar", () =>
        HttpResponse.json({
          entries: [
            {
              kind: "episode",
              titleKey: "tv:5",
              title: "Harbour Lights",
              posterPath: null,
              episodeId: 51,
              season: 2,
              number: 1,
              episodeName: "x",
              airstamp: null,
              airDate: soon,
              runtime: 50,
              premiere: "season",
              finale: false,
              watched: false,
            },
          ],
        }),
      ),
    );
    renderScreen(<UpNextPage />);
    const coming = await screen.findByRole("region", { name: "Coming up" });
    expect(within(coming).getByText("Harbour Lights")).toBeInTheDocument();
    expect(within(coming).getByText("in 3 days")).toBeInTheDocument();
    expect(within(coming).getByText(/S2E1/)).toBeInTheDocument();
  });
});

describe("Title page", () => {
  test("an episode opens in full: when I watched it, my rating, and watching again", async () => {
    state = {
      ...emptyState,
      watchedCount: 1,
      items: {
        "episode:11": {
          count: 2,
          lastWatchedAt: "2026-10-20T20:00:00.000Z",
          eventIds: ["a", "b"],
          viewings: [
            { watchedAt: "2026-09-01T20:00:00.000Z", precision: "exact" },
            { watchedAt: "2026-10-20T20:00:00.000Z", precision: "exact" },
          ],
        },
      },
    };
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "E1, details of S1E1" }));
    const sheet = await screen.findByRole("dialog", { name: /S1E1$/ });
    const seen = within(sheet).getByRole("region", { name: "When you watched it" });
    expect(within(seen).getAllByRole("listitem")).toHaveLength(2);
    expect(within(seen).getByText("Rewatch 1")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Watch again" })).toBeInTheDocument();
    // An episode not watched yet offers to mark it.
    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "E2, details of S1E2" }));
    expect(
      within(await screen.findByRole("dialog", { name: /S1E2$/ })).getByRole("button", {
        name: "Mark as watched",
      }),
    ).toBeInTheDocument();
  });

  test("marking a whole season here celebrates it, with a way to rate the season", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Mark season: Season 1" }));
    // Under a full parallel run the card and the debounced save can take longer than the default.
    const card = (await screen.findByText("Season 1 finished", {}, { timeout: 8000 })).closest(
      "[data-finished]",
    ) as HTMLElement;
    expect(within(card).getByText("The Lantern Keepers")).toBeInTheDocument();
    expect(within(card).getByRole("slider", { name: "Rate this season" })).toBeInTheDocument();
  });

  test("the next episode counts down, a summary waits behind the shield, a genre opens Discover", async () => {
    const soon = localDaysAhead(3);
    const [season] = title.seasons;
    server.use(
      http.get("*/api/v1/titles/:key", () =>
        HttpResponse.json({
          ...title,
          seasons: [
            {
              ...season,
              episodes: [
                { ...episode(11, 1, "Pilot", "2021-01-01"), overview: "The lamp goes out." },
                episode(12, 2, "The Storm", soon),
              ],
            },
          ],
        }),
      ),
    );
    renderScreen(<TitlePage titleKey="tv:9001" />);
    expect(await screen.findByText("S1E2 airs in 3 days")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Show what happens in S1E1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Drama" })).toHaveAttribute(
      "href",
      "/discover?genre=18&kind=tv",
    );
  });

  test("a series: progress, the next episode to mark, seasons with hidden titles", async () => {
    renderScreen(<TitlePage titleKey="tv:9001" />);
    expect(await screen.findByRole("heading", { name: "The Lantern Keepers" })).toBeInTheDocument();
    expect(await screen.findByText("0 of 3 aired episodes watched")).toBeInTheDocument();
    // The header button and the episode row both mark S1E1.
    expect(screen.getAllByRole("button", { name: "Mark S1E1 as watched" })).toHaveLength(2);
    expect(screen.getByText("Availability by JustWatch")).toBeInTheDocument();
    expect(
      screen.getByText("Choose your country in Profile to see where to watch."),
    ).toBeInTheDocument();
  });

  test("marking the next episode sends one event and the screen moves on at once", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(
      (await screen.findAllByRole("button", { name: "Mark S1E1 as watched" }))[0] as HTMLElement,
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body.events).toHaveLength(1);
    expect(sent[0]?.body.events[0]).toMatchObject({ titleKey: "tv:9001", episodeId: 11 });
    expect(
      (await screen.findAllByRole("button", { name: "Mark S1E2 as watched" })).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("1 of 3 aired episodes watched")).toBeInTheDocument();
  });

  test("the options sheet can mark an episode with everything before it, by air dates", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "More options for S1E3" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("switch", { name: "Also mark everything before it" }));
    await user.click(within(sheet).getByRole("radio", { name: "By their air dates" }));
    await user.click(within(sheet).getByRole("button", { name: "Mark as watched" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const events = sent[0]?.body.events as {
      episodeId: number;
      watchedAt: string | null;
      precision: string;
    }[];
    expect(events.map((e) => e.episodeId)).toEqual([11, 12, 13]);
    expect(events[0]).toMatchObject({ watchedAt: "2021-01-01T12:00:00.000Z", precision: "day" });
    expect(events[2]?.precision).toBe("exact");
  });

  test("the earlier episodes can be spread evenly over a period", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "More options for S1E3" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("switch", { name: "Also mark everything before it" }));
    await user.click(within(sheet).getByRole("radio", { name: "Spread over a period" }));
    const from = within(sheet).getByLabelText("First day");
    const to = within(sheet).getByLabelText("Last day");
    fireEvent.change(from, { target: { value: "2024-03-10" } });
    fireEvent.change(to, { target: { value: "2024-03-01" } });
    // A first day after the last one cannot be sent.
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Pick a first day before the last");
    expect(within(sheet).getByRole("button", { name: "Mark as watched" })).toBeDisabled();
    fireEvent.change(to, { target: { value: "2024-03-20" } });
    await user.click(within(sheet).getByRole("button", { name: "Mark as watched" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const events = sent[0]?.body.events as { episodeId: number; watchedAt: string | null }[];
    expect(events.map((e) => e.episodeId)).toEqual([11, 12, 13]);
    expect(events[0]?.watchedAt).toBe("2024-03-10T12:00:00.000Z");
    expect(events[1]?.watchedAt).toBe("2024-03-20T12:00:00.000Z");
  });

  test("a season marked in one go skips what is already watched", async () => {
    state = {
      ...emptyState,
      status: "watching",
      watchedCount: 1,
      items: {
        "episode:11": {
          count: 1,
          lastWatchedAt: "2026-10-16T20:00:00.000Z",
          eventIds: ["x"],
        } as never,
      },
    };
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Mark season: Season 1" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body.events.map((e) => e.episodeId)).toEqual([12, 13]);
  });

  test("I don't remember: the date is unknown", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "More options for S1E2" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("radio", { name: "I don't remember" }));
    await user.click(within(sheet).getByRole("button", { name: "Mark as watched" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body.events[0]).toMatchObject({
      episodeId: 12,
      watchedAt: null,
      precision: "unknown",
    });
  });
});

describe("Up Next groups and the date sheet", () => {
  const item = (key: string, title: string, watched: number, id: number) => ({
    key,
    title,
    posterPath: null,
    watchedCount: watched,
    airedCount: 3,
    lastViewingAt: null,
    next: {
      id,
      season: 1,
      number: watched + 1,
      name: "x",
      airDate: "2021-01-08",
      runtime: 50,
      stillPath: null,
    },
  });

  test("Continue, New episodes and Start watching are separate sections, in that order", async () => {
    upNextItems = [{ ...item("tv:1", "Old Show", 2, 11), state: "returning", seasonLeft: 3 }];
    newItems = [
      {
        key: "tv:1",
        title: "Old Show",
        posterPath: null,
        state: "returning",
        episodes: [
          {
            id: 13,
            season: 1,
            number: 3,
            name: "x",
            airDate: "2026-10-17",
            runtime: 50,
            stillPath: null,
          },
        ],
      },
    ];
    startItems = [
      {
        key: "tv:2",
        title: "Fresh Show",
        posterPath: null,
        state: "returning",
        premiered: true,
        next: {
          id: 21,
          season: 1,
          number: 1,
          name: "x",
          airDate: "2026-10-10",
          runtime: 50,
          stillPath: null,
        },
      },
    ];
    renderScreen(<UpNextPage />);
    const headings = await screen.findAllByRole("heading", { level: 2 });
    // Series first; the films on my watchlist come after them.
    expect(headings.map((h) => h.textContent)).toEqual([
      "Continue watching",
      "New episodes",
      "Start watching",
      "Films to watch",
    ]);
    expect(screen.getByText(/Just premiered/)).toBeInTheDocument();
  });

  test("a new episode can be marked or dismissed", async () => {
    newItems = [
      {
        key: "tv:1",
        title: "Old Show",
        posterPath: null,
        state: "returning",
        episodes: [
          {
            id: 13,
            season: 1,
            number: 3,
            name: "x",
            airDate: "2026-10-17",
            runtime: 50,
            stillPath: null,
          },
          {
            id: 14,
            season: 1,
            number: 4,
            name: "y",
            airDate: "2026-10-18",
            runtime: 50,
            stillPath: null,
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    await user.click(await screen.findByRole("button", { name: "Dismiss S1E3 of Old Show" }));
    await waitFor(() => expect(other).toContainEqual({ path: "dismiss", body: "13" }));
    await waitFor(() => expect(screen.queryByText("S1E3")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Mark S1E4 of Old Show as watched" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body.events[0]).toMatchObject({ episodeId: 14, titleKey: "tv:1" });
  });

  test("a dismissed new episode comes back with Undo", async () => {
    newItems = [
      {
        key: "tv:1",
        title: "Old Show",
        posterPath: null,
        state: "returning",
        episodes: [
          {
            id: 13,
            season: 1,
            number: 3,
            name: "x",
            airDate: "2026-10-17",
            runtime: 50,
            stillPath: null,
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    await user.click(await screen.findByRole("button", { name: "Dismiss S1E3 of Old Show" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(other).toContainEqual({ path: "undismiss", body: "13" }));
    expect(screen.getByRole("button", { name: "Dismiss S1E3 of Old Show" })).toBeInTheDocument();
  });

  test("the state of the show is on its row", async () => {
    upNextItems = [{ ...item("tv:1", "Old Show", 2, 11), state: "ended", seasonLeft: 3 }];
    renderScreen(<UpNextPage />);
    expect(await screen.findByText(/Ended/)).toBeInTheDocument();
  });

  test("leaving Up Next counts as a visit", async () => {
    upNextItems = [{ ...item("tv:1", "Old Show", 2, 11), state: "returning", seasonLeft: 3 }];
    const view = renderScreen(<UpNextPage />);
    await screen.findByText("S1E3");
    view.unmount();
    await waitFor(() => expect(other).toContainEqual({ path: "seen", body: null }));
  });

  test("right after marking an episode you can react to it, once", async () => {
    upNextItems = [{ ...item("tv:1", "Old Show", 1, 12), state: "returning", seasonLeft: 3 }];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    await user.click(await screen.findByRole("button", { name: /Mark S1E2 of Old Show/ }));
    const prompt = await screen.findByRole("group", { name: "How was it?" });
    await user.click(within(prompt).getByRole("button", { name: "Shocked" }));
    await waitFor(() =>
      expect(other).toContainEqual({
        path: "opinion",
        body: expect.objectContaining({
          target: "episode:12",
          titleKey: "tv:1",
          reaction: "shocked",
        }),
      }),
    );
    expect(within(prompt).getByRole("button", { name: "Shocked" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("finishing a season, or being up to date, is celebrated without blocking anything", async () => {
    upNextItems = [
      {
        ...item("tv:1", "Old Show", 2, 13),
        airedCount: 5,
        state: "returning",
        seasonLeft: 1,
        seasonComplete: true,
      },
      { ...item("tv:2", "Other Show", 4, 41), airedCount: 5, state: "returning", seasonLeft: 3 },
    ];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    await user.click(await screen.findByRole("button", { name: /Mark S1E3 of Old Show/ }));
    expect(await screen.findByText("Season 1 finished")).toBeInTheDocument();
    // The card says which series, and what the season took (from the title's episodes).
    const card = screen.getByText("Season 1 finished").closest("[data-finished]") as HTMLElement;
    expect(within(card).getByText("Old Show")).toBeInTheDocument();
    expect(await within(card).findByText(/3 episodes/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Mark S1E5 of Other Show/ }));
    expect(await screen.findByText("You are up to date with Other Show")).toBeInTheDocument();
  });

  test("a right-click on the mark button opens the date sheet and marks with the chosen day", async () => {
    upNextItems = [item("tv:1", "Old Show", 1, 12)];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    const button = await screen.findByRole("button", { name: /Mark S1E2 of Old Show/ });
    await user.pointer({ keys: "[MouseRight]", target: button });
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("radio", { name: /On the air date/ }));
    await user.click(within(sheet).getByRole("button", { name: "Mark as watched" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body.events[0]).toMatchObject({
      episodeId: 12,
      precision: "day",
      watchedAt: "2021-01-08T12:00:00.000Z",
    });
  });
});

describe("opinions from the screens", () => {
  const sentOpinion = (target: string) =>
    other.findLast((o) => o.path === "opinion" && (o.body as { target: string }).target === target);

  test("the series page has my rating, and the stars are saved", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    const slider = await screen.findByRole("slider", { name: "My rating" });
    slider.focus();
    await user.keyboard("{End}");
    await waitFor(() => expect(sentOpinion("tv:9001")?.body).toMatchObject({ rating: 5 }));
  });

  test("a season has its own rating, through the Rate button", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Rate Season 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Season 1")).toBeInTheDocument();
    const slider = within(dialog).getByRole("slider", { name: "Rating" });
    slider.focus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    await waitFor(() => expect(sentOpinion("season:9001:1")?.body).toMatchObject({ rating: 1 }));
  });

  test("a watched episode can be rated or reacted to", async () => {
    state = {
      ...emptyState,
      items: { "episode:11": { count: 1, lastWatchedAt: null, eventIds: ["a"] } },
    };
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Your opinion on S1E1" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Funny" }));
    await waitFor(() =>
      expect(sentOpinion("episode:11")?.body).toMatchObject({ reaction: "funny" }),
    );
  });

  test("the finished card rates the season in place, and the rating is saved", async () => {
    upNextItems = [
      {
        key: "tv:9001",
        title: "The Lantern Keepers",
        posterPath: null,
        watchedCount: 2,
        airedCount: 3,
        lastViewingAt: null,
        state: "returning",
        seasonLeft: 1,
        seasonComplete: true,
        next: {
          id: 13,
          season: 1,
          number: 3,
          name: "x",
          airDate: "2021-01-15",
          runtime: 50,
          stillPath: null,
        },
      },
    ];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    await user.click(
      await screen.findByRole("button", { name: /Mark S1E3 of The Lantern Keepers/ }),
    );
    const card = (await screen.findByText("Season 1 finished")).closest(
      "[data-finished]",
    ) as HTMLElement;
    const slider = within(card).getByRole("slider", { name: "Rate this season" });
    slider.focus();
    await user.keyboard("{End}");
    await waitFor(() => expect(sentOpinion("season:9001:1")?.body).toMatchObject({ rating: 5 }), {
      timeout: 8000,
    });
  });
});

describe("review fixes", () => {
  test("a second tap on the same Up Next row cannot add a second viewing", async () => {
    upNextItems = [
      {
        key: "tv:9001",
        title: "The Lantern Keepers",
        posterPath: null,
        watchedCount: 1,
        airedCount: 3,
        lastViewingAt: null,
        next: {
          id: 12,
          season: 1,
          number: 2,
          name: "The Storm",
          airDate: "2021-01-08",
          runtime: 50,
          stillPath: null,
        },
      },
    ];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    const button = await screen.findByRole("button", { name: /Mark S1E2 of The Lantern Keepers/ });
    await user.click(button);
    await user.click(button);
    await waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 450));
    expect(sent).toHaveLength(1);
    // The series keeps its place and the marked episode stays, done, until the list knows the next
    // one (offline it waits for the queue). Its button keeps focus; Undo makes it open again.
    expect(screen.getByText("S1E2")).toBeInTheDocument();
    expect(button).not.toBeDisabled();
    expect(button).toHaveFocus();
    // Its words left with the mark; with no next episode in sight they come back, done.
    expect(screen.getByText("S1E2").closest(".opacity-0")).not.toBeNull();
    await waitFor(() => expect(screen.getByText("S1E2").closest(".opacity-0")).toBeNull(), {
      timeout: 2500,
    });
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe("delete"));
  });

  test("the spoiler veil hides the title from screen readers until it is revealed", async () => {
    upNextItems = [
      {
        key: "tv:9001",
        title: "The Lantern Keepers",
        posterPath: null,
        watchedCount: 1,
        airedCount: 3,
        lastViewingAt: null,
        next: {
          id: 12,
          season: 1,
          number: 2,
          name: "The Storm",
          airDate: "2021-01-08",
          runtime: 50,
          stillPath: null,
        },
      },
    ];
    const user = userEvent.setup();
    renderScreen(<UpNextPage />);
    await screen.findByText("S1E2");
    // The text exists, but it is invisible and out of the accessibility tree.
    const copies = () => screen.getAllByText("The Storm");
    expect(copies().every((el) => el.closest('[aria-hidden="true"]'))).toBe(true);
    await user.click(await screen.findByRole("button", { name: "Show the title of S1E2" }));
    // The sharp copy joins the accessibility tree; the blurred one stays out of it.
    await waitFor(() =>
      expect(copies().filter((el) => !el.closest('[aria-hidden="true"]'))).toHaveLength(1),
    );
  });

  test("marking is switched off until the watch state has loaded", async () => {
    server.use(
      http.get("*/api/v1/library/titles/:key", () => HttpResponse.json({}, { status: 500 })),
    );
    renderScreen(<TitlePage titleKey="tv:9001" />);
    expect(await screen.findByRole("heading", { name: "The Lantern Keepers" })).toBeInTheDocument();
    expect(await screen.findByText(/Marking is switched off until it loads/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Mark S1E1 as watched$/ })).not.toBeNull(); // the row button, disabled
    for (const b of screen.getAllByRole("button", { name: "Mark S1E1 as watched" })) {
      expect(b).toBeDisabled();
    }
    expect(sent).toHaveLength(0);
  });

  test("one tap puts a title on my watchlist, with Undo; what follows from viewings is not chosen", async () => {
    const calls: (string | null)[] = [];
    server.use(
      http.patch("*/api/v1/library/titles/:key", async ({ request }) => {
        const b = (await request.json()) as { status: string | null };
        calls.push(b.status);
        return HttpResponse.json({ ...state, status: b.status, manualStatus: b.status });
      }),
    );
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Want to watch" }));
    await waitFor(() => expect(calls).toEqual(["want"]));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls).toEqual(["want", null]));
  });

  test("a series I watch can be paused or stopped, and resumed", async () => {
    state = { ...emptyState, status: "watching", watchedCount: 1 };
    const calls: (string | null)[] = [];
    server.use(
      http.patch("*/api/v1/library/titles/:key", async ({ request }) => {
        const b = (await request.json()) as { status: string | null };
        calls.push(b.status);
        return HttpResponse.json({ ...state, status: b.status, manualStatus: b.status });
      }),
    );
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Watching: change" }));
    const sheet = await screen.findByRole("dialog");
    // Only the choices that are mine to make.
    expect(within(sheet).queryByRole("button", { name: /Completed|Up to date/ })).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: "Pause this series" }));
    await waitFor(() => expect(calls).toEqual(["paused"]));
  });

  test("removing viewings needs a second tap", async () => {
    state = {
      ...emptyState,
      status: "watching",
      watchedCount: 1,
      items: {
        "episode:11": {
          count: 1,
          lastWatchedAt: "2026-10-16T20:00:00.000Z",
          eventIds: ["abc"],
        } as never,
      },
    };
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: /Watched S1E1\. Open options/ }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Remove from history" }));
    expect(sent).toHaveLength(0);
    await user.click(
      within(sheet).getByRole("button", { name: "Tap again to remove all viewings" }),
    );
    await waitFor(() => expect(sent.map((x) => x.path)).toEqual(["delete"]));
    expect(sent[0]?.body.ids).toEqual(["abc"]);
  });

  test("an empty or future custom date cannot be confirmed", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "More options for S1E2" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("radio", { name: "Pick a date" }));
    const date = within(sheet).getByLabelText("Date watched");
    await user.clear(date);
    expect(within(sheet).getByRole("button", { name: "Mark as watched" })).toBeDisabled();
    expect(within(sheet).getByText("Pick a day that is not in the future.")).toBeInTheDocument();
  });

  test("the sheet never names an episode that may be a spoiler", async () => {
    const user = userEvent.setup();
    renderScreen(<TitlePage titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "More options for S1E2" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("S1E2")).toBeInTheDocument();
    expect(within(sheet).queryByText(/The Storm/)).toBeNull();
  });

  test("the season is announced in the Mark season button", async () => {
    renderScreen(<TitlePage titleKey="tv:9001" />);
    expect(
      await screen.findByRole("button", { name: "Mark season: Season 1" }),
    ).toBeInTheDocument();
  });
});

describe("Library", () => {
  test("groups by status and filters by kind", async () => {
    const user = userEvent.setup();
    renderScreen(<LibraryPage />);
    // Each group says how many titles it holds.
    expect(await screen.findByRole("heading", { name: /^Watching \d+$/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Want to watch \d+$/ })).toBeInTheDocument();
    expect(screen.getByText("The Lantern Keepers")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Films" }));
    // The list is asked again for films; the group headings come from the server's rows.
    await waitFor(() => expect(screen.getByRole("radio", { name: "Films" })).toBeChecked());
  });

  test("shows one status on its own, with counts in the choice", async () => {
    const user = userEvent.setup();
    renderScreen(<LibraryPage />);
    await screen.findByRole("heading", { name: /^Watching \d+$/ });
    const pick = screen.getByRole("combobox", { name: "Show status" });
    expect(within(pick).getByRole("option", { name: "Watching (1)" })).toBeInTheDocument();
    await user.selectOptions(pick, "watching");
    await waitFor(() => expect(screen.queryByText("Northbound")).not.toBeInTheDocument());
    expect(screen.getByText("The Lantern Keepers")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Show status" }), "");
    expect(await screen.findByText("Northbound")).toBeInTheDocument();
  });

  test("a wall of posters instead of rows, remembered on this device", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    renderScreen(<LibraryPage />);
    await screen.findByRole("heading", { name: /^Watching/ });
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    expect(screen.getByRole("link", { name: /The Lantern Keepers/ })).toHaveClass("group");
    expect(localStorage.getItem("library-layout")).toBe("grid");
    localStorage.clear();
  });
});
