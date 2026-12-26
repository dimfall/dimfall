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
import { Bell } from "../src/features/notifications/Bell.tsx";
import { NotificationSettings } from "../src/features/notifications/NotificationSettings.tsx";
import { NotificationsPage } from "../src/features/notifications/NotificationsPage.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const push = vi.hoisted(() => ({
  state: "off" as "unsupported" | "denied" | "on" | "off",
  subscribeResult: null as unknown,
  unsubscribed: null as string | null,
}));
vi.mock("../src/platform/push.ts", () => ({
  pushState: async () => push.state,
  subscribePush: async () => push.subscribeResult,
  unsubscribePush: async () => push.unsubscribed,
  deviceLabel: () => "Firefox on Android",
}));

const item = (over: Record<string, unknown>) => ({
  id: "n1",
  kind: "new_episode",
  titleKey: "tv:9001",
  title: "The Lantern Keepers",
  posterPath: null,
  episodeId: 12,
  season: 1,
  number: 2,
  createdAt: "2026-10-18T10:00:00.000Z",
  readAt: null,
  watched: false,
  ...over,
});

let list = { unread: 0, items: [] as unknown[], nextCursor: null as string | null };
let rule = { timing: "instant", localTime: null as string | null };
let devices: unknown[] = [];
const calls: { path: string; body?: unknown }[] = [];

const server = setupServer(
  http.get("*/api/v1/notifications", () => HttpResponse.json(list)),
  http.post("*/api/v1/events", async ({ request }) => {
    calls.push({ path: "events", body: await request.json() });
    return HttpResponse.json({ added: 1, rejected: [] });
  }),
  http.post("*/api/v1/notifications/read", async ({ request }) => {
    calls.push({ path: "read", body: await request.json() });
    return HttpResponse.json({ ok: true });
  }),
  http.get("*/api/v1/notifications/rules", () => HttpResponse.json(rule)),
  http.put("*/api/v1/notifications/rules", async ({ request }) => {
    rule = (await request.json()) as typeof rule;
    calls.push({ path: "rules", body: rule });
    return HttpResponse.json(rule);
  }),
  http.get("*/api/v1/push/key", () => HttpResponse.json({ publicKey: "BKEY" })),
  http.get("*/api/v1/push/subscriptions", () => HttpResponse.json({ items: devices })),
  http.post("*/api/v1/push/subscriptions", async ({ request }) => {
    calls.push({ path: "subscribe", body: await request.json() });
    return HttpResponse.json({ ok: true });
  }),
  http.delete("*/api/v1/push/subscriptions", async ({ request }) => {
    calls.push({ path: "unsubscribe", body: await request.json() });
    return HttpResponse.json({ ok: true });
  }),
  http.post("*/api/v1/push/test", () => {
    calls.push({ path: "test" });
    return HttpResponse.json({ sent: 1 });
  }),
  http.get("*/api/v1/me/preferences", () =>
    HttpResponse.json({
      spoilerShield: true,
      country: null,
      timezone: "UTC",
      stoppedAfterMonths: 6,
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  list = { unread: 0, items: [], nextCursor: null };
  rule = { timing: "instant", localTime: null };
  devices = [];
  calls.length = 0;
  push.state = "off";
  push.subscribeResult = null;
  push.unsubscribed = null;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  registerMutationDefaults(client);
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>{ui}</ToastProvider>
      </QueryClientProvider>
    ),
  });
  const any = createRoute({
    getParentRoute: () => root,
    path: "/$",
    component: () => <p>elsewhere</p>,
  });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return { router, ...render(<RouterProvider router={router} />) };
}

describe("the bell", () => {
  test("says how many are unread", async () => {
    list = { unread: 3, items: [], nextCursor: null };
    renderWith(<Bell />);
    expect(
      await screen.findByRole("button", { name: "Notifications, 3 unread" }),
    ).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  test("without unread ones it is just the bell", async () => {
    renderWith(<Bell />);
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });
});

describe("the list", () => {
  test("new episodes, seasons and returns in words, unread ones marked", async () => {
    list = {
      unread: 2,
      nextCursor: null,
      items: [
        item({ id: "a" }),
        item({
          id: "b",
          kind: "new_season",
          season: 2,
          number: 1,
          readAt: "2026-10-18T11:00:00.000Z",
        }),
        item({ id: "c", kind: "returning", season: 2, number: 5 }),
      ],
    };
    renderWith(<NotificationsPage />);
    expect(await screen.findByText("S1E2 is out")).toBeInTheDocument();
    expect(screen.getByText("Season 2 has started")).toBeInTheDocument();
    expect(screen.getByText("Back with S2E5")).toBeInTheDocument();
    expect(screen.getAllByText("Unread")).toHaveLength(2);
  });

  test("a moderator's action on my comment says what was done and why, without an actor", async () => {
    list = {
      unread: 1,
      nextCursor: null,
      items: [
        item({
          id: "mod",
          kind: "comment_moderated",
          titleKey: "tv:1",
          title: "Severance",
          moderation: { action: "hide", reason: "spam" },
        }),
      ],
    };
    renderWith(<NotificationsPage />);
    expect(
      await screen.findByText("A moderator hid your comment on Severance: Spam."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the title" })).toBeInTheDocument();
  });

  test("a new release says which version, and links to Manage, Updates", async () => {
    list = {
      unread: 1,
      nextCursor: null,
      items: [
        item({
          id: "upd",
          kind: "update_available",
          titleKey: null,
          title: null,
          episodeId: null,
          season: null,
          number: null,
          update: { version: "1.4.0" },
        }),
      ],
    };
    renderWith(<NotificationsPage />);
    expect(await screen.findByText("Dimfall 1.4.0 is available")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "See the update" });
    expect(link).toHaveAttribute("href", "/settings/updates");
  });

  test("a ban says for how long, or that it has no end", async () => {
    list = {
      unread: 2,
      nextCursor: null,
      items: [
        item({
          id: "b1",
          kind: "comment_moderated",
          moderation: { action: "ban", reason: "abuse", days: 7 },
        }),
        item({
          id: "b2",
          kind: "comment_moderated",
          moderation: { action: "ban", reason: "spam", days: null },
        }),
      ],
    };
    renderWith(<NotificationsPage />);
    expect(
      await screen.findByText(
        "A moderator stopped you from writing comments for everyone for 7 days: Abuse or insults.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("A moderator stopped you from writing comments for everyone: Spam."),
    ).toBeInTheDocument();
  });

  test("an episode I already watched says so, and is not offered for a second mark", async () => {
    list = { unread: 0, nextCursor: null, items: [item({ id: "a", watched: true })] };
    renderWith(<NotificationsPage />);
    expect(await screen.findByText(/^Watched · /)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Mark S1E2/ })).toBeNull();
  });

  test("a new episode is marked right from its notification", async () => {
    list = { unread: 1, nextCursor: null, items: [item({ id: "a" })] };
    const user = userEvent.setup();
    renderWith(<NotificationsPage />);
    await user.click(
      await screen.findByRole("button", { name: "Mark S1E2 of The Lantern Keepers as watched" }),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.path === "events")?.body).toMatchObject({
        events: [{ titleKey: "tv:9001", episodeId: 12 }],
      }),
    );
  });

  test("opening one marks it read and goes to the title", async () => {
    list = { unread: 1, nextCursor: null, items: [item({})] };
    const user = userEvent.setup();
    const { router } = renderWith(<NotificationsPage />);
    await user.click(await screen.findByRole("link", { name: /The Lantern Keepers/ }));
    await waitFor(() => expect(calls).toContainEqual({ path: "read", body: { ids: ["n1"] } }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/title\/tv(:|%3A)9001$/));
  });

  test("mark all read", async () => {
    list = { unread: 1, nextCursor: null, items: [item({})] };
    const user = userEvent.setup();
    renderWith(<NotificationsPage />);
    await user.click(await screen.findByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "read", body: { all: true } }));
  });

  test("nothing yet", async () => {
    renderWith(<NotificationsPage />);
    expect(
      await screen.findByRole("heading", { name: "No notifications yet" }),
    ).toBeInTheDocument();
  });
});

describe("notification settings", () => {
  async function pushSwitch() {
    const toggle = await screen.findByRole("switch", { name: "Push on this device" });
    await waitFor(() => expect(toggle).toBeEnabled());
    return toggle;
  }

  test("turning push on asks the browser, then tells the server about this device", async () => {
    push.subscribeResult = {
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      keys: { p256dh: "P", auth: "A" },
    };
    const user = userEvent.setup();
    renderWith(<NotificationSettings />);
    await user.click(await pushSwitch());
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "subscribe",
        body: {
          endpoint: "https://fcm.googleapis.com/fcm/send/x",
          keys: { p256dh: "P", auth: "A" },
          label: "Firefox on Android",
        },
      }),
    );
  });

  test("a refused permission explains how to allow it", async () => {
    push.subscribeResult = "denied";
    const user = userEvent.setup();
    renderWith(<NotificationSettings />);
    await user.click(await pushSwitch());
    expect(await screen.findByText(/blocked notifications/i)).toBeInTheDocument();
  });

  test("a browser without push says so, with the iPhone hint", async () => {
    push.state = "unsupported";
    renderWith(<NotificationSettings />);
    expect(await screen.findByText(/Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Push on this device" })).toBeNull();
  });

  test("timing: a daily digest at a chosen time", async () => {
    const user = userEvent.setup();
    renderWith(<NotificationSettings />);
    await user.selectOptions(await screen.findByLabelText("Send them"), "digest");
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "rules",
        body: { timing: "digest", localTime: "19:00" },
      }),
    );
    const time = await screen.findByLabelText("At");
    await user.clear(time);
    await user.type(time, "21:30");
    await user.tab();
    await waitFor(() => expect(rule).toEqual({ timing: "digest", localTime: "21:30" }));
  });

  test("my devices: a test message, and one can be removed", async () => {
    push.state = "on";
    devices = [
      {
        id: "d1",
        label: "Firefox on Android",
        endpoint: "https://fcm.googleapis.com/x",
        createdAt: "2026-10-01T10:00:00.000Z",
        lastSuccessAt: null,
      },
    ];
    const user = userEvent.setup();
    renderWith(<NotificationSettings />);
    const row = (await screen.findByText("Firefox on Android")).closest("li") as HTMLElement;
    await user.click(screen.getByRole("button", { name: "Send a test" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "test" }));
    expect(await screen.findByText(/Test sent/)).toBeInTheDocument();
    // A second one within the minute is refused: that is not a broken connection.
    server.use(
      http.post("*/api/v1/push/test", () =>
        HttpResponse.json({ code: "too_many_tests", title: "Wait" }, { status: 429 }),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Send a test" }));
    expect(await screen.findByText(/One test a minute/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "unsubscribe",
        body: { endpoint: "https://fcm.googleapis.com/x" },
      }),
    );
  });

  test("turning push off on this device stops it here and on the server", async () => {
    push.state = "on";
    push.unsubscribed = "https://fcm.googleapis.com/fcm/send/x";
    const user = userEvent.setup();
    renderWith(<NotificationSettings />);
    await user.click(await pushSwitch());
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "unsubscribe",
        body: { endpoint: "https://fcm.googleapis.com/fcm/send/x" },
      }),
    );
  });
});
