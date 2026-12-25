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
import { ServerStatus } from "../src/features/title/ServerStatus.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const calls: { method: string; path: string; body: unknown }[] = [];
const record = async (request: Request) => {
  const text = request.method === "GET" ? "" : await request.text();
  calls.push({
    method: request.method,
    path: decodeURIComponent(new URL(request.url).pathname).replace("/api/v1", ""),
    body: text ? JSON.parse(text) : undefined,
  });
};

const series = {
  canRequest: true,
  seerr: {
    status: "partial",
    requested: true,
    seasons: [
      { number: 1, name: "Season 1", episodeCount: 8, state: "available" },
      { number: 2, name: "Season 2", episodeCount: 8, state: "requested" },
      { number: 3, name: "Season 3", episodeCount: 10, state: "none" },
      { number: 4, name: "Season 4", episodeCount: 6, state: "none" },
    ],
  },
  library: null,
};
const asked = (status: string) => ({
  canRequest: true,
  seerr: { status, requested: true, seasons: null },
  library: null,
});
const film = {
  canRequest: true,
  seerr: { status: "available", requested: true, seasons: null },
  library: null,
};

const server = setupServer(
  http.get("*/api/v1/titles/:key/server", ({ params }) =>
    HttpResponse.json(params.key === "tv:9001" ? series : film),
  ),
  http.post("*/api/v1/titles/:key/request", async ({ request }) => {
    await record(request);
    return HttpResponse.json({ asOwnAccount: true, status: series });
  }),
  http.post("*/api/v1/titles/:key/issue", async ({ request }) => {
    await record(request);
    return HttpResponse.json({ asOwnAccount: true });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  calls.length = 0;
});
afterAll(() => server.close());

function renderWith(ui: React.ReactElement) {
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

describe("Seerr on a title page", () => {
  test("a series asks which seasons; those already there or asked for cannot be picked", async () => {
    const user = userEvent.setup();
    renderWith(<ServerStatus titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Request seasons" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("checkbox", { name: /Season 1/ })).toBeDisabled();
    expect(within(sheet).getByRole("checkbox", { name: /Season 2/ })).toBeDisabled();
    expect(within(sheet).getByText("Requested")).toBeInTheDocument();
    // Nothing picked yet: nothing to send.
    expect(within(sheet).getByRole("button", { name: /Request 0 seasons/ })).toBeDisabled();

    await user.click(within(sheet).getByRole("checkbox", { name: /Season 3/ }));
    await user.click(within(sheet).getByRole("button", { name: "Request 1 season" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/titles/tv:9001/request",
      body: { seasons: [3] },
    });
  });

  test("all seasons picks every season that is not there yet", async () => {
    const user = userEvent.setup();
    renderWith(<ServerStatus titleKey="tv:9001" />);
    await user.click(await screen.findByRole("button", { name: "Request seasons" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("checkbox", { name: /All seasons/ }));
    await user.click(within(sheet).getByRole("button", { name: "Request 2 seasons" }));
    await waitFor(() => expect(calls[0]?.body).toEqual({ seasons: [3, 4] }));
  });

  test("a problem with a title on the server goes to Seerr", async () => {
    const user = userEvent.setup();
    renderWith(<ServerStatus titleKey="movie:7001" />);
    await user.click(await screen.findByRole("button", { name: "Report a problem" }));
    const sheet = await screen.findByRole("dialog");
    const send = within(sheet).getByRole("button", { name: "Send to Seerr" });
    expect(send).toBeDisabled();
    await user.click(within(sheet).getByRole("radio", { name: "Sound" }));
    await user.type(within(sheet).getByLabelText("What happens?"), "Out of sync");
    await user.click(send);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/titles/movie:7001/issue",
      body: { type: "audio", message: "Out of sync" },
    });
    expect(await screen.findByText("Sent to Seerr. The admin will have a look.")).toBeVisible();
  });
});

describe("the request button", () => {
  const show = (status: object) => {
    server.use(http.get("*/api/v1/titles/:key/server", () => HttpResponse.json(status)));
    renderWith(<ServerStatus titleKey="movie:7001" />);
  };

  test("a title not asked for yet can be requested", async () => {
    show({ canRequest: true, seerr: null, library: null });
    expect(await screen.findByRole("button", { name: "Request" })).toBeInTheDocument();
  });

  test("a waiting request opens the requests tab", async () => {
    show(asked("pending"));
    expect(
      await screen.findByRole("link", { name: "Requested, waiting for approval" }),
    ).toHaveAttribute("href", "/discover?tab=requests");
    expect(screen.queryByRole("button", { name: "Request" })).toBeNull();
  });

  test("a request without a known stage says only that it was asked for", async () => {
    show(asked("unknown"));
    expect(await screen.findByRole("link", { name: "Requested" })).toHaveAttribute(
      "href",
      "/discover?tab=requests",
    );
  });

  test("a title on the server has no request button", async () => {
    show(film);
    expect(await screen.findByText("On your server")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request" })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
