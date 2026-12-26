import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { LibraryPage } from "../src/features/library/LibraryPage.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const sent: { path: string; ids: string[]; events?: { episodeId: number | null }[] }[] = [];

const libraryItem = (key: string, title: string, over: Record<string, unknown> = {}) => ({
  key,
  kind: "tv",
  title,
  year: 2021,
  posterPath: null,
  status: "watching",
  watchedCount: 0,
  airedCount: 3,
  totalCount: 3,
  lastViewingAt: null,
  addedAt: "2026-10-01T00:00:00.000Z",
  ...over,
});
let items = [] as ReturnType<typeof libraryItem>[];
/** Aired episodes per series. */
let episodes = 3;

const view = (key: string) => ({
  key,
  kind: key.startsWith("movie") ? "movie" : "tv",
  title: items.find((i) => i.key === key)?.title ?? key,
  year: 2021,
  firstDate: "2021-01-01",
  voteAverage: 8.4,
  posterPath: null,
  backdropPath: null,
  seasons: key.startsWith("movie")
    ? []
    : [
        {
          number: 1,
          episodes: Array.from({ length: episodes }, (_, n) => ({
            id: Number(key.split(":")[1]) * 100 + n,
            number: n + 1,
            name: `Part ${n + 1}`,
            airDate: "2021-01-01",
          })),
        },
      ],
});
const state = (key: string) => ({
  titleKey: key,
  status: items.find((i) => i.key === key)?.status ?? null,
  manualStatus: null,
  includeSpecials: false,
  items: {},
  opinions: {},
});

const server = setupServer(
  http.get("*/api/v1/library/titles", () => HttpResponse.json({ items })),
  http.get("*/api/v1/library/titles/:key", ({ params }) =>
    HttpResponse.json(state(decodeURIComponent(String(params.key)))),
  ),
  http.get("*/api/v1/titles/:key", ({ params }) =>
    HttpResponse.json(view(decodeURIComponent(String(params.key)))),
  ),
  http.get("*/api/v1/me/preferences", () =>
    HttpResponse.json({ spoilerShield: true, country: null, timezone: "UTC" }),
  ),
  http.get("*/api/v1/lists", () =>
    HttpResponse.json({ items: [{ id: "l1", name: "Rainy Sundays", count: 1, role: "owner" }] }),
  ),
  http.get("*/api/v1/lists/:id", () =>
    HttpResponse.json({ id: "l1", name: "Rainy Sundays", items: [{ key: "tv:2" }] }),
  ),
  http.post("*/api/v1/events", async ({ request }) => {
    const body = (await request.json()) as { events: { id: string; episodeId: number | null }[] };
    sent.push({ path: "add", ids: body.events.map((e) => e.id), events: body.events });
    return HttpResponse.json({ created: [], existing: [], rejected: [] });
  }),
  http.delete("*/api/v1/events", async ({ request }) => {
    sent.push({ path: "delete", ids: ((await request.json()) as { ids: string[] }).ids });
    return HttpResponse.json({ deleted: [] });
  }),
);

/** The screen as wide as asked: the media queries answer for that width. */
function width(px: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: px >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? Number.POSITIVE_INFINITY),
    addEventListener() {},
    removeEventListener() {},
  }));
}

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  localStorage.clear();
  episodes = 3;
  items = [
    libraryItem("tv:1", "Alpha"),
    libraryItem("tv:2", "Bravo"),
    libraryItem("tv:3", "Charlie", { status: "paused" }),
    libraryItem("movie:4", "Delta", {
      kind: "movie",
      status: "want",
      airedCount: 1,
      totalCount: 1,
    }),
  ];
  width(1280);
});
afterEach(() => {
  server.resetHandlers();
  sent.length = 0;
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

function renderLibrary(at = "/library") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  registerMutationDefaults(client);
  const root = createRootRoute();
  const library = createRoute({
    getParentRoute: () => root,
    path: "/library",
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <LibraryPage />
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  const title = createRoute({
    getParentRoute: () => root,
    path: "/title/$key",
    component: () => <p>title page</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([library, title]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

const row = (name: string) => screen.getByRole("row", { name });
const found = () => screen.findByRole("row", { name: "Alpha" });
const search = (router: ReturnType<typeof renderLibrary>) =>
  router.state.location.search as Record<string, string>;

describe("Library on a desktop", () => {
  test("filters sit in a column with counts, and are part of the address", async () => {
    const user = userEvent.setup();
    const router = renderLibrary();
    await found();
    const filters = screen.getByRole("navigation", { name: "Filters" });
    expect(within(filters).getByRole("button", { name: "All 4" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // A status without titles is not offered.
    expect(within(filters).queryByRole("button", { name: /^Stopped/ })).toBeNull();
    await user.click(within(filters).getByRole("button", { name: "Films 1" }));
    await waitFor(() => expect(screen.queryByRole("row", { name: "Alpha" })).toBeNull());
    expect(search(router).type).toBe("movie");
    await user.click(within(filters).getByRole("button", { name: "Films and series 4" }));
    await user.click(await within(filters).findByRole("button", { name: "Rainy Sundays 1" }));
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(1));
    expect(search(router).list).toBe("l1");
    expect(row("Bravo")).toBeInTheDocument();
  });

  test("a click opens the panel, Back closes it, a second click opens the title page", async () => {
    const user = userEvent.setup();
    const router = renderLibrary();
    await user.click(await found());
    const panel = await screen.findByRole("region", { name: "Details of Alpha" });
    expect(search(router).open).toBe("tv:1");
    expect(await within(panel).findByText("2021 · 8.4 on TMDB")).toBeInTheDocument();
    expect(within(panel).getAllByRole("button", { name: /^Mark S1E\d as watched$/ })).toHaveLength(
      4,
    );
    router.history.back();
    await waitFor(() => expect(screen.queryByRole("region", { name: /^Details of/ })).toBeNull());
    await user.click(row("Alpha"));
    await screen.findByRole("region", { name: "Details of Alpha" });
    await user.click(row("Alpha"));
    expect(await screen.findByText("title page")).toBeInTheDocument();
  });

  test("a plain click on the title itself shows the panel, or selects while selecting", async () => {
    const user = userEvent.setup();
    const router = renderLibrary();
    await found();
    await user.click(screen.getByRole("link", { name: "Alpha" }));
    await screen.findByRole("region", { name: "Details of Alpha" });
    expect(router.state.location.pathname).toBe("/library");
    await user.click(within(row("Alpha")).getByRole("checkbox"));
    await user.click(screen.getByRole("link", { name: "Bravo" }));
    expect(row("Bravo")).toHaveAttribute("aria-selected", "true");
    expect(router.state.location.pathname).toBe("/library");
  });

  test("Ctrl-click on the title is left to the browser", async () => {
    const router = renderLibrary();
    await found();
    const link = screen.getByRole("link", { name: "Alpha" });
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(search(router).open).toBeUndefined();
    expect(row("Alpha")).toHaveAttribute("aria-selected", "false");
  });

  test("the keys walk the list, select, and Escape lets go and closes", async () => {
    const user = userEvent.setup();
    const router = renderLibrary();
    (await found()).focus();
    await user.keyboard("{ArrowDown}");
    expect(row("Bravo")).toHaveFocus();
    await screen.findByRole("region", { name: "Details of Bravo" });
    await user.keyboard("x");
    expect(row("Bravo")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("1 selected", { selector: "p" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(row("Bravo")).toHaveAttribute("aria-selected", "false");
    // From inside the panel: it closes and the focus goes back to the row.
    screen.getByRole("button", { name: "Close the details" }).focus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(search(router).open).toBeUndefined());
    await waitFor(() => expect(row("Bravo")).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(await screen.findByText("title page")).toBeInTheDocument();
  });

  test("M marks the next episode of the row", async () => {
    const user = userEvent.setup();
    renderLibrary();
    (await found()).focus();
    await user.keyboard("m");
    expect(await screen.findByText("Marked S1E1 of Alpha as watched")).toBeInTheDocument();
    expect(sent[0]?.events).toMatchObject([{ episodeId: 100 }]);
  });

  test("Shift selects a range, the button counts, and one Undo takes all of it back", async () => {
    const user = userEvent.setup();
    renderLibrary();
    await user.click(within(await found()).getByRole("checkbox", { name: "Select Alpha" }));
    await user.keyboard("{Shift>}");
    await user.click(row("Charlie"));
    await user.keyboard("{/Shift}");
    expect(screen.getAllByRole("row", { selected: true })).toHaveLength(4);
    // Three series of three episodes and one film.
    const button = await screen.findByRole("button", {
      name: "Mark 9 episodes and 1 film as watched",
    });
    await user.click(button);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.ids).toHaveLength(10);
    expect(screen.queryByRole("toolbar")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ path: "delete", ids: sent[0]?.ids });
  });

  test("above 20 it asks first", async () => {
    episodes = 25;
    items = [libraryItem("tv:1", "Alpha", { airedCount: 25, totalCount: 25 })];
    const user = userEvent.setup();
    renderLibrary();
    await user.click(within(await found()).getByRole("checkbox"));
    await user.click(await screen.findByRole("button", { name: "Mark 25 episodes as watched" }));
    expect(
      await screen.findByRole("heading", { name: "Mark 25 episodes as watched?" }),
    ).toBeInTheDocument();
    expect(sent).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Mark as watched" }));
    await waitFor(() => expect(sent[0]?.ids).toHaveLength(25));
  });

  test("marked offline, one Undo still takes back every event", async () => {
    const user = userEvent.setup();
    renderLibrary();
    await user.click(within(await found()).getByRole("checkbox"));
    // Looked up while online, then the connection goes.
    await screen.findByRole("button", { name: "Mark 3 episodes as watched" });
    onlineManager.setOnline(false);
    await user.click(await screen.findByRole("button", { name: "Mark 3 episodes as watched" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(sent).toHaveLength(0);
    onlineManager.setOnline(true);
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(["add", "delete"]));
    expect(sent[1]?.ids).toEqual(sent[0]?.ids);
    expect(sent[0]?.ids).toHaveLength(3);
  });

  test("the status of the selection changes, with Undo", async () => {
    const changes: unknown[] = [];
    server.use(
      http.patch("*/api/v1/library/titles/:key", async ({ request, params }) => {
        changes.push([decodeURIComponent(String(params.key)), await request.json()]);
        return HttpResponse.json(state("tv:1"));
      }),
    );
    const user = userEvent.setup();
    renderLibrary();
    await user.click(within(await found()).getByRole("checkbox"));
    await user.click(await screen.findByRole("button", { name: "Status" }));
    await user.click(await screen.findByRole("button", { name: "Pause (1)" }));
    await waitFor(() => expect(changes).toEqual([["tv:1", { status: "paused" }]]));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(changes.at(-1)).toEqual(["tv:1", { status: null }]));
  });

  test("the selection goes on a list, and Undo takes off only what was added", async () => {
    const calls: string[] = [];
    server.use(
      http.post("*/api/v1/lists/:id/items", async ({ request }) => {
        calls.push(`add ${((await request.json()) as { titleKey: string }).titleKey}`);
        return HttpResponse.json({ items: [] });
      }),
      http.delete("*/api/v1/lists/:id/items/:key", ({ params }) => {
        calls.push(`remove ${decodeURIComponent(String(params.key))}`);
        return HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    renderLibrary();
    await user.click(within(await found()).getByRole("checkbox"));
    await user.click(within(row("Bravo")).getByRole("checkbox"));
    await user.click(await screen.findByRole("button", { name: "Add to a list" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "Rainy Sundays" }));
    // Bravo is on it already.
    expect(await screen.findByText("Added 1 title to Rainy Sundays")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls).toEqual(["add tv:1", "remove tv:1"]));
  });

  test("a long press selects on touch", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderLibrary();
      const alpha = await found();
      fireEvent.pointerDown(alpha, { pointerType: "touch" });
      await vi.advanceTimersByTimeAsync(500);
      fireEvent.pointerUp(alpha, { pointerType: "touch" });
      fireEvent.click(alpha);
      await waitFor(() => expect(alpha).toHaveAttribute("aria-selected", "true"));
    } finally {
      vi.useRealTimers();
    }
  });

  test("right-click opens a menu, but the title keeps the browser's own", async () => {
    const user = userEvent.setup();
    renderLibrary();
    await found();
    expect(fireEvent.contextMenu(screen.getByRole("link", { name: "Alpha" }))).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(fireEvent.contextMenu(row("Alpha"))).toBe(false);
    const menu = await screen.findByRole("menu", { name: "Alpha" });
    const names = within(menu)
      .getAllByRole("menuitem")
      .map((i) => i.textContent);
    expect(names).toEqual([
      "Mark the next episodeM",
      "Pick a date",
      "Add to a list",
      "SelectX",
      "Open the full pageEnter",
    ]);
    await user.click(within(menu).getByRole("menuitem", { name: /^Select/ }));
    await waitFor(() => expect(row("Alpha")).toHaveAttribute("aria-selected", "true"));
  });

  test("Shift+F10 opens the menu and it marks the next episode", async () => {
    const user = userEvent.setup();
    renderLibrary();
    await found();
    row("Bravo").focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await screen.findByRole("menu", { name: "Bravo" });
    await user.click(within(menu).getByRole("menuitem", { name: /^Mark/ }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.events?.map((e) => e.episodeId)).toEqual([200]);
  });

  test("beside the panel below 1280 px the filters move behind a button", async () => {
    width(1024);
    const user = userEvent.setup();
    renderLibrary();
    await found();
    expect(screen.getByRole("navigation", { name: "Filters" })).toBeInTheDocument();
    await user.click(row("Alpha"));
    await screen.findByRole("region", { name: "Details of Alpha" });
    expect(screen.queryByRole("navigation", { name: "Filters" })).toBeNull();
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    expect(row("Alpha")).not.toHaveTextContent("2021");
  });

  test("from 1280 px the filter column stays beside the panel", async () => {
    const user = userEvent.setup();
    renderLibrary();
    await found();
    await user.click(row("Alpha"));
    await screen.findByRole("region", { name: "Details of Alpha" });
    expect(screen.getByRole("navigation", { name: "Filters" })).toBeInTheDocument();
  });

  test("the panel steps aside while selecting and comes back afterwards", async () => {
    const user = userEvent.setup();
    renderLibrary();
    await found();
    await user.click(row("Alpha"));
    await screen.findByRole("region", { name: "Details of Alpha" });
    row("Alpha").focus();
    await user.keyboard("x");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Details of Alpha" })).toBeNull(),
    );
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("region", { name: "Details of Alpha" })).toBeInTheDocument();
  });

  test("the counts follow the chosen list", async () => {
    renderLibrary("/library?list=l1");
    await screen.findByRole("row", { name: "Bravo" });
    const nav = screen.getByRole("navigation", { name: "Filters" });
    await waitFor(() =>
      expect(within(nav).getAllByRole("button", { name: /^All/ })[0]).toHaveTextContent("1"),
    );
    expect(within(nav).queryByRole("button", { name: /^Paused/ })).toBeNull();
  });

  test("on touch the checkbox only follows focus for a fine pointer", async () => {
    renderLibrary();
    await found();
    const box = within(row("Alpha")).getByRole("checkbox", { hidden: true });
    expect(box.closest("[class*='group-focus-within']")?.className).not.toMatch(
      /(^| )group-focus-within/,
    );
  });

  test("500 titles are selected as a range", async () => {
    items = Array.from({ length: 500 }, (_, n) =>
      libraryItem(`tv:${n + 1}`, `Title ${n + 1}`, { watchedCount: 3 }),
    );
    const user = userEvent.setup();
    renderLibrary();
    const first = await screen.findByRole("row", { name: "Title 1" });
    first.focus();
    await user.keyboard("x");
    await user.keyboard("{Shift>}{End}{/Shift}");
    expect(await screen.findByText("500 selected", { selector: "p" })).toBeInTheDocument();
  }, 40_000);
});

describe("Library motion", () => {
  /** How often a change of status starts a view transition when the router's default is one. */
  async function transitions(px: number) {
    width(px);
    const start = vi.fn((arg: unknown) => {
      const update = typeof arg === "function" ? arg : (arg as { update: () => void }).update;
      const done = Promise.resolve(update());
      return { finished: done, ready: done, updateCallbackDone: done, skipTransition() {} };
    });
    Object.assign(document, { startViewTransition: start });
    const user = userEvent.setup();
    const router = renderLibrary();
    await screen.findByText("Alpha");
    start.mockClear();
    router.options.defaultViewTransition = true;
    await user.click(screen.getByRole("radio", { name: "Watched" }));
    await waitFor(() => expect(router.state.location.search).toHaveProperty("view", "watched"));
    Reflect.deleteProperty(document, "startViewTransition");
    return start.mock.calls.length;
  }

  test("a phone cross-fades between Titles and Watched", async () => {
    expect(await transitions(390)).toBeGreaterThan(0);
  });

  test("from a tablet up it changes in place", async () => {
    expect(await transitions(1280)).toBe(0);
  });
});

describe("Library on an upright tablet", () => {
  test("the Filters button says how many filters are on", async () => {
    width(820);
    renderLibrary("/library?status=paused&type=tv");
    const button = await screen.findByRole("button", { name: "Filters, 2 active" });
    expect(button).toHaveTextContent("2");
  });

  test("posters, one Filters button, and selecting from the sheet", async () => {
    width(820);
    const user = userEvent.setup();
    const router = renderLibrary();
    await found();
    expect(screen.queryByRole("navigation", { name: "Filters" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Filters" }));
    const sheet = await screen.findByRole("dialog");
    await user.selectOptions(
      within(sheet).getByRole("combobox", { name: "Show status" }),
      "paused",
    );
    await waitFor(() => expect(search(router).status).toBe("paused"));
    await user.click(within(sheet).getByRole("button", { name: "Select titles" }));
    expect(await screen.findByRole("toolbar", { name: "Selected titles" })).toBeInTheDocument();
    // A click selects now, instead of opening the page.
    await user.click(row("Charlie"));
    expect(row("Charlie")).toHaveAttribute("aria-selected", "true");
  });

  test("a click opens the title page", async () => {
    width(820);
    const user = userEvent.setup();
    renderLibrary();
    await user.click(await found());
    expect(await screen.findByText("title page")).toBeInTheDocument();
  });
});
