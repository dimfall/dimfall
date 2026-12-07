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
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { PersonPage } from "../src/features/people/PersonPage.tsx";
import { Following, Showcase } from "../src/features/profile/Showcase.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const item = (key: string, title: string) => ({
  key,
  kind: key.startsWith("tv") ? "tv" : "movie",
  title,
  year: 2020,
  posterPath: null,
  status: key.startsWith("tv") ? "watching" : "watched",
  watchedCount: 1,
  airedCount: 1,
  totalCount: 1,
  lastViewingAt: null,
  addedAt: "2026-01-01T00:00:00.000Z",
});

let showcase = { movies: [] as string[], series: [] as string[] };
const saved: unknown[] = [];
let following = false;

const prefs = () => ({
  spoilerShield: true,
  country: null,
  timezone: null,
  stoppedAfterMonths: 6,
  services: [],
  onboarded: true,
  findableByEmail: false,
  hasSwitchPin: false,
  showcase,
});

const server = setupServer(
  http.get("*/api/v1/me/preferences", () => HttpResponse.json(prefs())),
  http.patch("*/api/v1/me/preferences", async ({ request }) => {
    const body = (await request.json()) as { showcase: typeof showcase };
    saved.push(body);
    showcase = body.showcase;
    return HttpResponse.json(prefs());
  }),
  http.get("*/api/v1/library/titles", () =>
    HttpResponse.json({
      items: [
        item("movie:1", "Northbound"),
        item("movie:2", "Second Film"),
        item("tv:3", "The Lantern Keepers"),
      ],
    }),
  ),
  http.get("*/api/v1/me/following", () =>
    HttpResponse.json({
      people: following
        ? [{ id: 1, name: "Ada Vos", profilePath: null, followedAt: "2026-01-01T00:00:00.000Z" }]
        : [],
    }),
  ),
  http.get("*/api/v1/people/1/follow", () => HttpResponse.json({ following })),
  http.put("*/api/v1/people/1/follow", () => {
    following = true;
    return HttpResponse.json({ people: [] });
  }),
  http.get("*/api/v1/people/1", () =>
    HttpResponse.json({
      id: 1,
      name: "Ada Vos",
      biography: "",
      birthday: null,
      deathday: null,
      placeOfBirth: null,
      profilePath: null,
      knownFor: "Acting",
      imdbId: null,
      knownForTitles: [],
      credits: [],
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  showcase = { movies: [], series: [] };
  saved.length = 0;
  following = false;
});
afterAll(() => server.close());

function renderPage(page: React.ReactNode) {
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
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

describe("the showcase", () => {
  test("empty, it invites picking; picks are made from what I watched, in order, and saved", async () => {
    const user = userEvent.setup();
    renderPage(<Showcase />);
    await user.click(await screen.findByRole("button", { name: "Pick favourites" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "Second Film" }));
    await user.click(within(sheet).getByRole("button", { name: "Northbound" }));
    expect(within(sheet).getByRole("button", { name: "Second Film" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(sheet).getByRole("radio", { name: /Series/ }));
    await user.click(within(sheet).getByRole("button", { name: "The Lantern Keepers" }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(saved).toEqual([{ showcase: { movies: ["movie:2", "movie:1"], series: ["tv:3"] } }]),
    );
    expect(await screen.findByRole("button", { name: "Edit favourites" })).toBeInTheDocument();
  });
});

describe("following people", () => {
  test("follow from the person page; they then show on my profile", async () => {
    const user = userEvent.setup();
    renderPage(
      <>
        <PersonPage id={1} />
        <Following />
      </>,
    );
    const button = await screen.findByRole("button", { name: "Follow" });
    expect(screen.queryByRole("region", { name: "People you follow" })).toBeNull();
    await user.click(button);
    expect(await screen.findByRole("button", { name: "Following" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const list = await screen.findByRole("region", { name: "People you follow" });
    expect(within(list).getByRole("link", { name: "Ada Vos" })).toBeInTheDocument();
  });
});
