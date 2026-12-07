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
import { MyRequests } from "../src/features/requests/MyRequests.tsx";
import { PendingRequests } from "../src/features/requests/PendingRequests.tsx";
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
const film = {
  canRequest: true,
  seerr: { status: "available", requested: true, seasons: null },
  library: null,
};

const item = (o: Record<string, unknown>) => ({
  id: 11,
  titleKey: "movie:7001",
  title: "Northbound",
  year: 2024,
  posterPath: null,
  seasons: null,
  status: "pending",
  requestedAt: "2026-11-02T10:00:00.000Z",
  requestedBy: null,
  ...o,
});

let pending = [
  item({
    id: 21,
    titleKey: "tv:9001",
    title: "The Lantern Keepers",
    seasons: [3],
    requestedBy: "Sam",
  }),
];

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
  http.get("*/api/v1/server/requests", () =>
    HttpResponse.json({
      connected: true,
      source: "seerr",
      items: [
        item({}),
        item({
          id: 12,
          titleKey: "tv:9001",
          title: "The Lantern Keepers",
          seasons: [1, 2],
          status: "available",
        }),
        item({ id: 13, title: null, status: "declined" }),
      ],
    }),
  ),
  http.get("*/api/v1/server/requests/pending", () => HttpResponse.json({ items: pending })),
  http.post("*/api/v1/server/requests/:id/:action", async ({ request, params }) => {
    await record(request);
    pending = pending.filter((p) => String(p.id) !== params.id);
    return HttpResponse.json({ status: params.action === "approve" ? "approved" : "declined" });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  calls.length = 0;
  pending = [
    item({
      id: 21,
      titleKey: "tv:9001",
      title: "The Lantern Keepers",
      seasons: [3],
      requestedBy: "Sam",
    }),
  ];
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

describe("requests", () => {
  test("my requests show where each one stands", async () => {
    renderWith(<MyRequests />);
    const list = await screen.findByRole("list", { name: "Requests" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0] as HTMLElement).getByText("Waiting for approval")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("On your server")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("Seasons 1, 2")).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText("Declined")).toBeInTheDocument();
    expect(
      within(rows[2] as HTMLElement).getByText("A title that is not loaded yet"),
    ).toBeVisible();
  });

  test("without Seerr there is nothing to show", async () => {
    server.use(
      http.get("*/api/v1/server/requests", () =>
        HttpResponse.json({ connected: false, source: null, items: [] }),
      ),
    );
    const { container } = renderWith(<MyRequests />);
    await waitFor(() => expect(container.querySelector("ul")).toBeNull());
    expect(screen.queryByText(/Requested|Nothing requested/)).toBeNull();
  });

  test("the admin approves a pending request and sees who asked", async () => {
    const user = userEvent.setup();
    renderWith(<PendingRequests />);
    expect(await screen.findByText("Asked by Sam")).toBeInTheDocument();
    expect(screen.getByText("Seasons 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve The Lantern Keepers" }));
    await waitFor(() =>
      expect(calls).toEqual([
        { method: "POST", path: "/server/requests/21/approve", body: undefined },
      ]),
    );
    expect(await screen.findByText("No requests wait for approval.")).toBeInTheDocument();
  });

  test("the admin's queue says so when Seerr does not answer", async () => {
    server.use(
      http.get("*/api/v1/server/requests/pending", () =>
        HttpResponse.json({ code: "rejected", title: "Seerr answered 503" }, { status: 502 }),
      ),
    );
    renderWith(<PendingRequests />);
    expect(
      await screen.findByText("Seerr did not answer. The requests are still in Seerr itself."),
    ).toBeInTheDocument();
  });
});
