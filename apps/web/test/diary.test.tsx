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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { DiaryView } from "../src/features/library/DiaryView.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { formatDate } from "../src/lib.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const row = (over: Record<string, unknown>) => ({
  id: "e1",
  eventIds: ["e1"],
  titleKey: "tv:1",
  kind: "tv",
  title: "The Lantern Keepers",
  posterPath: null,
  episodeId: 11,
  season: 1,
  number: 1,
  episodeName: "Pilot",
  watchedAt: "2026-09-12T20:00:00.000Z",
  precision: "exact",
  source: "manual",
  rewatchNo: 1,
  rating: null,
  reaction: null,
  ...over,
});

let page: Record<string, unknown> = {};
const requests: string[] = [];
const patches: unknown[] = [];
const deletes: unknown[] = [];
const restores: unknown[] = [];

const base = () => ({
  items: [
    row({
      id: "e3",
      eventIds: ["e3"],
      kind: "movie",
      title: "Northbound",
      titleKey: "movie:7",
      episodeId: null,
      season: null,
      number: null,
      watchedAt: "2026-10-01T20:00:00.000Z",
      rating: 3.5,
    }),
    row({
      id: "e2",
      eventIds: ["e2"],
      number: 2,
      watchedAt: "2026-09-12T20:00:00.000Z",
      reaction: "loved",
    }),
    row({
      id: "e1",
      eventIds: ["e1", "e1b"],
      number: 1,
      watchedAt: "2026-09-05T20:00:00.000Z",
      rewatchNo: 2,
    }),
    row({ id: "e4", eventIds: ["e4"], number: 3, watchedAt: null, precision: "unknown" }),
  ],
  months: [
    { month: "2026-10", episodes: 0, films: 1 },
    { month: "2026-09", episodes: 2, films: 0 },
  ],
  unknownDate: { episodes: 1, films: 0 },
  sources: ["manual"],
  nextCursor: null,
});

const server = setupServer(
  http.get("*/api/v1/me/preferences", () =>
    HttpResponse.json({
      spoilerShield: true,
      country: null,
      timezone: "UTC",
      stoppedAfterMonths: 6,
    }),
  ),
  http.get("*/api/v1/diary", ({ request }) => {
    requests.push(new URL(request.url).search);
    return HttpResponse.json(page);
  }),
  http.patch("*/api/v1/events", async ({ request }) => {
    const body = (await request.json()) as { ids: string[] };
    patches.push(body);
    return HttpResponse.json({ updated: body.ids });
  }),
  http.post("*/api/v1/events/restore", async ({ request }) => {
    const body = (await request.json()) as { ids: string[] };
    restores.push(body);
    return HttpResponse.json({ restored: body.ids });
  }),
  http.delete("*/api/v1/events", async ({ request }) => {
    const body = (await request.json()) as { ids: string[] };
    deletes.push(body);
    return HttpResponse.json({ deleted: body.ids });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
/** From a tablet up, where the whole row fits; "on a phone" below turns it off. */
beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width"),
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  server.resetHandlers();
  page = base();
  requests.length = 0;
  patches.length = 0;
  deletes.length = 0;
  restores.length = 0;
});
afterAll(() => server.close());

function renderDiary(kind: "all" | "movie" | "tv" = "all") {
  page = page.items ? page : base();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  registerMutationDefaults(client);
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <DiaryView kind={kind} />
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

describe("the diary", () => {
  test("months with their summary, viewings with date, rating and reaction", async () => {
    page = base();
    renderDiary();
    expect(await screen.findByRole("heading", { name: /October 2026/ })).toBeInTheDocument();
    expect(screen.getByText("1 film")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /September 2026/ })).toBeInTheDocument();
    expect(screen.getByText("2 episodes")).toBeInTheDocument();
    expect(screen.getByText(/3\.5/)).toBeInTheDocument();
    expect(screen.getByText("Rewatch")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Loved it" })).toBeInTheDocument();
  });

  test("viewings without a date are counted apart, with a word of explanation", async () => {
    page = base();
    renderDiary();
    const heading = await screen.findByRole("heading", { name: /Date unknown/ });
    expect(heading).toHaveTextContent("1");
    expect(screen.getByText(/count in the totals but not in a month/i)).toBeInTheDocument();
  });

  test("the episode name stays out of the diary rows (spoiler shield)", async () => {
    page = base();
    renderDiary();
    await screen.findByRole("heading", { name: /September 2026/ });
    expect(screen.queryByText("Pilot")).toBeNull();
  });

  test("the kind from the Library filter goes to the server, and so does the source", async () => {
    page = { ...base(), sources: ["manual", "jellyfin"] };
    renderDiary("movie");
    const source = await screen.findByLabelText("Source");
    expect(requests[0]).toContain("kind=movie");
    const user = userEvent.setup();
    await user.selectOptions(source, "jellyfin");
    await waitFor(() => expect(requests.some((q) => q.includes("source=jellyfin"))).toBe(true));
  });

  test("with one source there is nothing to filter", async () => {
    page = base();
    renderDiary();
    await screen.findByRole("heading", { name: /September 2026/ });
    expect(screen.queryByLabelText("Source")).toBeNull();
  });

  test("poster grid or list", async () => {
    page = base();
    renderDiary();
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: /September 2026/ });
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    expect(screen.getByRole("radio", { name: "Grid" })).toBeChecked();
    expect(screen.getAllByRole("button", { name: /Northbound/ }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("radio", { name: "List" }));
    expect(screen.getByRole("radio", { name: "List" })).toBeChecked();
  });

  test("a viewing opens its rating, reaction and review", async () => {
    page = base();
    renderDiary();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Northbound/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("slider", { name: "Rating" })).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open the title page" })).toBeInTheDocument();
  });

  test("nothing watched yet", async () => {
    page = {
      items: [],
      months: [],
      unknownDate: { episodes: 0, films: 0 },
      sources: [],
      nextCursor: null,
    };
    renderDiary();
    expect(await screen.findByRole("heading", { name: "Nothing watched yet" })).toBeInTheDocument();
  });

  test("each day on the left: its number and weekday", async () => {
    page = base();
    renderDiary();
    const day = await screen.findByRole("list", { name: formatDate("2026-09-12") });
    expect(day).toHaveTextContent("The Lantern Keepers");
    expect(screen.getAllByText("12").length).toBeGreaterThan(0);
  });

  test("episodes of one series on one day fold into a binge that opens", async () => {
    page = {
      ...base(),
      items: [1, 2, 3].map((n) =>
        row({ id: `b${n}`, eventIds: [`b${n}`], number: n, watchedAt: "2026-09-20T20:00:00.000Z" }),
      ),
    };
    renderDiary();
    const user = userEvent.setup();
    const binge = await screen.findByRole("button", { name: /S1E1–E3/ });
    expect(binge).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/^S1E2/)).toBeNull();
    await user.click(binge);
    expect(binge).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("button", { name: /The Lantern Keepers/ })).toHaveLength(4);
  });

  test("selecting a binge selects all its viewings", async () => {
    page = {
      ...base(),
      items: [1, 2].map((n) =>
        row({ id: `b${n}`, eventIds: [`b${n}`], number: n, watchedAt: "2026-09-20T20:00:00.000Z" }),
      ),
    };
    renderDiary();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: /S1E1–E2/ }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  test("in the grid, rating, rewatch and reaction sit on the poster", async () => {
    page = base();
    renderDiary();
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: /September 2026/ });
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    expect(screen.getByText("★ 3.5")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Rewatch" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Loved it" })).toBeInTheDocument();
  });

  test("more can be loaded", async () => {
    page = { ...base(), nextCursor: "abc" };
    renderDiary();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    await waitFor(() => expect(requests.some((q) => q.includes("cursor=abc"))).toBe(true));
  });
});

describe("selecting viewings", () => {
  async function selectTwo() {
    page = base();
    renderDiary();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: /S1E2/ }));
    await user.click(screen.getByRole("checkbox", { name: /S1E1/ }));
    return user;
  }

  test("a new day for the selected ones, with every event folded into them", async () => {
    const user = await selectTwo();
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Change date" }));
    const sheet = await screen.findByRole("dialog");
    await user.clear(within(sheet).getByLabelText("Date watched"));
    await user.type(within(sheet).getByLabelText("Date watched"), "2026-08-15");
    await user.click(within(sheet).getByRole("button", { name: "Set date" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({
      ids: ["e2", "e1", "e1b"],
      watchedAt: "2026-08-15T12:00:00.000Z",
      precision: "day",
    });
  });

  test("I do not remember: the date goes, the viewing stays", async () => {
    const user = await selectTwo();
    await user.click(screen.getByRole("button", { name: "Change date" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "I don't remember" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ watchedAt: null, precision: "unknown" });
  });

  test("a date in the future is not accepted", async () => {
    const user = await selectTwo();
    await user.click(screen.getByRole("button", { name: "Change date" }));
    const sheet = await screen.findByRole("dialog");
    await user.clear(within(sheet).getByLabelText("Date watched"));
    await user.type(within(sheet).getByLabelText("Date watched"), "2999-01-01");
    expect(within(sheet).getByRole("button", { name: "Set date" })).toBeDisabled();
  });

  test("deleting needs no second step: Undo brings the viewings back", async () => {
    const user = await selectTwo();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deletes).toHaveLength(1));
    expect(deletes[0]).toEqual({ ids: ["e2", "e1", "e1b"] });
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(restores).toEqual([{ ids: ["e2", "e1", "e1b"] }]));
  });

  test("cancelling leaves everything as it was", async () => {
    const user = await selectTwo();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("2 selected")).toBeNull();
    expect(patches).toEqual([]);
    expect(deletes).toEqual([]);
  });
});

describe("the diary on a phone", () => {
  test("one row: the layout and the source are behind Filters, Select beside the month", async () => {
    vi.unstubAllGlobals();
    page = { ...base(), sources: ["manual", "jellyfin"] };
    const user = userEvent.setup();
    renderDiary();
    await screen.findByRole("button", { name: "Filters" });
    expect(screen.queryByRole("radio", { name: "Grid" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Filters" }));
    await user.selectOptions(await screen.findByLabelText("Source"), "jellyfin");
    expect(screen.getByRole("radio", { name: "Grid" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    // What is on stands under the row; Select is beside the month, not in the sheet.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: /^Remove filter:/ })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Select" }));
    expect(
      await screen.findAllByRole("checkbox", { name: /The Lantern Keepers/ }),
    ).not.toHaveLength(0);
  });
});
