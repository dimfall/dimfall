// Settings: typed text survives or is dropped on purpose, forms say what happened, and the frame.
import { act, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { delay, HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { SIDE_BY_SIDE_PX } from "../src/features/settings/SettingsShell.tsx";
import { renderSettings } from "./settings-app.tsx";

const preferences = {
  country: "BE",
  timezone: null,
  spoilerShield: false,
  shareActivity: false,
  findableByEmail: false,
  stoppedAfterMonths: 6,
  services: [],
  hasSwitchPin: false,
  onboarded: true,
};
const off = { enabled: false, available: true, lastSentAt: null, lastError: null };
const channels = {
  email: off,
  ntfy: { ...off, server: null, topic: null, hasToken: false },
  webhook: { ...off, url: null, hasSecret: false },
};
let backupError: string | null = null;

const server = setupServer(
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ name: "Dimfall", version: "1.2.0", mode: "selfhosted", supportUrl: null }),
  ),
  http.get("*/api/v1/me/preferences", () => HttpResponse.json(preferences)),
  http.get("*/api/v1/account/sign-in-methods", () =>
    HttpResponse.json({
      password: false,
      linked: [],
      available: [{ id: "jellyfin", name: "Jellyfin", kind: "jellyfin" }],
    }),
  ),
  http.get("*/api/v1/notifications/channels", () => HttpResponse.json(channels)),
  http.get("*/api/v1/media-servers", () => HttpResponse.json({ servers: [] })),
  http.get("*/api/v1/media-servers/unmatched", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/media-servers/plugin", () => HttpResponse.json({ plugins: [] })),
  http.get("*/api/v1/admin/users", () => HttpResponse.json({ users: [], nextOffset: null })),
  http.get("*/api/v1/invites", () => HttpResponse.json({ items: [] })),
  http.post("*/api/v1/invites", () =>
    HttpResponse.json(
      { id: "i1", token: "tok", email: null, expiresAt: "2027-01-01T00:00:00.000Z" },
      { status: 201 },
    ),
  ),
  http.get("*/api/v1/instance/tmdb", () => HttpResponse.json({ source: "environment" })),
  http.get("*/api/v1/admin/sign-in", () =>
    HttpResponse.json({
      jellyfin: { enabled: false, serverId: "s1", newAccounts: "invite" },
      servers: [{ id: "s1", name: "Living room" }],
      oidc: [],
      callbackBase: "https://dim.example/api/auth/callback/",
    }),
  ),
  http.get("*/api/v1/friends/settings", () => HttpResponse.json({ everyoneConnected: true })),
  http.get("*/api/v1/instance/backups", () =>
    HttpResponse.json({
      settings: { hour: 3, nightly: 7, weekly: 4, manual: 3 },
      preUpdateKept: 3,
      timeZone: "UTC",
      running: null,
      last: backupError
        ? { ok: false, at: 0, kind: "nightly", name: null, error: backupError, durationMs: 1 }
        : null,
      nextAt: null,
      backups: [],
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "bypass" }));
beforeEach(() => {
  backupError = null;
});
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const question = () => screen.findByRole("dialog", { name: "Discard changes?" });

describe("typed text", () => {
  test("Discard also closes a form that is not a row", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/account");
    await user.click(await screen.findByRole("button", { name: "Link Jellyfin" }));
    await user.type(screen.getByLabelText(/Jellyfin username/), "sam");
    await user.click(screen.getByRole("button", { name: "Password" }));
    await user.click(within(await question()).getByRole("button", { name: "Discard" }));
    expect(screen.queryByLabelText(/Jellyfin username/)).toBeNull();
    expect(screen.getByRole("button", { name: "Link Jellyfin" })).toBeInTheDocument();
    expect(screen.getByLabelText("Current password")).toBeInTheDocument();
  });

  test("a half-filled form stays when the content narrows", async () => {
    let width = SIDE_BY_SIDE_PX;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    const user = userEvent.setup();
    renderSettings("/settings");
    await user.click(await screen.findByRole("button", { name: "Password" }));
    await user.type(screen.getByLabelText("Current password"), "half");
    width = 600;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByLabelText("Current password")).toHaveValue("half");
    expect(screen.queryByRole("searchbox")).toBeNull();
    // The way back to the list asks first.
    await user.click(screen.getByRole("link", { name: "Settings" }));
    await user.click(within(await question()).getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
    expect(screen.queryByLabelText("Current password")).toBeNull();
  });

  test("a row that was open is closed after visiting another page", async () => {
    const user = userEvent.setup();
    const view = renderSettings("/settings/account");
    await user.click(await screen.findByRole("button", { name: "Password" }));
    await act(() => view.router.navigate({ to: "/settings/$page", params: { page: "friends" } }));
    await act(() => view.router.navigate({ to: "/settings/$page", params: { page: "account" } }));
    expect(await screen.findByRole("button", { name: "Password" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Current password")).toBeNull();
  });

  test("a new invitation shows only the link and Done, and is not dropped silently", async () => {
    const user = userEvent.setup();
    const view = renderSettings("/settings/accounts");
    await user.click(await screen.findByRole("button", { name: "Invite someone" }));
    await user.click(screen.getByRole("button", { name: "Make link" }));
    const link = await screen.findByLabelText("Link to copy");
    expect((link as HTMLInputElement).value).toContain("/invite/tok");
    const form = screen.getByRole("group", { name: "Invite someone" });
    expect(within(form).queryByRole("button", { name: "Make link" })).toBeNull();
    expect(within(form).queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(within(form).queryByLabelText(/e-mail/i)).toBeNull();
    await user.click(screen.getByRole("link", { name: "Settings" }));
    await user.click(within(await question()).getByRole("button", { name: "Keep editing" }));
    expect(view.router.state.location.pathname).toBe("/settings/accounts");
    await user.click(within(form).getByRole("button", { name: "Done" }));
    expect(screen.queryByLabelText("Link to copy")).toBeNull();
    expect(screen.getByRole("button", { name: "Invite someone" })).toHaveFocus();
  });
});

describe("what went wrong", () => {
  async function pin() {
    const user = userEvent.setup();
    renderSettings("/settings/account");
    await user.click(await screen.findByRole("button", { name: "PIN for switching to you" }));
    await user.type(
      screen.getByLabelText("PIN for switching to you", { selector: "input" }),
      "1234",
    );
    await user.click(screen.getByRole("button", { name: "Set PIN" }));
  }

  test("a PIN over a dropped connection says so", async () => {
    server.use(http.put("*/api/v1/me/switch-pin", () => HttpResponse.error()));
    await pin();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not reach the server/);
  });

  test("a PIN the server cannot save is not blamed on its digits", async () => {
    server.use(http.put("*/api/v1/me/switch-pin", () => new HttpResponse(null, { status: 500 })));
    await pin();
    expect(await screen.findByRole("alert")).toHaveTextContent(/That did not work/);
    expect(screen.queryByText("A PIN of 4 to 8 digits.")).toBeNull();
  });

  test("a media server that cannot be connected says why at the address", async () => {
    server.use(
      http.post("*/api/v1/media-servers", () =>
        HttpResponse.json(
          { type: "x", title: "No answer at that address", status: 422, code: "unreachable" },
          { status: 422, headers: { "content-type": "application/problem+json" } },
        ),
      ),
    );
    const user = userEvent.setup();
    renderSettings("/settings/media-servers");
    await user.type(await screen.findByLabelText(/address/i), "http://10.0.0.9:8096");
    await user.type(screen.getByLabelText(/API key/i), "0123456789abcdef");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/address/i)).toHaveAccessibleDescription(
        /No answer at that address/,
      ),
    );
  });

  test("a form that is saving says so", async () => {
    server.use(
      http.put("*/api/v1/me/switch-pin", async () => {
        await delay("infinite");
        return HttpResponse.json({ hasSwitchPin: true });
      }),
    );
    await pin();
    expect(screen.getByRole("button", { name: "One moment…" })).toBeDisabled();
  });

  test("Also send to waits with a placeholder and offers a retry", async () => {
    server.use(
      http.get("*/api/v1/notifications/channels", () => new HttpResponse(null, { status: 500 })),
    );
    renderSettings("/settings/notifications");
    const group = await screen.findByRole("region", { name: "Also send to" });
    expect(
      await within(group).findByRole("button", { name: /try again|retry/i }, { timeout: 4000 }),
    ).toBeInTheDocument();
  });
});

describe("pages and words", () => {
  test("a failed backup says what to do, and a full disk says so", async () => {
    backupError = "ENOSPC: no space left on device, write";
    renderSettings("/settings/backups");
    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent("The disk is full");
    expect(failure).toHaveTextContent(/run the backup again/);
    expect(failure).not.toHaveTextContent("ENOSPC");
    const order = [
      failure,
      screen.getByRole("button", { name: "Run backup now" }),
      screen.getByRole("combobox", { name: "Daily backups" }),
      screen.getByRole("region", { name: "On this server" }),
      screen.getByRole("region", { name: "Restoring" }),
      screen.getByRole("note"),
    ];
    for (const [i, el] of order.slice(1).entries()) {
      expect(order[i]?.compareDocumentPosition(el) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  });

  test("Alerts are above the list beside Account only, never on the page itself", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(SIDE_BY_SIDE_PX);
    backupError = "ENOSPC";
    const view = renderSettings("/settings");
    expect(await screen.findByRole("link", { name: /backup failed.*disk is full/i })).toBeVisible();
    await act(() => view.router.navigate({ to: "/settings/$page", params: { page: "backups" } }));
    await screen.findByRole("button", { name: "Run backup now" });
    expect(screen.queryByRole("link", { name: /backup failed/i })).toBeNull();
  });

  test("Ways to sign in is rows: a switch and two menus", async () => {
    renderSettings("/settings/sign-in");
    const group = await screen.findByRole("region", { name: "Jellyfin" });
    expect(
      within(group).getByRole("switch", { name: "Sign in with Jellyfin" }),
    ).toBeInTheDocument();
    expect(within(group).getByRole("combobox", { name: "Jellyfin server" })).toBeInTheDocument();
    expect(within(group).getByRole("combobox", { name: "New accounts" })).toBeInTheDocument();
    const providers = screen.getByRole("region", { name: "OpenID Connect providers" });
    expect(within(providers).getByRole("button", { name: "Add a provider" })).toBeInTheDocument();
  });

  test("the list names the TMDB key shortly", async () => {
    renderSettings("/settings");
    const row = await screen.findByRole("link", { name: /^Titles/ });
    await waitFor(() => expect(row).toHaveTextContent("Key from the server"));
  });

  test("one account is not accounts; an account row says when in one short form", async () => {
    server.use(
      http.get("*/api/v1/admin/users", () =>
        HttpResponse.json({
          users: [
            {
              id: "u-sam",
              username: "sam",
              name: "Sam",
              email: null,
              role: "member",
              createdAt: Date.now(),
              lastActiveAt: Date.now(),
              emailVerified: true,
              blocked: false,
              deletionPending: false,
            },
          ],
          nextOffset: null,
        }),
      ),
    );
    const view = renderSettings("/settings");
    const row = await screen.findByRole("link", { name: /^Accounts and invitations/ });
    await waitFor(() => expect(row).toHaveTextContent("1 account"));
    expect(row).not.toHaveTextContent("1 accounts");
    await act(() => view.router.navigate({ to: "/settings/$page", params: { page: "accounts" } }));
    expect(await screen.findByText("Active today")).toBeInTheDocument();
  });
});
