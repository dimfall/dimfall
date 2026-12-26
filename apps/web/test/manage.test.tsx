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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { queryClient } from "../src/app/query.ts";
import { AcceptInvite } from "../src/features/setup/AcceptInvite.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";
import { renderSettings } from "./settings-app.tsx";

let mode = "public";
let inviteEmail: string | undefined;
let resetAnswer: Record<string, unknown> = { how: "mailed" };
const calls: { path: string; body?: unknown }[] = [];

const sam = {
  id: "u-sam",
  username: "sam",
  name: "Sam",
  email: "sam@example.test",
  role: "member",
  createdAt: Date.parse("2026-10-01T00:00:00Z"),
  lastActiveAt: null,
  emailVerified: true,
  blocked: false,
  deletionPending: false,
};
const me = { ...sam, id: "u-me", username: "operator", role: "admin" };
let commentsOn = false;
let queued: unknown[] = [];
let banned: unknown[] = [];
let legalComplete = true;
let tmdbSource = "environment";

const server = setupServer(
  http.get("*/api/v1/media-servers", () => HttpResponse.json({ servers: [] })),
  http.get("*/api/v1/media-servers/unmatched", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/media-servers/jellyfin-plugin", () => HttpResponse.json({ plugins: [] })),
  http.get("*/api/v1/admin/sign-in", () =>
    HttpResponse.json({
      jellyfin: { enabled: false, serverId: null, newAccounts: "invite" },
      servers: [],
      oidc: [],
      callbackBase: null,
    }),
  ),
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ name: "Dimfall", version: "1", mode, supportUrl: null }),
  ),
  http.get("*/api/v1/comments/reports", () =>
    HttpResponse.json({ open: queued.length, items: queued }),
  ),
  http.post("*/api/v1/comments/reports/:id/action", async ({ request, params }) => {
    calls.push({ path: `action:${params.id}`, body: await request.json() });
    queued = [];
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/v1/legal", () =>
    HttpResponse.json({
      operatorName: legalComplete ? "Rowan" : "",
      contactEmail: legalComplete ? "help@example.test" : "",
      hostingProvider: legalComplete ? "A VPS" : "",
      backupRetention: legalComplete ? "5 weeks" : "",
      complete: legalComplete,
    }),
  ),
  http.get("*/api/v1/comments/bans", () => HttpResponse.json({ items: banned })),
  http.post("*/api/v1/comments/bans/:id/lift", ({ params }) => {
    calls.push({ path: `lift:${params.id}` });
    banned = [];
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/v1/comments/settings", () => HttpResponse.json({ enabled: commentsOn })),
  http.patch("*/api/v1/comments/settings", async ({ request }) => {
    const body = (await request.json()) as { enabled: boolean };
    calls.push({ path: "comments", body });
    commentsOn = body.enabled;
    return HttpResponse.json({ enabled: commentsOn });
  }),
  http.get("*/api/v1/instance/updates", () =>
    HttpResponse.json({
      enabled: false,
      channel: "stable",
      current: "1.0.0",
      state: "off",
      checkedAt: null,
      latest: null,
      error: null,
      retryAt: null,
    }),
  ),
  http.get("*/api/v1/instance/system", () =>
    HttpResponse.json({
      version: "1.0.0",
      startedAt: 0,
      uptimeMs: 60_000,
      dataDir: "/data",
      disk: null,
      storage: { appDb: 1, catalogDb: 1, images: 0, avatars: 0, backups: 0 },
      proxy: { untrustedPeer: null, seenAt: null },
      jobs: { loop: true, waiting: 3, overdue: 0, failingCount: 0, failing: [] },
    }),
  ),
  http.get("*/api/v1/instance/backups", () =>
    HttpResponse.json({
      settings: { hour: 3, nightly: 7, weekly: 4, manual: 3 },
      preUpdateKept: 3,
      timeZone: "UTC",
      running: null,
      last: null,
      nextAt: null,
      backups: [],
    }),
  ),
  http.get("*/api/v1/instance/tmdb", () => HttpResponse.json({ source: tmdbSource })),
  http.put("*/api/v1/instance/tmdb", async ({ request }) => {
    const body = (await request.json()) as { key: string | null };
    calls.push({ path: "tmdb", body });
    if (body.key === "a-wrong-key-0000000000") {
      return HttpResponse.json(
        { type: "x", title: "no", status: 422, code: "tmdb_key_rejected" },
        { status: 422 },
      );
    }
    tmdbSource = body.key ? "admin" : "environment";
    return HttpResponse.json({ source: tmdbSource });
  }),
  http.get("*/api/v1/instance/settings", () =>
    HttpResponse.json({
      publicUrl: { value: "https://tv.example.com", fromEnv: false },
      trustedProxies: { value: ["10.0.0.2"], fromEnv: true },
      memberLocalAddresses: false,
    }),
  ),
  http.patch("*/api/v1/instance/settings", async ({ request }) => {
    const body = (await request.json()) as { publicUrl?: string; memberLocalAddresses?: boolean };
    calls.push({ path: "settings", body });
    return HttpResponse.json({
      publicUrl: { value: body.publicUrl ?? "https://tv.example.com", fromEnv: false },
      trustedProxies: { value: ["10.0.0.2"], fromEnv: true },
      memberLocalAddresses: body.memberLocalAddresses ?? false,
    });
  }),
  http.get("*/api/v1/admin/stats", () =>
    HttpResponse.json({
      accounts: 12,
      unconfirmed: 2,
      active7: 5,
      active30: 9,
      signupsPerWeek: [{ weekStart: "2026-10-12", signups: 3 }],
      storageBytes: 2_097_152,
    }),
  ),
  http.get("*/api/v1/admin/users", () => HttpResponse.json({ users: [me, sam], nextOffset: null })),
  http.get("*/api/v1/signup/settings", () =>
    HttpResponse.json({ open: true, maxAccounts: 50, accounts: 12 }),
  ),
  http.patch("*/api/v1/signup", async ({ request }) => {
    const body = await request.json();
    calls.push({ path: "signup", body });
    return HttpResponse.json({ open: true, maxAccounts: 50, accounts: 12, ...(body as object) });
  }),
  http.post("*/api/v1/admin/users/:id/reset", ({ params }) => {
    calls.push({ path: `reset:${params.id}` });
    return HttpResponse.json(resetAnswer);
  }),
  http.post("*/api/v1/admin/users/:id/block", async ({ params, request }) => {
    calls.push({ path: `block:${params.id}`, body: await request.json() });
    return HttpResponse.json({ blocked: true });
  }),
  http.delete("*/api/v1/admin/users/:id", ({ params }) => {
    calls.push({ path: `delete:${params.id}` });
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/v1/invites", () =>
    HttpResponse.json({
      items: [
        {
          id: "i1",
          role: "member",
          createdAt: "2026-10-01T00:00:00Z",
          expiresAt: "2026-10-08T00:00:00Z",
        },
      ],
    }),
  ),
  http.post("*/api/v1/invites", async ({ request }) => {
    calls.push({ path: "invite", body: await request.json() });
    return HttpResponse.json(
      {
        invite: {
          id: "i2",
          role: "member",
          createdAt: "2026-10-01T00:00:00Z",
          expiresAt: "2026-10-08T00:00:00Z",
        },
        token: "tok-abcdefghijklmnopqrstuvwxyz",
      },
      { status: 201 },
    );
  }),
  http.delete("*/api/v1/invites/:id", ({ params }) => {
    calls.push({ path: `revoke:${params.id}` });
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/v1/invites/by-token/:token", ({ params }) =>
    params.token === "good-token-good-token-good"
      ? HttpResponse.json(inviteEmail ? { email: inviteEmail } : {})
      : HttpResponse.json(
          { type: "x", title: "no", status: 404, code: "not_found" },
          { status: 404, headers: { "content-type": "application/problem+json" } },
        ),
  ),
  http.post("*/api/v1/invites/by-token/:token/accept", async ({ request }) => {
    calls.push({ path: "accept", body: await request.json() });
    return HttpResponse.json({ userId: "u" }, { status: 201 });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  queryClient.clear();
  mode = "public";
  commentsOn = false;
  queued = [];
  banned = [];
  legalComplete = true;
  tmdbSource = "environment";
  inviteEmail = undefined;
  resetAnswer = { how: "mailed" };
  calls.length = 0;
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

describe("the operator page (public instance)", () => {
  test("numbers, sign-up controls and accounts, without invitations", async () => {
    const view = renderSettings("/settings");
    const list = await screen.findByRole("navigation", { name: "Settings" });
    expect(await within(list).findByRole("link", { name: /^Numbers/ })).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: /^Signing up/ })).toBeInTheDocument();
    // The operator deploys the public instance: no update check and no backups, only health.
    expect(within(list).getByRole("link", { name: /^Service health/ })).toBeInTheDocument();
    for (const gone of [/^Updates/, /^Backups/, /^Ways to sign in/]) {
      expect(within(list).queryByRole("link", { name: gone })).toBeNull();
    }
    view.unmount();

    const numbers = renderSettings("/settings/numbers");
    expect(await screen.findByText("12")).toBeInTheDocument();
    expect(screen.getByText("2.0 MB")).toBeInTheDocument();
    numbers.unmount();

    renderSettings("/settings/accounts");
    expect(await screen.findByText("sam")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Invitations" })).toBeNull();
  });

  test("public comments cannot be switched on before the legal details are filled in", async () => {
    legalComplete = false;
    renderSettings("/settings/comments");
    const toggle = await screen.findByRole("switch", { name: "Public comments on" });
    expect(toggle).toBeDisabled();
    expect(screen.getByText(/Fill in the operator details first/)).toBeInTheDocument();
  });

  test("the queue is empty most days", async () => {
    renderSettings("/settings/reports");
    expect(await screen.findByText(/Nothing to look at/)).toBeInTheDocument();
  });

  test("a reported comment shows its thread and reasons; the operator picks a reason and hides it", async () => {
    queued = [
      {
        commentId: "c1",
        titleKey: "tv:1",
        title: "Severance",
        target: "episode:5",
        text: "Buy my stuff",
        state: "visible",
        containsSpoilers: true,
        author: { id: "u-sam", username: "sam" },
        createdAt: new Date().toISOString(),
        firstReportAt: new Date().toISOString(),
        reports: 3,
        reasons: [
          { reason: "spam", count: 2 },
          { reason: "abuse", count: 1 },
        ],
        notes: ["Selling things"],
        context: { parent: null, replies: [{ text: "No thanks", author: "kim" }] },
      },
    ];
    const user = userEvent.setup();
    renderSettings("/settings/reports");
    expect(await screen.findByText("Buy my stuff")).toBeInTheDocument();
    expect(screen.getByText(/3 reports/)).toBeInTheDocument();
    expect(screen.getByText(/marked as a spoiler by the writer/)).toBeInTheDocument();
    expect(screen.getByText("kim: No thanks")).toBeInTheDocument();
    // The most reported reason is the starting point.
    expect(screen.getByRole("combobox", { name: "Reason to tell the writer" })).toHaveValue("spam");
    await user.click(screen.getByRole("button", { name: "Hide" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "action:c1",
        body: { action: "hide", reason: "spam" },
      }),
    );
  });

  test("a ban has a length, or none; who is banned is listed, with a way to lift it", async () => {
    queued = [
      {
        commentId: "c3",
        titleKey: "tv:1",
        title: "Severance",
        target: "episode:5",
        text: "Spam spam",
        state: "visible",
        author: { id: "u-sam", username: "sam" },
        createdAt: new Date().toISOString(),
        firstReportAt: new Date().toISOString(),
        reports: 2,
        reasons: [{ reason: "spam", count: 2 }],
        notes: [],
        context: { parent: null, replies: [] },
      },
    ];
    banned = [{ userId: "u-sam", username: "sam", until: null, reason: "spam" }];
    const user = userEvent.setup();
    renderSettings("/settings/reports");
    await user.selectOptions(await screen.findByRole("combobox", { name: "How long" }), "30");
    await user.click(screen.getByRole("button", { name: "Ban @sam from writing" }));
    // Not yet: the first tap only says what will happen.
    expect(calls.some((c) => c.path === "action:c3")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Ban @sam: 30 days?" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "action:c3",
        body: { action: "ban", reason: "spam", days: 30 },
      }),
    );
    expect(await screen.findByText(/@sam · Spam · Without end/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Lift for @sam" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "lift:u-sam" }));
  });

  test("removing asks a second time", async () => {
    queued = [
      {
        commentId: "c2",
        titleKey: "tv:1",
        title: "Severance",
        target: "episode:5",
        text: "Awful",
        state: "visible",
        author: null,
        createdAt: new Date().toISOString(),
        firstReportAt: new Date().toISOString(),
        reports: 1,
        reasons: [{ reason: "illegal", count: 1 }],
        notes: [],
        context: { parent: null, replies: [] },
      },
    ];
    const user = userEvent.setup();
    renderSettings("/settings/reports");
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(calls.some((c) => c.path === "action:c2")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Really remove?" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "action:c2",
        body: { action: "remove", reason: "illegal" },
      }),
    );
  });

  test("public comments are off until the operator switches them on", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/comments");
    const toggle = await screen.findByRole("switch", { name: "Public comments on" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "comments", body: { enabled: true } }),
    );
  });

  test("closing sign-up and raising the limit are saved", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/signing-up");
    await user.click(await screen.findByRole("switch", { name: "People can sign up" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "signup", body: { open: false } }));
    await user.click(await screen.findByRole("button", { name: "Account limit" }));
    const cap = screen.getByRole("textbox", { name: "Account limit" });
    await user.clear(cap);
    await user.type(cap, "80");
    await user.click(screen.getByRole("button", { name: "Save the limit" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "signup", body: { maxAccounts: 80 } }),
    );
  });

  test("a limit that is not a number is caught before it is sent", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/signing-up");
    await user.click(await screen.findByRole("button", { name: "Account limit" }));
    const cap = screen.getByRole("textbox", { name: "Account limit" });
    expect(cap).toHaveValue("50");
    await user.clear(cap);
    await user.type(cap, "many");
    expect(screen.getByRole("button", { name: "Save the limit" })).toBeDisabled();
    expect(calls).toEqual([]);
  });

  test("help someone back in sends their mail; the operator sees no link", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/accounts");
    await user.click(await screen.findByRole("button", { name: "More for sam" }));
    await user.click(await screen.findByRole("button", { name: "Send reset mail" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "reset:u-sam" }));
    expect(await screen.findByText("A reset mail is on its way.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/link/i)).toBeNull();
  });

  test("you cannot act on yourself here", async () => {
    renderSettings("/settings/accounts");
    await screen.findByText("sam");
    expect(screen.getAllByRole("button", { name: /^More for/ })).toHaveLength(1);
  });

  test("blocking and deleting ask first", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/accounts");
    await user.click(await screen.findByRole("button", { name: "More for sam" }));
    await user.click(await screen.findByRole("button", { name: "Block" }));
    expect(calls).toEqual([]);
    const dialog = await screen.findByRole("dialog", { name: /Block this account/ });
    expect(dialog).toHaveTextContent(/signed out everywhere/);
    await user.click(within(dialog).getByRole("button", { name: "Yes, continue" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "block:u-sam", body: { blocked: true } }),
    );

    await user.click(await screen.findByRole("button", { name: "More for sam" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const del = await screen.findByRole("dialog", { name: /Delete this account/ });
    expect(del).toHaveTextContent(/cannot be undone/);
    await user.click(within(del).getByRole("button", { name: "Yes, continue" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "delete:u-sam" }));
  });
});

describe("users and invitations (self-hosted)", () => {
  beforeEach(() => {
    mode = "selfhosted";
  });

  test("no statistics or sign-up switch; invitations instead", async () => {
    const view = renderSettings("/settings");
    const list = await screen.findByRole("navigation", { name: "Settings" });
    for (const page of [/^Accounts and invitations/, /^Updates/, /^System/, /^Backups/]) {
      expect(await within(list).findByRole("link", { name: page })).toBeInTheDocument();
    }
    expect(within(list).queryByRole("link", { name: /^Numbers/ })).toBeNull();
    view.unmount();

    const accounts = renderSettings("/settings/accounts");
    expect(await screen.findByRole("heading", { name: "Invitations" })).toBeInTheDocument();
    accounts.unmount();

    // The update check and members' local addresses, both off until the admin turns them on.
    const updates = renderSettings("/settings/updates");
    expect(await screen.findByRole("switch", { name: "Check for updates" })).not.toBeChecked();
    updates.unmount();
    const address = renderSettings("/settings/address");
    expect(
      await screen.findByRole("switch", {
        name: "Members may use local addresses for notifications",
      }),
    ).not.toBeChecked();
    address.unmount();

    renderSettings("/settings/backups");
    expect(await screen.findByRole("button", { name: "Run backup now" })).toBeInTheDocument();
  });

  test("making a link shows it once and revoking removes an open one", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/accounts");
    await user.click(await screen.findByRole("button", { name: "Invite someone" }));
    await user.click(screen.getByRole("button", { name: "Make link" }));
    const field = await screen.findByDisplayValue(/\/invite\/tok-abcdefghijklmnopqrstuvwxyz$/);
    expect(field).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "revoke:i1" }));
  });

  test("members' local addresses for notifications are off until the admin allows them", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/address");
    const local = await screen.findByRole("switch", {
      name: "Members may use local addresses for notifications",
    });
    await user.click(local);
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "settings", body: { memberLocalAddresses: true } }),
    );
    await waitFor(() => expect(local).toBeChecked());
  });

  test("the server's address can be changed; a value from the environment cannot", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/address");
    await user.click(await screen.findByRole("button", { name: "Public address" }));
    const address = screen.getByRole("textbox", { name: "Public address" });
    expect(address).toHaveValue("https://tv.example.com");
    // Fixed by the environment: shown, with no form to open.
    expect(screen.queryByRole("button", { name: "Trusted proxies (optional)" })).toBeNull();
    expect(screen.getByText("10.0.0.2")).toBeInTheDocument();
    expect(screen.getByText(/Set by an environment variable/)).toBeInTheDocument();
    await user.clear(address);
    await user.type(address, "https://films.example.com");
    await user.click(screen.getByRole("button", { name: "Save the server settings" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "settings",
        body: { publicUrl: "https://films.example.com" },
      }),
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  test("the TMDB key: where it comes from, a wrong one refused, a good one kept and removable", async () => {
    tmdbSource = "none";
    const user = userEvent.setup();
    renderSettings("/settings/titles");
    expect(await screen.findByText(/No key yet/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "TMDB key" }));
    const field = screen.getByLabelText("TMDB key", { selector: "input" });
    expect(field).toHaveAttribute("type", "password");
    await user.type(field, "a-wrong-key-0000000000");
    await user.click(screen.getByRole("button", { name: "Try and save the key" }));
    expect(await screen.findByText(/TMDB did not accept this key/)).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "a-good-key-00000000000");
    await user.click(screen.getByRole("button", { name: "Try and save the key" }));
    expect(await screen.findByText(/A key set here is in use/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "TMDB key" }));
    expect(screen.getByLabelText("TMDB key", { selector: "input" })).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Remove the key set here" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "tmdb", body: { key: null } }));
  });

  test("a reset link is shown to pass on", async () => {
    resetAnswer = { how: "link", token: "reset-token", expiresAt: Date.now() + 86_400_000 };
    const user = userEvent.setup();
    renderSettings("/settings/accounts");
    await user.click(await screen.findByRole("button", { name: "More for sam" }));
    await user.click(await screen.findByRole("button", { name: "Make reset link" }));
    // Shown in place, under the person it is for.
    expect(
      await screen.findByDisplayValue(/\/reset-password\?token=reset-token$/),
    ).toBeInTheDocument();
  });
});

describe("accepting an invitation", () => {
  test("a good link makes the account, then points to sign-in", async () => {
    const user = userEvent.setup();
    renderPage(<AcceptInvite token="good-token-good-token-good" />);
    await user.type(await screen.findByLabelText("Name"), "Sam");
    await user.type(screen.getByLabelText("Username"), "sam");
    await user.type(screen.getByLabelText("Password"), "another long one");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "accept",
        body: { name: "Sam", username: "sam", password: "another long one" },
      }),
    );
    expect(
      await screen.findByRole("heading", { name: "Your account is ready" }),
    ).toBeInTheDocument();
  });

  test("an invitation for an address says so and sends no address of its own", async () => {
    inviteEmail = "sam@example.test";
    const user = userEvent.setup();
    renderPage(<AcceptInvite token="good-token-good-token-good" />);
    expect(await screen.findByText(/for sam@example.test/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Name"), "Sam");
    await user.type(screen.getByLabelText("Username"), "sam");
    await user.type(screen.getByLabelText("Password"), "another long one");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(calls.some((c) => c.path === "accept")).toBe(true));
    expect(calls.find((c) => c.path === "accept")?.body).not.toHaveProperty("email");
  });

  test("a used or expired link says so", async () => {
    renderPage(<AcceptInvite token="nope-nope-nope-nope-nope" />);
    expect(
      await screen.findByRole("heading", { name: "This invitation does not work" }),
    ).toBeInTheDocument();
  });
});
