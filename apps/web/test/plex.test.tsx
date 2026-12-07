import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { MyPlex } from "../src/features/settings/MyPlex.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const ID = "11111111-1111-4111-8111-111111111111";
let linked = false;
let checks = 0;

const view = () => ({
  servers: [
    {
      id: ID,
      kind: "plex",
      name: "Home Plex",
      link: linked
        ? {
            remoteName: "ann",
            importedAt: "2026-10-25T10:00:00.000Z",
            error: null,
            writeBack: false,
            canWriteBack: true,
          }
        : null,
    },
  ],
});

const server = setupServer(
  http.get("*/api/v1/me/media-servers", () => HttpResponse.json(view())),
  http.post("*/api/v1/me/media-servers/:id/plex-pin", () =>
    HttpResponse.json({ pinId: 77, authUrl: "https://app.plex.tv/auth#?code=ABCD" }),
  ),
  http.post("*/api/v1/me/media-servers/:id/plex-pin/:pinId", () => {
    checks++;
    // Approved on the second look.
    linked = checks >= 2;
    return HttpResponse.json({ linked });
  }),
);
beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("my Plex account", () => {
  test("sign in at Plex in a new tab; the page notices the approval and shows the link", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MyPlex />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Not linked")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Link my Plex account" }));
    const open = await screen.findByRole("link", { name: /Sign in at Plex/ });
    expect(open).toHaveAttribute("href", "https://app.plex.tv/auth#?code=ABCD");
    expect(open).toHaveAttribute("target", "_blank");
    expect(await screen.findByText("Linked as ann", {}, { timeout: 6000 })).toBeInTheDocument();
  }, 15_000);

  test("an account the admin linked on the server: who I am there, and no write back", async () => {
    server.use(
      http.get("*/api/v1/me/media-servers", () =>
        HttpResponse.json({
          servers: [
            {
              id: ID,
              kind: "plex",
              name: "Home Plex",
              link: {
                remoteName: "Kid",
                importedAt: "2026-11-21T10:00:00.000Z",
                error: null,
                writeBack: false,
                canWriteBack: false,
              },
            },
          ],
        }),
      ),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MyPlex />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Linked as Kid")).toBeInTheDocument();
    expect(screen.getByText(/that needs your own Plex sign-in/)).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  test("without a Plex server there is nothing to show", async () => {
    server.use(http.get("*/api/v1/me/media-servers", () => HttpResponse.json({ servers: [] })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MyPlex />
        </ToastProvider>
      </QueryClientProvider>,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(container.textContent).toBe("");
  });

  test("a Jellyfin server the admin linked me to: who I am there, and write back on request", async () => {
    let on = false;
    const sent: unknown[] = [];
    const jellyfin = () => ({
      servers: [
        {
          id: ID,
          kind: "jellyfin",
          name: "Home",
          link: {
            remoteName: "robin",
            importedAt: "2026-10-25T10:00:00.000Z",
            error: null,
            writeBack: on,
            canWriteBack: true,
          },
        },
      ],
    });
    server.use(
      http.get("*/api/v1/me/media-servers", () => HttpResponse.json(jellyfin())),
      http.put("*/api/v1/me/media-servers/:id/write-back", async ({ request }) => {
        const b = (await request.json()) as { on: boolean };
        sent.push(b);
        on = b.on;
        return HttpResponse.json(jellyfin());
      }),
    );
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MyPlex />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Linked as robin")).toBeInTheDocument();
    // Nothing about Plex, and no Plex sign-in for a Jellyfin server.
    expect(screen.queryByRole("button", { name: "Link my Plex account" })).toBeNull();
    expect(screen.queryByText(/Link your own Plex account/)).toBeNull();
    const toggle = screen.getByRole("switch", { name: "Also mark on Home" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(sent).toEqual([{ on: true }]);
    expect(await screen.findByRole("switch", { name: "Also mark on Home" })).toBeChecked();
  });
});
