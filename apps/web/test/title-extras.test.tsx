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
import {
  Facts,
  Franchise,
  MoreLikeThis,
  Scores,
  Videos,
} from "../src/features/title/TitleExtras.tsx";
import type { TitleView } from "../src/features/tracking/types.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const item = (key: string, title: string, year: number | null) => ({
  key,
  kind: key.startsWith("tv") ? "tv" : "movie",
  title,
  year,
  overview: "",
  posterPath: null,
  voteAverage: 7,
});

const film = {
  key: "movie:7001",
  kind: "movie",
  title: "Noordwaarts",
  originalTitle: "Northbound",
  overview: "",
  tagline: "",
  year: 2019,
  firstDate: "2019-05-01",
  lastAirDate: null,
  nextEpisodeAirDate: null,
  state: "released",
  genres: [],
  runtime: 112,
  posterPath: null,
  backdropPath: null,
  voteAverage: 7.2,
  imdbId: "tt7000001",
  collectionId: 55,
  cast: [],
  originalLanguage: "ko",
  ratings: null,
  extras: {
    directors: ["Cleo Dahl"],
    writers: ["Dirk Ems"],
    creators: [],
    companies: ["North Films"],
    networks: [],
    trailer: { key: "official123", name: "Official Trailer" },
  },
  providers: [],
  attribution: { justwatch: true },
  seasons: [],
} as unknown as TitleView;

const server = setupServer(
  http.get("*/api/v1/titles/:key/recommendations", () =>
    HttpResponse.json({ items: [item("movie:7101", "Southbound", 2021)] }),
  ),
  http.get("*/api/v1/collections/55", () =>
    HttpResponse.json({
      id: 55,
      name: "The Bound Collection",
      overview: "",
      posterPath: null,
      parts: [
        item("movie:7001", "Northbound", 2019),
        item("movie:7002", "Northbound II", 2023),
        item("movie:7003", "Westbound", null),
      ],
    }),
  ),
  http.get("*/api/v1/library/titles", () =>
    HttpResponse.json({
      items: [
        { key: "movie:7001", status: "watched" },
        { key: "movie:7002", status: "want" },
      ],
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

describe("details", () => {
  test("who made it and the plain facts, with the language written out", async () => {
    renderPage(<Facts view={film} />);
    const facts = await screen.findByRole("region", { name: "Details" });
    expect(facts).toHaveTextContent("Directed byCleo Dahl");
    expect(facts).toHaveTextContent("Written byDirk Ems");
    expect(facts).toHaveTextContent("StudioNorth Films");
    expect(facts).toHaveTextContent("Original languageKorean");
    expect(facts).toHaveTextContent("Original titleNorthbound");
    expect(screen.getByRole("link", { name: /On IMDb/ })).toHaveAttribute(
      "href",
      "https://www.imdb.com/title/tt7000001/",
    );
  });

  test("before the catalog has the extras, the plain facts still show", async () => {
    renderPage(<Facts view={{ ...film, extras: null }} />);
    const facts = await screen.findByRole("region", { name: "Details" });
    expect(facts).toHaveTextContent("Runtime");
    expect(facts).not.toHaveTextContent("Directed by");
  });
});

describe("the videos", () => {
  test("is a link to YouTube that opens elsewhere, never an embed", async () => {
    const { container } = renderPage(<Videos view={film} />);
    const link = await screen.findByRole("link", { name: /trailer/i });
    expect(link).toHaveAttribute("href", "https://www.youtube.com/watch?v=official123");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(container.querySelector("iframe")).toBeNull();
  });

  test("the trailer comes first, then teasers and clips with their kind", async () => {
    const withVideos = {
      ...film,
      extras: {
        ...(film.extras as NonNullable<TitleView["extras"]>),
        videos: [
          { key: "official123", name: "Official Trailer", type: "Trailer" },
          { key: "teaser12345", name: "Teaser", type: "Teaser" },
          { key: "clipabc1234", name: "A clip", type: "Clip" },
        ],
      },
    } as TitleView;
    renderPage(<Videos view={withVideos} />);
    const region = await screen.findByRole("region", { name: "Videos" });
    const links = within(region).getAllByRole("link");
    expect(links[0]).toHaveAttribute("href", "https://www.youtube.com/watch?v=official123");
    expect(links[1]).toHaveTextContent("TeaserTeaser");
    expect(links[2]).toHaveAttribute("href", "https://www.youtube.com/watch?v=clipabc1234");
    expect(links[2]).toHaveTextContent("Clip");
  });

  test("the section folds away and opens again", async () => {
    const user = userEvent.setup();
    renderPage(<Videos view={film} />);
    const heading = await screen.findByRole("button", { name: "Videos" });
    expect(heading).toHaveAttribute("aria-expanded", "true");
    await user.click(heading);
    expect(heading).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: /trailer/i })).toBeNull();
    await user.click(heading);
    expect(await screen.findByRole("link", { name: /trailer/i })).toBeInTheDocument();
  });

  test("is left out when there is none", async () => {
    renderPage(
      <Videos
        view={{
          ...film,
          extras: { ...(film.extras as NonNullable<TitleView["extras"]>), trailer: null },
        }}
      />,
    );
    await waitFor(() => expect(screen.queryByRole("link", { name: /trailer/i })).toBeNull());
  });
});

describe("more like this and the franchise", () => {
  test("recommendations are a rail with the quick-add", async () => {
    renderPage(<MoreLikeThis view={film} />);
    const rail = await screen.findByRole("region", { name: "More like this" });
    expect(rail).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Southbound/ })).toBeInTheDocument();
  });

  test("a film series shows its films and how many I have seen", async () => {
    renderPage(<Franchise view={film} />);
    expect(await screen.findByRole("region", { name: "The Bound Collection" })).toBeInTheDocument();
    expect(await screen.findByText("1 of 3 seen")).toBeInTheDocument();
  });

  test("a series has no franchise block", async () => {
    const { container } = renderPage(<Franchise view={{ ...film, kind: "tv" }} />);
    await waitFor(() => expect(container.querySelector("section")).toBeNull());
  });
});

describe("scores", () => {
  test("each source with its own scale, and the credit to MDBList", async () => {
    renderPage(
      <Scores
        view={{
          ...film,
          ratings: [
            { source: "imdb", value: 8.1, votes: 1000 },
            { source: "tomatoes", value: 97, votes: 100 },
            { source: "metacritic", value: 87, votes: 20 },
            { source: "letterboxd", value: 4.1, votes: 900 },
          ],
        }}
      />,
    );
    expect(await screen.findByLabelText("IMDb: 8.1/10")).toBeInTheDocument();
    expect(screen.getByLabelText("Rotten Tomatoes: 97%")).toBeInTheDocument();
    expect(screen.getByLabelText("Metacritic: 87")).toBeInTheDocument();
    expect(screen.getByLabelText("Letterboxd: 4.1/5")).toBeInTheDocument();
    expect(screen.getByText("Scores via MDBList.")).toBeInTheDocument();
  });

  test("without MDBList scores, TMDB's own score is shown", async () => {
    renderPage(<Scores view={film} />);
    expect(await screen.findByLabelText("TMDB: 7.2/10")).toBeInTheDocument();
    expect(screen.queryByText("Scores via MDBList.")).toBeNull();
  });
});
