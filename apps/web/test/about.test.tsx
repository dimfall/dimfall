import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { About } from "../src/features/about/About.tsx";
import { SupportAndAbout } from "../src/features/about/SupportAndAbout.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

let supportUrl: string | null = null;
const server = setupServer(
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ name: "Dimfall", version: "1.2.3", mode: "public", supportUrl }),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  supportUrl = null;
});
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

describe("About", () => {
  test("shows the version and the notices the data providers require", async () => {
    renderPage(<About />);
    expect(await screen.findByText("Version 1.2.3")).toBeInTheDocument();
    expect(
      screen.getByText("This product uses the TMDB API but is not endorsed or certified by TMDB."),
    ).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "TMDB" })).toHaveAttribute("src", "/tmdb-logo.svg");
    expect(screen.getByText(/provided by JustWatch/)).toBeInTheDocument();
    expect(screen.getByText(/no analytics/i)).toBeInTheDocument();
  });

  test("no support entry when the server has no link", async () => {
    renderPage(<About />);
    await screen.findByText("Version 1.2.3");
    expect(screen.queryByRole("link", { name: "Buy me a coffee" })).toBeNull();
  });

  test("the support entry is a plain link that opens elsewhere", async () => {
    supportUrl = "https://buymeacoffee.com/example";
    renderPage(<About />);
    const link = await screen.findByRole("link", { name: "Buy me a coffee" });
    expect(link).toHaveAttribute("href", "https://buymeacoffee.com/example");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });
});

describe("on the profile page", () => {
  test("links to About, and to support when there is a link", async () => {
    supportUrl = "https://buymeacoffee.com/example";
    renderPage(<SupportAndAbout />);
    expect(await screen.findByRole("link", { name: "Buy me a coffee" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "About Dimfall" })).toBeInTheDocument();
  });
});
