import { PAIRING_CODE_MS } from "@dimfall/core";
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { MediaServers } from "../src/features/admin/MediaServers.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const ID = "11111111-1111-4111-8111-111111111111";
const CODE = "K7QM-2XRA-9PTD";

const jellyfin = (over: Record<string, unknown> = {}) => ({
  id: ID,
  kind: "jellyfin",
  url: "http://192.168.1.10:8096",
  name: "Attic",
  version: "12.4.0",
  lastOkAt: "2026-12-20T10:00:00.000Z",
  lastError: null as string | null,
  links: [
    {
      userId: "me",
      userName: "Robin",
      remoteUserId: "u1",
      remoteName: "robin",
      importedAt: "2026-12-20T10:00:00.000Z",
      polledAt: "2026-12-20T10:00:00.000Z",
      writeBack: false,
      canWriteBack: true,
    },
  ],
  unmatched: 0,
  webhook: false,
  writeBackDefault: false,
  tautulli: null,
  jellystat: null,
  ...over,
});
const paired = (over: Record<string, unknown> = {}) => ({
  serverId: ID,
  pluginVersion: "0.1.0",
  serverVersion: "12.4.0",
  pairedAt: "2026-12-20T10:00:00.000Z",
  statusAt: "2026-12-20T10:00:00.000Z",
  lastEventAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  waiting: 0,
  unhandled: 0,
  playing: 0,
  clockSkewSeconds: 0,
  problem: null as string | null,
  ...over,
});

let servers: ReturnType<typeof jellyfin>[] = [];
let plugins: ReturnType<typeof paired>[] = [];
let looks = 0;
const sent: unknown[] = [];

const server = setupServer(
  http.get("*/api/v1/media-servers", () => HttpResponse.json({ servers })),
  http.get("*/api/v1/media-servers/unmatched", () => HttpResponse.json({ items: [] })),
  http.get("*/api/v1/media-servers/jellyfin-plugin", () => {
    looks++;
    return HttpResponse.json({ plugins });
  }),
  http.post("*/api/v1/media-servers/jellyfin-plugin/code", async ({ request }) => {
    sent.push({ code: await request.json() });
    return HttpResponse.json({
      code: CODE,
      expiresAt: new Date(Date.now() + PAIRING_CODE_MS).toISOString(),
    });
  }),
  http.delete("*/api/v1/media-servers/jellyfin-plugin/code", () => {
    sent.push("revoke");
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete("*/api/v1/media-servers/:id/jellyfin-plugin", () => {
    sent.push("disconnect");
    plugins = [];
    return HttpResponse.json({ plugins });
  }),
  http.put("*/api/v1/media-servers/:id/link-defaults", async ({ request }) => {
    const b = (await request.json()) as { writeBack: boolean };
    sent.push(b);
    servers = [jellyfin({ writeBackDefault: b.writeBack })];
    return HttpResponse.json({ servers });
  }),
  http.get("*/api/v1/admin/users", () => HttpResponse.json({ users: [], nextOffset: null })),
  http.get("*/api/v1/instance/settings", () =>
    HttpResponse.json({
      publicUrl: { value: "https://tv.example.com", fromEnv: false },
      trustedProxies: { value: [], fromEnv: false },
    }),
  ),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});
afterAll(() => server.close());
beforeEach(() => {
  servers = [jellyfin()];
  plugins = [];
  looks = 0;
  sent.length = 0;
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MediaServers />
      </ToastProvider>
    </QueryClientProvider>,
  );
}
const makeCode = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole("button", { name: "Make a code" }));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("pairing the Jellyfin plugin", () => {
  test("the code with the address, the minutes left and copy buttons; kept nowhere", async () => {
    const user = userEvent.setup();
    show();
    await makeCode(user);
    expect(await screen.findByText(CODE)).toBeInTheDocument();
    expect(await screen.findByText("https://tv.example.com")).toBeInTheDocument();
    expect(screen.getByText(/for 10 more minutes/)).toBeInTheDocument();
    expect(screen.getByText("K 7 Q M , 2 X R A , 9 P T D")).toHaveClass("sr-only");
    // A server that works gets a code that says nothing about where it may live.
    expect(sent).toEqual([{ code: {} }]);
    await user.click(screen.getByRole("button", { name: "Copy the code" }));
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(CODE);
    expect(JSON.stringify({ ...localStorage }) + location.href).not.toContain(CODE);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Make a code" })).toHaveFocus());
    expect(screen.queryByText(CODE)).toBeNull();
    expect(sent).toEqual([{ code: {} }, "revoke"]);
  });

  test("the line that says where to type gets the focus", async () => {
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await waitFor(() => expect(screen.getByText(/In Jellyfin, under Dashboard/)).toHaveFocus());
  });

  test("a cancel that fails says so and keeps the code", async () => {
    server.use(
      http.delete("*/api/v1/media-servers/jellyfin-plugin/code", () =>
        HttpResponse.json({ code: "internal" }, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await screen.findByText(CODE);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/could not be cancelled/)).toBeInTheDocument();
    expect(screen.getByText(CODE)).toBeInTheDocument();
  });

  test("a copy that the browser refuses says how to copy by hand", async () => {
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await screen.findByText(CODE);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("plain http"));
    await user.click(screen.getByRole("button", { name: "Copy the code" }));
    expect(await screen.findByText(/Press and hold to select it/)).toBeInTheDocument();
    // The spoken form is not part of what a selection of the box takes.
    expect(screen.getByText(CODE).textContent).toBe(CODE);
  });

  test("an address only this machine can reach is warned about", async () => {
    server.use(
      http.get("*/api/v1/instance/settings", () =>
        HttpResponse.json({
          publicUrl: { value: "http://127.0.0.1:8080", fromEnv: false },
          trustedProxies: { value: [], fromEnv: false },
        }),
      ),
    );
    const user = userEvent.setup();
    show();
    await makeCode(user);
    expect(await screen.findByText(/Jellyfin may not be able to reach/)).toBeInTheDocument();
  });

  test("no address is shown until the settings are in", async () => {
    server.use(http.get("*/api/v1/instance/settings", () => new Promise<never>(() => {})));
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await screen.findByText(CODE);
    expect(screen.queryByRole("button", { name: "Copy the address" })).toBeNull();
    expect(screen.queryByText("Address")).toBeNull();
  });

  test("offline with a code open says when it looks again", async () => {
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await screen.findByText(CODE);
    onlineManager.setOnline(false);
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
  });

  test("the install link goes to the plugin's own page", async () => {
    show();
    expect(await screen.findByRole("link", { name: "How to install it" })).toHaveAttribute(
      "href",
      "https://github.com/dimfall/dimfall-jellyfin-plugin",
    );
  });

  test("connected while nobody is linked asks to choose who is who", async () => {
    servers = [jellyfin({ links: [] })];
    plugins = [paired()];
    show();
    const line = await screen.findByText("Connected. Now choose who is who under People.");
    expect(line).not.toHaveClass("text-success");
    expect(screen.queryByText(/last viewing/)).toBeNull();
  });

  test("a second server is added below, and Cancel closes the form and takes the code back", async () => {
    const user = userEvent.setup();
    show();
    const add = await screen.findByRole("button", { name: "Connect another server" });
    const attic = screen.getByRole("region", { name: "Attic" });
    expect(attic.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(add);
    const heading = screen.getByRole("heading", { name: "Connect a server" });
    await waitFor(() => expect(heading).toHaveFocus());
    const form = heading.parentElement?.parentElement as HTMLElement;
    await user.click(within(form).getByRole("button", { name: "Make a code" }));
    await screen.findByText(CODE);
    // The heading's Cancel, not the code's.
    await user.click(within(heading.parentElement as HTMLElement).getByRole("button"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Connect another server" })).toHaveFocus(),
    );
    expect(sent).toEqual([{ code: {} }, "revoke"]);
  });

  test("an expired code says so and a new one can be made", async () => {
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await screen.findByText(CODE);
    const later = Date.now() + PAIRING_CODE_MS + 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect(await screen.findByText("This code has expired.")).toHaveAttribute("role", "status");
    expect(screen.queryByText(CODE)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Make a new code" }));
    expect(await screen.findByText(CODE)).toBeInTheDocument();
    expect(sent).toHaveLength(2);
  });

  test("it notices that Jellyfin has connected, says so and moves focus there", async () => {
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await screen.findByText(CODE);
    plugins = [paired()];
    expect(
      await screen.findByText("Attic has connected", {}, { timeout: 6000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText(CODE)).toBeNull();
    const state = screen.getByText("Connected, last viewing 12 minutes ago");
    await waitFor(() => expect(state).toHaveFocus());
  }, 15_000);

  test("it only looks while a code is open and the page is visible", async () => {
    const user = userEvent.setup();
    show();
    await makeCode(user);
    await screen.findByText(CODE);
    focusManager.setFocused(false);
    const hidden = looks;
    await pause(3500);
    expect(looks).toBe(hidden);
    focusManager.setFocused(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const closed = looks;
    await pause(3500);
    expect(looks).toBe(closed);
  }, 15_000);

  test("a first server can be connected by a code, next to the API key", async () => {
    servers = [];
    const user = userEvent.setup();
    show();
    expect(await screen.findByLabelText("API key")).toBeInTheDocument();
    await makeCode(user);
    expect(await screen.findByText(CODE)).toBeInTheDocument();
    expect(sent).toEqual([{ code: {} }]);
    servers = [jellyfin()];
    plugins = [paired({ lastEventAt: null })];
    expect(
      await screen.findByText("Attic has connected", {}, { timeout: 6000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("Connected, nothing played yet")).toBeInTheDocument();
  }, 15_000);

  test("a server that may have moved is paired again with a code for that server", async () => {
    servers = [jellyfin({ lastError: "Jellyfin could not be reached" })];
    plugins = [paired()];
    const user = userEvent.setup();
    show();
    expect(await screen.findByText(/moved to another address/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pair again" }));
    expect(await screen.findByText(CODE)).toBeInTheDocument();
    expect(sent).toEqual([{ code: { serverId: ID } }]);
  });

  test("a plugin problem is in ink, not red", async () => {
    plugins = [paired({ problem: "outdated" })];
    show();
    expect(await screen.findByText("The plugin is too old")).toHaveClass("text-ink");
  });

  test.each([
    [{ problem: "outdated" }, "The plugin is too old", /Update it in Jellyfin/],
    [
      { problem: "silent", statusAt: "2020-01-01T10:00:00.000Z" },
      /Last heard from/,
      /can it reach Dimfall/,
    ],
    [
      { problem: "clock", clockSkewSeconds: -600 },
      "The clocks are 10 minutes apart",
      /set their time automatically/,
    ],
    [{ unhandled: 2, waiting: 3 }, /2 viewings have arrived/, /3 waiting in Jellyfin/],
  ])("what is wrong is said calmly, with what to do: %o", async (over, line, hint) => {
    plugins = [paired(over)];
    show();
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.getByText(hint)).toBeInTheDocument();
    // Only a silent plugin is worth pairing again on a server that otherwise works.
    expect(screen.queryByRole("button", { name: "Pair again" }) !== null).toBe(
      (over as { problem?: string }).problem === "silent",
    );
  });

  test("disconnecting asks first and says that nothing is lost", async () => {
    plugins = [paired()];
    const user = userEvent.setup();
    show();
    const button = await screen.findByRole("button", { name: "Disconnect the plugin" });
    await user.click(button);
    const ask = screen.getByRole("alert");
    expect(within(ask).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Disconnect the plugin" })).toBeNull();
    expect(ask).toHaveTextContent("keeps looking every five minutes, and nothing is lost");
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([]);
    const back = screen.getByRole("button", { name: "Disconnect the plugin" });
    await waitFor(() => expect(back).toHaveFocus());
    await user.click(back);
    expect(button).not.toBeInTheDocument();
    await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("The plugin is disconnected")).toBeInTheDocument();
    expect(sent).toEqual(["disconnect"]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Make a code" })).toHaveFocus());
  });

  test("with a working plugin the webhook is said to be unneeded, and stays", async () => {
    plugins = [paired()];
    const user = userEvent.setup();
    show();
    await screen.findByText(/Connected, last viewing/);
    await user.click(screen.getByRole("button", { name: "Show more sources" }));
    expect(screen.getByText(/the webhook is not needed/)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Webhook" })).toBeInTheDocument();
    expect(screen.getByText("Playback Reporting")).toBeInTheDocument();
  });

  test("Emby has no plugin card", async () => {
    servers = [jellyfin({ kind: "emby", name: "Shed" })];
    show();
    expect(await screen.findByText("Webhook off")).toBeInTheDocument();
    expect(screen.queryByText("Dimfall plugin")).toBeNull();
    expect(screen.queryByRole("button", { name: "Make a code" })).toBeNull();
  });

  test("a plugin status that cannot be loaded can be tried again", async () => {
    let failing = true;
    server.use(
      http.get("*/api/v1/media-servers/jellyfin-plugin", () =>
        failing
          ? HttpResponse.json({ code: "internal" }, { status: 500 })
          : HttpResponse.json({ plugins: [] }),
      ),
    );
    const user = userEvent.setup();
    show();
    const alert = await screen.findByRole("alert");
    failing = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Make a code" })).toBeInTheDocument();
  });

  test("the starting value for new links saves at once and can be undone", async () => {
    const user = userEvent.setup();
    show();
    const toggle = await screen.findByRole("switch", { name: "Also mark as played on Attic" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(toggle).toBeChecked();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(sent).toEqual([{ writeBack: true }, { writeBack: false }]);
  });
});
