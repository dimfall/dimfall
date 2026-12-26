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
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { FriendPage } from "../src/features/friends/FriendPage.tsx";
import { WatchedTogether } from "../src/features/friends/FriendReviews.tsx";
import { FriendsPage } from "../src/features/friends/FriendsPage.tsx";
import { NotificationList } from "../src/features/notifications/NotificationsPage.tsx";
import { MarkSheet } from "../src/features/title/MarkSheet.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const sam = { id: "u-sam", name: "Sam", username: "sam" };
const alex = { id: "u-alex", name: "Alex", username: "alex" };
let overview = {
  friends: [sam],
  incoming: [alex],
  outgoing: [],
  everyoneConnected: false,
  canAddByEmail: true,
  canInvite: true,
  canSearch: false,
  findableByEmail: false,
  shareActivity: false,
};
const calls: { path: string; body?: unknown }[] = [];

const server = setupServer(
  http.get("*/api/v1/friends", () => HttpResponse.json(overview)),
  http.post("*/api/v1/friends/:id/accept", ({ params }) => {
    calls.push({ path: `accept:${params.id}` });
    overview = { ...overview, friends: [alex, sam], incoming: [] };
    return HttpResponse.json(overview);
  }),
  http.post("*/api/v1/friends/requests", async ({ request }) => {
    const body = (await request.json()) as { username?: string };
    calls.push({ path: "request", body });
    if (body.username === "nobody") {
      return HttpResponse.json(
        { type: "x", title: "no", status: 404, code: "no_such_user" },
        { status: 404 },
      );
    }
    return HttpResponse.json({ sent: true }, { status: 202 });
  }),
  http.post("*/api/v1/together/answer", async ({ request }) => {
    calls.push({ path: "answer", body: await request.json() });
    return HttpResponse.json({ answered: 2 });
  }),
  http.get("*/api/v1/friends/u-sam", () =>
    HttpResponse.json({
      person: sam,
      watchedTogether: 3,
      together: [
        {
          titleKey: "tv:9001",
          title: "The Lantern Keepers",
          posterPath: null,
          lastAt: "2026-10-20T20:00:00.000Z",
        },
      ],
      lists: [{ id: "l1", name: "For you", role: "view", count: 4 }],
      reviews: [
        {
          person: sam,
          target: "tv:1",
          titleKey: "tv:1",
          season: null,
          episodeNumber: null,
          rating: 4.5,
          reaction: null,
          review: { text: "The ending!", containsSpoilers: true },
          updatedAt: "2026-10-20T20:00:00.000Z",
          title: "The Lantern Keepers",
          posterPath: null,
        },
      ],
    }),
  ),
  http.post("*/api/v1/notifications/read", () => HttpResponse.json({ ok: true })),
  http.get("*/api/v1/notifications", () =>
    HttpResponse.json({
      unread: 1,
      nextCursor: null,
      items: [
        {
          id: "n1",
          kind: "together_request",
          titleKey: "tv:1",
          title: "The Lantern Keepers",
          posterPath: null,
          episodeId: null,
          season: null,
          number: null,
          actor: sam,
          together: { ids: ["r1", "r2"], count: 2, status: "pending" },
          list: null,
          createdAt: "2026-10-20T20:00:00.000Z",
          readAt: null,
        },
      ],
    }),
  ),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  calls.length = 0;
});
afterAll(() => server.close());

function renderAt(ui: ReactNode) {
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

describe("watched together on a title page", () => {
  test("the friends I watched it with, as faces linking to them and one line", async () => {
    server.use(
      http.get("*/api/v1/titles/:key/together", ({ params }) =>
        HttpResponse.json({
          items:
            params.key === "tv:1"
              ? [
                  { person: sam, count: 3, lastAt: "2026-10-01T20:00:00.000Z" },
                  { person: alex, count: 1, lastAt: "2026-09-01T20:00:00.000Z" },
                ]
              : [],
        }),
      ),
    );
    renderAt(<WatchedTogether titleKey="tv:1" />);
    expect(await screen.findByText("You watched this with Sam and Alex")).toBeVisible();
    expect(screen.getByRole("link", { name: "Sam, 3 viewings together" })).toHaveAttribute(
      "href",
      "/friends/u-sam",
    );
  });

  test("nothing when I watched it alone", async () => {
    server.use(http.get("*/api/v1/titles/:key/together", () => HttpResponse.json({ items: [] })));
    renderAt(<WatchedTogether titleKey="tv:2" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("region", { name: "Watched together" })).toBeNull();
  });
});

describe("the friends feed", () => {
  test("what sharing friends watched, with a pointer to the switch; empty says how it works", async () => {
    server.use(
      http.get("*/api/v1/friends/feed", () =>
        HttpResponse.json({
          items: [
            {
              person: sam,
              titleKey: "tv:1",
              title: "Severance",
              posterPath: null,
              count: 3,
              at: new Date().toISOString(),
            },
          ],
        }),
      ),
    );
    renderAt(<FriendsPage />);
    const feed = await screen.findByRole("region", { name: "What friends watched" });
    expect(await within(feed).findByRole("link", { name: /Severance/ })).toHaveAttribute(
      "href",
      "/title/tv%3A1",
    );
    expect(within(feed).getByText(/Sam · 3 episodes/)).toBeInTheDocument();
    expect(within(feed).getByRole("link", { name: "Choose in Settings" })).toBeInTheDocument();
  });

  test("when nobody shares, the feed says so", async () => {
    server.use(http.get("*/api/v1/friends/feed", () => HttpResponse.json({ items: [] })));
    renderAt(<FriendsPage />);
    const feed = await screen.findByRole("region", { name: "What friends watched" });
    expect(within(feed).getByText(/Nothing yet/)).toBeInTheDocument();
  });
});

describe("the friends page", () => {
  test("friends, a request to accept, and adding by username or e-mail", async () => {
    const user = userEvent.setup();
    renderAt(<FriendsPage />);
    const asking = await screen.findByRole("region", { name: "Asking to be friends" });
    await user.click(within(asking).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "accept:u-alex" }));
    expect(await screen.findByRole("region", { name: "Friends (2)" })).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Their username" }), "nobody");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("No one uses that username.")).toBeInTheDocument();

    // By e-mail the answer never says whether the address is known.
    await user.click(screen.getByRole("radio", { name: "E-mail" }));
    await user.type(
      screen.getByRole("textbox", { name: "Their e-mail address" }),
      "x@example.test",
    );
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(
      await screen.findByText("If someone with that address can be found, they get your request."),
    ).toBeInTheDocument();
    expect(calls).toContainEqual({ path: "request", body: { email: "x@example.test" } });
  });

  test("on a server where everyone is connected there is nothing to add", async () => {
    overview = { ...overview, everyoneConnected: true, incoming: [] };
    renderAt(<FriendsPage />);
    expect(await screen.findByText(/Everyone on this server is connected/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Add a friend" })).toBeNull();
    overview = { ...overview, everyoneConnected: false };
  });
});

describe("watched together", () => {
  test("a request in the notifications is approved right there", async () => {
    const user = userEvent.setup();
    renderAt(<NotificationList />);
    expect(
      await screen.findByText("Sam watched 2 episodes of The Lantern Keepers with you"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add to my history" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "answer", body: { ids: ["r1", "r2"], approve: true } }),
    );
  });

  test("the mark options let me pick friends I watched with", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    renderAt(
      <MarkSheet
        isOpen
        onOpenChange={() => {}}
        subject="S1E2"
        airDate={null}
        titleKey="tv:9001"
        earlier={0}
        viewings={0}
        onConfirm={onConfirm}
      />,
    );
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "Sam" }));
    await user.click(within(sheet).getByRole("button", { name: "Mark as watched" }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ with: ["u-sam"] }));
  });
});

describe("a friend's page", () => {
  test("watched together, shared lists, and reviews with spoilers behind the veil", async () => {
    const user = userEvent.setup();
    renderAt(<FriendPage userId="u-sam" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Sam" })).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /For you/ })).toBeInTheDocument();
    const together = screen.getByRole("region", { name: "Watched together" });
    expect(within(together).getByRole("link", { name: /The Lantern Keepers/ })).toBeInTheDocument();
    const reviews = screen.getByRole("region", { name: "Reviews" });
    expect(within(reviews).getByRole("link", { name: "The Lantern Keepers" })).toBeInTheDocument();
    // The text spoils, so it is hidden until asked for.
    await user.click(within(reviews).getByRole("button", { name: "Show Sam's review" }));
    expect(within(reviews).queryByRole("button", { name: "Show Sam's review" })).toBeNull();
  });
});
