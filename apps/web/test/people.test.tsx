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
import { SearchResults } from "../src/features/browse/SearchBox.tsx";
import { PersonPage } from "../src/features/people/PersonPage.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const credit = (key: string, title: string, year: number | null, departments: string[]) => ({
  key,
  kind: key.startsWith("tv") ? "tv" : "movie",
  title,
  year,
  date: year ? `${year}-01-01` : null,
  posterPath: null,
  voteAverage: 7,
  roles: [],
  departments,
  episodes: null,
});

const ada = {
  id: 1,
  name: "Ada Vos",
  biography: "An actor and director from Ghent.",
  birthday: "1980-02-03",
  deathday: null,
  placeOfBirth: "Ghent, Belgium",
  profilePath: "/ada.jpg",
  knownFor: "Acting",
  imdbId: "nm0000001",
  knownForTitles: [credit("tv:9001", "The Lantern Keepers", 2021, ["Acting"])],
  credits: [
    credit("tv:9001", "The Lantern Keepers", 2021, ["Acting"]),
    credit("movie:7001", "Northbound", 2019, ["Acting", "Directing"]),
    credit("movie:7002", "Southbound", 2015, ["Directing"]),
  ],
};

const server = setupServer(
  http.get("*/api/v1/people/1", () => HttpResponse.json(ada)),
  http.get("*/api/v1/people/2", () =>
    HttpResponse.json(
      { type: "x", title: "no", status: 404, code: "person_not_found" },
      { status: 404, headers: { "content-type": "application/problem+json" } },
    ),
  ),
  http.get("*/api/v1/library/titles", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/search", () =>
    HttpResponse.json({
      items: [],
      people: [{ id: 1, name: "Ada Vos", profilePath: null, knownFor: "Acting" }],
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPage(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

describe("a person's page", () => {
  test("name, the facts, the biography and what they are known for", async () => {
    renderPage(<PersonPage id={1} />);
    expect(await screen.findByRole("heading", { name: "Ada Vos" })).toBeInTheDocument();
    expect(screen.getByText("Known for Acting")).toBeInTheDocument();
    expect(screen.getByText(/^Born .*\(age \d+\)$/)).toBeInTheDocument();
    expect(screen.getByText("Ghent, Belgium")).toBeInTheDocument();
    expect(screen.getByText(/actor and director from Ghent/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Known for" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /On IMDb/ })).toHaveAttribute(
      "href",
      "https://www.imdb.com/name/nm0000001/",
    );
  });

  test("everything they made, filtered by kind and by acting or behind the camera", async () => {
    const user = userEvent.setup();
    renderPage(<PersonPage id={1} />);
    const all = await screen.findByRole("region", { name: /Everything/ });
    const titles = () =>
      within(all)
        .getAllByRole("link")
        .map((l) => l.textContent ?? "");
    expect(titles()).toHaveLength(3);
    await user.click(within(all).getByRole("radio", { name: "Films" }));
    expect(titles().join()).not.toMatch(/Lantern/);
    await user.click(within(all).getByRole("radio", { name: "All" }));
    await user.click(within(all).getByRole("radio", { name: "Behind the camera" }));
    await waitFor(() => expect(titles()).toHaveLength(2));
    expect(titles().join()).toMatch(/Southbound/);
  });

  test("what I have seen of theirs: a count with a bar, a badge on the poster, and their role", async () => {
    server.use(
      http.get("*/api/v1/people/1", () =>
        HttpResponse.json({
          ...ada,
          credits: [
            {
              ...credit("tv:9001", "The Lantern Keepers", 2021, ["Acting"]),
              roles: ["Wren"],
              episodes: 16,
            },
            { ...credit("movie:7001", "Northbound", 2019, ["Acting"]), roles: ["Mira"] },
            credit("movie:7002", "Southbound", 2015, ["Directing"]),
          ],
        }),
      ),
      http.get("*/api/v1/library/titles", () =>
        HttpResponse.json({
          items: [
            {
              key: "tv:9001",
              kind: "tv",
              title: "The Lantern Keepers",
              posterPath: null,
              status: "watching",
              watchedCount: 3,
            },
          ],
        }),
      ),
    );
    renderPage(<PersonPage id={1} />);
    expect(await screen.findByText("You've seen 1 of 3")).toBeInTheDocument();
    const all = screen.getByRole("region", { name: /Everything/ });
    const lantern = within(all).getByRole("link", { name: /The Lantern Keepers/ });
    expect(lantern).toHaveTextContent("Seen");
    expect(lantern).toHaveTextContent("2021 · Wren · 16 episodes");
    expect(within(all).getByRole("link", { name: /Northbound/ })).not.toHaveTextContent("Seen");
  });

  test("an unknown person says so", async () => {
    renderPage(<PersonPage id={2} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be found/);
  });
});

describe("search", () => {
  test("people whose name matched link to their page", async () => {
    renderPage(<SearchResults query="ada" />);
    const people = await screen.findByRole("region", { name: "People" });
    expect(within(people).getByRole("link", { name: /Ada Vos/ })).toHaveAttribute(
      "href",
      "/person/1",
    );
  });
});
