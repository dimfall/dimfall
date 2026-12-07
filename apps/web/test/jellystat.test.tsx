import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { MediaJellystat } from "../src/features/admin/MediaJellystat.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const ID = "11111111-1111-4111-8111-111111111111";
const KEY = ["media-servers"] as const;
let jellystat: { url: string; error: string | null } | null = null;
const sent: unknown[] = [];

const view = () => ({
  servers: [
    {
      id: ID,
      kind: "jellyfin",
      url: "http://192.168.1.10:8096",
      name: "Home Jellyfin",
      version: "1.41.0",
      lastOkAt: "2026-11-21T10:00:00.000Z",
      lastError: null,
      links: [
        {
          userId: "me",
          userName: "Robin",
          remoteUserId: "1",
          remoteName: "robin",
          importedAt: "2026-11-21T10:00:00.000Z",
          polledAt: "2026-11-21T10:00:00.000Z",
          writeBack: false,
          canWriteBack: true,
        },
      ],
      unmatched: 0,
      webhook: false,
      jellystat,
    },
  ],
});

const server = setupServer(
  http.put("*/api/v1/media-servers/:id/jellystat", async ({ request }) => {
    const b = (await request.json()) as { url: string; apiKey: string };
    sent.push(b);
    jellystat = { url: b.url, error: null };
    return HttpResponse.json(view());
  }),
  http.post("*/api/v1/media-servers/:id/jellystat/test", () => {
    sent.push("test");
    return HttpResponse.json(
      { type: "about:blank#unreachable", title: "Jellystat could not be reached", status: 422 },
      { status: 422 },
    );
  }),
  http.post("*/api/v1/media-servers/:id/jellystat/import", () => {
    sent.push("import");
    return HttpResponse.json(view());
  }),
  http.delete("*/api/v1/media-servers/:id/jellystat", () => {
    sent.push("remove");
    jellystat = null;
    return HttpResponse.json(view());
  }),
  http.get("*/api/v1/media-servers", () => HttpResponse.json(view())),
);
beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  jellystat = null;
  sent.length = 0;
});

/** The section as the servers screen shows it: from the servers list it keeps up to date. */
function Harness() {
  const q = useQuery({ queryKey: KEY, queryFn: async () => view() });
  const s = q.data?.servers[0];
  return s ? <MediaJellystat server={s} serversKey={KEY} /> : null;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <Harness />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("Jellystat on a Jellyfin server", () => {
  test("set up with its address and key; the key field is empty afterwards", async () => {
    const user = userEvent.setup();
    show();
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
    // Nothing to test, remove or import before it is set up.
    expect(screen.queryByRole("button", { name: "Test" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Import history from Jellystat again" }),
    ).toBeNull();
    const connect = screen.getByRole("button", { name: "Connect" });
    expect(connect).toBeDisabled();
    await user.type(screen.getByLabelText(/Jellystat address/), "http://192.168.1.10:3000");
    await user.type(screen.getByLabelText(/Jellystat API key/), "abcdef123456");
    await user.click(connect);
    expect(await screen.findByText("Jellystat is connected")).toBeInTheDocument();
    expect(sent).toEqual([{ url: "http://192.168.1.10:3000", apiKey: "abcdef123456" }]);
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByLabelText(/Jellystat API key/)).toHaveValue("");
    expect(screen.getByText(/Kept safely/)).toBeInTheDocument();
  });

  test("a fault shows on the server, and a failed test says why", async () => {
    jellystat = { url: "http://192.168.1.10:3000", error: "Jellystat refused the API key" };
    const user = userEvent.setup();
    show();
    expect(
      await screen.findByText(/Last try failed: Jellystat refused the API key/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Test" }));
    expect(
      await screen.findByText("Jellystat: Jellystat could not be reached"),
    ).toBeInTheDocument();
    expect(sent).toEqual(["test"]);
  });

  test("import everyone's history again, and remove it after a second tap", async () => {
    jellystat = { url: "http://192.168.1.10:3000", error: null };
    const user = userEvent.setup();
    show();
    await user.click(
      await screen.findByRole("button", { name: "Import history from Jellystat again" }),
    );
    // Nothing is sent before it is confirmed, and cancelling sends nothing.
    expect(sent).toEqual([]);
    expect(
      screen.getByText(/viewings no longer found are removed, ones added by hand stay/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Import history from Jellystat again" }));
    await user.click(screen.getByRole("button", { name: "Import history from Jellystat again" }));
    expect(await screen.findByText("The history is coming in again")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Jellystat" }));
    expect(sent).toEqual(["import"]);
    await user.click(screen.getByRole("button", { name: "Remove Jellystat? Viewings stay." }));
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
    expect(sent).toEqual(["import", "remove"]);
  });
});
