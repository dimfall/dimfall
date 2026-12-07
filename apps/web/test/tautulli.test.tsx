import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { MediaTautulli } from "../src/features/admin/MediaTautulli.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const ID = "11111111-1111-4111-8111-111111111111";
const KEY = ["media-servers"] as const;
let tautulli: { url: string; error: string | null } | null = null;
const sent: unknown[] = [];

const view = () => ({
  servers: [
    {
      id: ID,
      kind: "plex",
      url: "http://192.168.1.10:32400",
      name: "Home Plex",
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
      tautulli,
    },
  ],
});

const server = setupServer(
  http.put("*/api/v1/media-servers/:id/tautulli", async ({ request }) => {
    const b = (await request.json()) as { url: string; apiKey: string };
    sent.push(b);
    tautulli = { url: b.url, error: null };
    return HttpResponse.json(view());
  }),
  http.post("*/api/v1/media-servers/:id/tautulli/test", () => {
    sent.push("test");
    return HttpResponse.json(
      { type: "about:blank#unreachable", title: "Tautulli could not be reached", status: 422 },
      { status: 422 },
    );
  }),
  http.post("*/api/v1/media-servers/:id/tautulli/import", () => {
    sent.push("import");
    return HttpResponse.json(view());
  }),
  http.delete("*/api/v1/media-servers/:id/tautulli", () => {
    sent.push("remove");
    tautulli = null;
    return HttpResponse.json(view());
  }),
  http.get("*/api/v1/media-servers", () => HttpResponse.json(view())),
);
beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  tautulli = null;
  sent.length = 0;
});

/** The section as the servers screen shows it: from the servers list it keeps up to date. */
function Harness() {
  const q = useQuery({ queryKey: KEY, queryFn: async () => view() });
  const s = q.data?.servers[0];
  return s ? <MediaTautulli server={s} serversKey={KEY} /> : null;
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

describe("Tautulli on a Plex server", () => {
  test("set up with its address and key; the key field is empty afterwards", async () => {
    const user = userEvent.setup();
    show();
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
    // Nothing to test, remove or import before it is set up.
    expect(screen.queryByRole("button", { name: "Test" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import history from Tautulli again" })).toBeNull();
    const connect = screen.getByRole("button", { name: "Connect" });
    expect(connect).toBeDisabled();
    await user.type(screen.getByLabelText(/Tautulli address/), "http://192.168.1.10:8181");
    await user.type(screen.getByLabelText(/Tautulli API key/), "abcdef123456");
    await user.click(connect);
    expect(await screen.findByText("Tautulli is connected")).toBeInTheDocument();
    expect(sent).toEqual([{ url: "http://192.168.1.10:8181", apiKey: "abcdef123456" }]);
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByLabelText(/Tautulli API key/)).toHaveValue("");
    expect(screen.getByText(/Kept safely/)).toBeInTheDocument();
  });

  test("a fault shows on the server, and a failed test says why", async () => {
    tautulli = { url: "http://192.168.1.10:8181", error: "Tautulli refused the API key" };
    const user = userEvent.setup();
    show();
    expect(
      await screen.findByText(/Last try failed: Tautulli refused the API key/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Tautulli: Tautulli could not be reached")).toBeInTheDocument();
    expect(sent).toEqual(["test"]);
  });

  test("import everyone's history again, and remove it after a second tap", async () => {
    tautulli = { url: "http://192.168.1.10:8181", error: null };
    const user = userEvent.setup();
    show();
    await user.click(
      await screen.findByRole("button", { name: "Import history from Tautulli again" }),
    );
    expect(await screen.findByText("The history is coming in again")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Tautulli" }));
    expect(sent).toEqual(["import"]);
    await user.click(screen.getByRole("button", { name: "Remove Tautulli? Viewings stay." }));
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
    expect(sent).toEqual(["import", "remove"]);
  });
});
