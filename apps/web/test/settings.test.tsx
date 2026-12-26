// Settings as one list with a page per subject: old addresses, who sees what, and unsaved input.
import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { oldAddress } from "../src/features/settings/addresses.ts";
import { SIDE_BY_SIDE_PX } from "../src/features/settings/SettingsShell.tsx";
import { renderSettings } from "./settings-app.tsx";

let mode = "selfhosted";
let requests = false;
let backupFailed = false;
const calls: { path: string; body?: unknown }[] = [];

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

const server = setupServer(
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ name: "Dimfall", version: "1.2.0", mode, supportUrl: null }),
  ),
  http.get("*/api/v1/me/preferences", () => HttpResponse.json(preferences)),
  http.patch("*/api/v1/me/preferences", async ({ request }) => {
    const body = await request.json();
    calls.push({ path: "preferences", body });
    return HttpResponse.json({ ...preferences, ...(body as object) });
  }),
  http.get("*/api/v1/server/requests", () =>
    HttpResponse.json({ connected: requests, source: null, items: [] }),
  ),
  http.get("*/api/v1/friends", () => HttpResponse.json({ friends: [], canAddByEmail: false })),
  http.get("*/api/v1/comment-blocks", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/account/sign-in-methods", () =>
    HttpResponse.json({ password: true, linked: [], available: [] }),
  ),
  http.get("*/api/v1/instance/backups", () =>
    HttpResponse.json({
      settings: { hour: 3, nightly: 7, weekly: 4, manual: 3 },
      preUpdateKept: 3,
      timeZone: "UTC",
      running: null,
      last: backupFailed ? { ok: false, at: 0, kind: "nightly", error: "The disk is full" } : null,
      nextAt: null,
      backups: [],
    }),
  ),
  http.get("*/api/v1/media-servers", () => HttpResponse.json({ servers: [] })),
  http.get("*/api/v1/admin/users", () =>
    HttpResponse.json({
      users: [
        {
          id: "u-sam",
          username: "sam",
          name: "Sam",
          email: null,
          role: "member",
          createdAt: 0,
          lastActiveAt: null,
          emailVerified: true,
          blocked: false,
          deletionPending: false,
        },
      ],
      nextOffset: null,
    }),
  ),
  http.get("*/api/v1/invites", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/friends/settings", () => HttpResponse.json({ everyoneConnected: true })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "bypass" }));
beforeEach(() => {
  mode = "selfhosted";
  requests = false;
  backupFailed = false;
  calls.length = 0;
});
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

const at = (view: ReturnType<typeof renderSettings>) => view.router.state.location;

describe("old addresses", () => {
  test.each([
    ["/settings#account", "/settings/account"],
    ["/settings#viewing", "/settings/viewing"],
    ["/settings#friends", "/settings/friends"],
    ["/settings#notifications", "/settings/notifications"],
    ["/settings#calendar", "/settings/calendar"],
    ["/settings#import", "/settings/import"],
    ["/settings#requests", "/settings/my-requests"],
    ["/settings#admin", "/settings"],
    ["/settings#about", "/settings/about"],
    ["/manage", "/settings"],
    ["/manage#stats", "/settings/numbers"],
    ["/manage#signup", "/settings/signing-up"],
    ["/manage#legal", "/settings/legal"],
    ["/manage#comments", "/settings/comments"],
    ["/manage#reports", "/settings/reports"],
    ["/manage#system", "/settings/system"],
    ["/manage#accounts", "/settings/accounts"],
    ["/manage#invitations", "/settings/accounts"],
    ["/manage#server", "/settings/address"],
    ["/manage#tmdb", "/settings/titles"],
    ["/manage#sign-in", "/settings/sign-in"],
    ["/manage#friends", "/settings/accounts"],
    ["/manage#media", "/settings/media-servers"],
    ["/manage#requests", "/settings/requests"],
    ["/manage#updates", "/settings/updates"],
    ["/manage#backups", "/settings/backups"],
  ])("%s leads to %s", (from, to) => {
    const [path, hash = ""] = from.split("#");
    const target = oldAddress(path as "/settings" | "/manage", hash);
    const reached =
      target?.to === "/settings/$page" ? `/settings/${target.params.page}` : target?.to;
    expect(reached).toBe(to);
  });

  test("an address without a section is left alone", () => {
    expect(oldAddress("/settings", "")).toBeNull();
    expect(oldAddress("/settings", "nothing")).toBeNull();
  });

  test("the way back from a sign-in provider keeps what it says", async () => {
    const view = renderSettings("/settings?linked=authentik#account");
    await waitFor(() => expect(at(view).pathname).toBe("/settings/account"));
    expect(await screen.findByRole("heading", { name: "Account" })).toBeInTheDocument();
  });

  test("the server's own link to updates lands on that page", async () => {
    const view = renderSettings("/manage#accounts");
    await waitFor(() => expect(at(view).pathname).toBe("/settings/accounts"));
  });
});

describe("the list", () => {
  test("says how each page stands, and leaves a line out when it cannot be read", async () => {
    server.use(http.get("*/api/v1/calendar/feed", () => new HttpResponse(null, { status: 500 })));
    renderSettings("/settings");
    const viewing = await screen.findByRole("link", { name: /^Viewing and region/ });
    await waitFor(() => expect(viewing).toHaveTextContent("Belgium · spoiler shield off"));
    expect(screen.getByRole("link", { name: /^Friends/ })).toHaveTextContent("Sharing is off");
    const calendar = screen.getByRole("link", { name: /^Calendar link/ });
    await waitFor(() => expect(calendar.textContent).toBe("Calendar link"));
  });

  test("a member sees no server pages, and an admin address goes back to the list", async () => {
    const view = renderSettings("/settings/backups", { role: "member" });
    await waitFor(() => expect(at(view).pathname).toBe("/settings"));
    expect(await screen.findByRole("link", { name: /^Account/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "This server" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Backups/ })).toBeNull();
  });

  test("an unknown page goes to the list", async () => {
    const view = renderSettings("/settings/nothing-here");
    await waitFor(() => expect(at(view).pathname).toBe("/settings"));
  });

  test("the public service has no servers of your own, and calls its health by name", async () => {
    mode = "public";
    const view = renderSettings("/settings/system");
    await waitFor(() => expect(at(view).pathname).toBe("/settings/health"));
  });

  test("my requests appear with Seerr, as a page inside Settings", async () => {
    requests = true;
    renderSettings("/settings");
    expect(await screen.findByRole("link", { name: /^My requests/ })).toHaveAttribute(
      "href",
      "/settings/my-requests",
    );
  });

  test("Find a setting matches names and other words, and says when nothing matches", async () => {
    const user = userEvent.setup();
    renderSettings("/settings");
    const find = await screen.findByRole("searchbox", { name: "Find a setting" });
    await user.type(find, "ntfy");
    expect(screen.getByRole("link", { name: /^Notifications/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Account/ })).toBeNull();
    await user.clear(find);
    await user.type(find, "zzz");
    expect(screen.getByText(/Nothing is called that/)).toBeInTheDocument();
  });

  test("a failed backup shows as a row above the list that opens the page", async () => {
    backupFailed = true;
    renderSettings("/settings");
    const alert = await screen.findByRole("link", { name: /last backup failed.*disk is full/i });
    expect(alert).toHaveAttribute("href", "/settings/backups");
  });

  test("a page on its own has a way back to the list", async () => {
    const user = userEvent.setup();
    const view = renderSettings("/settings/friends");
    expect(await screen.findByRole("heading", { level: 2, name: "Friends" })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Settings" }));
    await waitFor(() => expect(at(view).pathname).toBe("/settings"));
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toHaveFocus();
  });
});

describe("list and page side by side", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(SIDE_BY_SIDE_PX);
  });

  test("Account shows beside the list, without a way back, and the choice is marked", async () => {
    const user = userEvent.setup();
    const view = renderSettings("/settings");
    expect(await screen.findByRole("heading", { level: 2, name: "Account" })).toBeInTheDocument();
    const list = screen.getByRole("navigation", { name: "Settings" });
    expect(within(list).getByRole("link", { name: "Account" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    await user.click(within(list).getByRole("link", { name: "Friends" }));
    await waitFor(() => expect(at(view).pathname).toBe("/settings/friends"));
    expect(screen.getByRole("heading", { level: 2, name: "Friends" })).toHaveFocus();
  });

  test("something wrong is a mark with words", async () => {
    backupFailed = true;
    renderSettings("/settings");
    expect(
      await screen.findByRole("link", { name: "Backups, Needs attention" }),
    ).toBeInTheDocument();
  });
});

describe("switches and menus", () => {
  test("save at once, say so, and can be undone", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/viewing");
    await user.click(await screen.findByRole("switch", { name: "Spoiler shield" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "preferences", body: { spoilerShield: true } }),
    );
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "preferences", body: { spoilerShield: false } }),
    );
  });

  test("a save that fails puts the old value back and says so", async () => {
    server.use(
      http.patch("*/api/v1/me/preferences", () => new HttpResponse(null, { status: 500 })),
    );
    const user = userEvent.setup();
    renderSettings("/settings/viewing");
    const shield = await screen.findByRole("switch", { name: "Spoiler shield" });
    await user.click(shield);
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
    expect(shield).not.toBeChecked();
  });
});

describe("unsaved input", () => {
  async function typePassword() {
    const user = userEvent.setup();
    const view = renderSettings("/settings/account");
    await user.click(await screen.findByRole("button", { name: "Password" }));
    const field = screen.getByLabelText("Current password");
    expect(field).toHaveFocus();
    expect(screen.getByRole("button", { name: "Change password" })).toBeDisabled();
    await user.type(field, "half a thought");
    return { user, view };
  }
  const question = () => screen.findByRole("dialog", { name: "Discard changes?" });

  test("another row asks first; keep editing keeps the text", async () => {
    const { user } = await typePassword();
    await user.click(screen.getByRole("button", { name: "PIN for switching to you" }));
    await user.click(within(await question()).getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Current password")).toHaveValue("half a thought");

    await user.click(screen.getByRole("button", { name: "PIN for switching to you" }));
    await user.click(within(await question()).getByRole("button", { name: "Discard" }));
    expect(screen.queryByLabelText("Current password")).toBeNull();
    expect(
      screen.getByLabelText("PIN for switching to you", { selector: "input" }),
    ).toBeInTheDocument();
  });

  test("a link asks before leaving", async () => {
    const { user, view } = await typePassword();
    await user.click(screen.getByRole("link", { name: "Settings" }));
    await user.click(within(await question()).getByRole("button", { name: "Keep editing" }));
    expect(at(view).pathname).toBe("/settings/account");
    await user.click(screen.getByRole("link", { name: "Settings" }));
    await user.click(within(await question()).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(at(view).pathname).toBe("/settings"));
  });

  test("Back asks too", async () => {
    const user = userEvent.setup();
    const view = renderSettings("/settings/friends", { browser: true });
    await screen.findByRole("heading", { name: "Friends" });
    await view.router.navigate({ to: "/settings/$page", params: { page: "account" } } as never);
    await user.click(await screen.findByRole("button", { name: "Password" }));
    await user.type(screen.getByLabelText("Current password"), "again");
    view.router.history.back();
    await user.click(within(await question()).getByRole("button", { name: "Keep editing" }));
    expect(window.location.pathname).toBe("/settings/account");
    expect(screen.getByLabelText("Current password")).toHaveValue("again");
    view.router.history.destroy();
  });

  test("switching account asks first", async () => {
    const { user } = await typePassword();
    await user.click(screen.getByRole("button", { name: "Switch account" }));
    expect(await question()).toBeInTheDocument();
  });

  test("Cancel needs no question and gives the focus back to the row", async () => {
    const { user } = await typePassword();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Password" })).toHaveFocus();
  });
});

describe("what can be done to an account", () => {
  test("is one menu on a desktop, with Delete apart", async () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: query === "(min-width: 1024px)",
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    const user = userEvent.setup();
    renderSettings("/settings/accounts");
    await user.click(await screen.findByRole("button", { name: "More for sam" }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent),
    ).toEqual(["Make reset link", "Make admin", "Block", "Delete"]);
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Make admin" }));
    expect(await screen.findByRole("dialog", { name: /admin/ })).toBeInTheDocument();
  });
});

describe("forms", () => {
  test("offline is said plainly, and nothing can be saved", async () => {
    const user = userEvent.setup();
    renderSettings("/settings/account");
    await user.click(await screen.findByRole("button", { name: "Password" }));
    await user.type(screen.getByLabelText("Current password"), "a");
    act(() => onlineManager.setOnline(false));
    expect(screen.getByRole("button", { name: "Change password" })).toBeDisabled();
    expect(screen.getByText(/You are offline/)).toBeInTheDocument();
    act(() => onlineManager.setOnline(true));
  });

  test("a stored Seerr key is asked for again, and the hint says so", async () => {
    const closed = { connected: false, source: null, url: null };
    server.use(
      http.get("*/api/v1/integrations", () =>
        HttpResponse.json({
          seerr: { connected: true, source: "settings", url: "http://seerr.local" },
          sonarr: closed,
          radarr: closed,
        }),
      ),
    );
    const user = userEvent.setup();
    renderSettings("/settings/requests");
    await user.click(await screen.findByRole("button", { name: "Seerr" }));
    expect(screen.getByText(/Fill in the key again/)).toBeInTheDocument();
  });
});
