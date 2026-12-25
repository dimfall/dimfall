import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { MediaServers } from "../src/features/admin/MediaServers.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

type Link = {
  userId: string;
  userName: string;
  remoteUserId: string;
  remoteName: string;
  importedAt: string | null;
  polledAt: string | null;
  canWriteBack: boolean;
};
let servers: unknown[] = [];
let links: Link[] = [];
const waitingFilm = () => ({
  serverId: "11111111-1111-4111-8111-111111111111",
  userId: "me",
  userName: "Robin",
  itemId: "x1",
  label: "Nothing Real (1901)",
  reason: "title",
  seenAt: "2026-10-25T10:00:00.000Z",
  kind: "movie",
  search: { title: "Nothing Real", year: 1901 },
});
let queue: unknown[] = [waitingFilm()];
const sent: unknown[] = [];
let hookOn = false;
const film = (key: string, title: string, year: number, kind = "movie") => ({
  key,
  kind,
  title,
  year,
  overview: "",
  posterPath: null,
  voteAverage: null,
});

const home = () => ({
  id: "11111111-1111-4111-8111-111111111111",
  kind: "jellyfin",
  url: "http://192.168.1.10:8096",
  name: "Home",
  version: "12.3.0",
  lastOkAt: "2026-10-25T10:00:00.000Z",
  lastError: null,
  links,
  unmatched: queue.length,
  webhook: hookOn,
  writeBackDefault: false,
});

const server = setupServer(
  http.get("*/api/v1/media-servers", () => HttpResponse.json({ servers })),
  http.get("*/api/v1/media-servers/jellyfin-plugin", () => HttpResponse.json({ plugins: [] })),
  http.post("*/api/v1/media-servers", async ({ request }) => {
    sent.push(await request.json());
    servers = [home()];
    return HttpResponse.json({ servers });
  }),
  http.get("*/api/v1/media-servers/unmatched", () => HttpResponse.json({ items: queue })),
  http.post("*/api/v1/media-servers/:id/unmatched/:userId/:itemId/ignore", () => {
    queue = [];
    return HttpResponse.json({ items: queue });
  }),
  http.get("*/api/v1/search", ({ request }) => {
    sent.push({ search: new URL(request.url).searchParams.get("q") });
    return HttpResponse.json({
      items: [
        film("movie:20", "Nothing Real", 1999),
        film("tv:30", "Nothing Real", 1901, "tv"),
        film("movie:10", "Nothing Real", 1901),
      ],
    });
  }),
  http.post("*/api/v1/media-servers/:id/unmatched/:userId/:itemId/match", async ({ request }) => {
    sent.push(await request.json());
    queue = [];
    return HttpResponse.json({ items: queue });
  }),
  http.get("*/api/v1/media-servers/:id/webhook", ({ params }) =>
    HttpResponse.json(
      hookOn
        ? {
            path: `/hooks/media/${params.id}/s3cret`,
            url: `https://dimfall.lan/hooks/media/${params.id}/s3cret`,
          }
        : { path: null, url: null },
    ),
  ),
  http.put("*/api/v1/media-servers/:id/webhook", async ({ request, params }) => {
    const b = (await request.json()) as { on: boolean };
    sent.push({ webhook: b.on });
    hookOn = b.on;
    servers = [home()];
    return HttpResponse.json(
      hookOn
        ? {
            path: `/hooks/media/${params.id}/s3cret`,
            url: `https://dimfall.lan/hooks/media/${params.id}/s3cret`,
          }
        : { path: null, url: null },
    );
  }),
  http.get("*/api/v1/media-servers/:id/users", () =>
    HttpResponse.json({
      users: [
        { id: "u1", name: "robin" },
        { id: "u2", name: "sam" },
      ],
    }),
  ),
  http.put("*/api/v1/media-servers/:id/links/:userId", async ({ request, params }) => {
    const b = (await request.json()) as { remoteUserId: string };
    links = [
      {
        userId: params.userId as string,
        userName: "Robin",
        remoteUserId: b.remoteUserId,
        remoteName: "robin",
        importedAt: null,
        polledAt: null,
        canWriteBack: true,
      },
    ];
    servers = [home()];
    return HttpResponse.json({ servers });
  }),
  http.get("*/api/v1/admin/users", () =>
    HttpResponse.json({
      users: [
        {
          id: "me",
          name: "Robin",
          username: "robin",
          email: null,
          role: "admin",
          banned: false,
          createdAt: "2026-01-01T00:00:00.000Z",
          lastSeenAt: null,
        },
      ],
      nextOffset: null,
    }),
  ),
);
beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MediaServers />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("Jellyfin and Emby", () => {
  test("connect a server, link a person, see the history come in, and clear the queue", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.type(await screen.findByLabelText("Address"), "http://192.168.1.10:8096");
    await user.type(screen.getByLabelText("API key"), "abcdef123456");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(sent).toEqual([
      { kind: "jellyfin", url: "http://192.168.1.10:8096", apiKey: "abcdef123456" },
    ]);
    expect(await screen.findByText("Home")).toBeInTheDocument();
    expect(screen.getByText("Working")).toBeInTheDocument();
    // A system state is a semantic colour with an icon, not the amber brand colour.
    expect(screen.getByText("Working").closest("span")).toHaveClass("text-success");
    // Red waits for the question.
    expect(screen.getByRole("button", { name: "Disconnect" })).not.toHaveClass("text-danger!");

    await user.click(
      await screen.findByRole("button", { name: "Choose who Robin is on this server" }),
    );
    await user.click(await screen.findByRole("button", { name: /Robin on Home/ }));
    await user.click(await screen.findByRole("option", { name: "robin" }));
    expect(await screen.findByText("Bringing the history in…")).toBeInTheDocument();

    const waiting = await screen.findByText("1 viewing not matched");
    const box = waiting.closest("div")?.parentElement as HTMLElement;
    expect(within(box).getByText("Nothing Real (1901)")).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Leave out" }));
    await waitFor(() => expect(screen.queryByText("Nothing Real (1901)")).toBeNull());
  });

  test("the right film is chosen by hand: same year first, only films", async () => {
    queue = [waitingFilm()];
    servers = [home()];
    sent.length = 0;
    const user = userEvent.setup();
    renderIt();
    await user.click(
      await screen.findByRole("button", { name: "Choose the title for Nothing Real (1901)" }),
    );
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText("Search")).toHaveValue("Nothing Real");
    const choices = await within(sheet).findAllByRole("button", { name: /^Choose Nothing Real/ });
    // Two films, no series; the one from 1901 on top.
    expect(choices).toHaveLength(2);
    const first = within(sheet).getAllByRole("listitem")[0] as HTMLElement;
    expect(within(first).getByText("1901")).toBeInTheDocument();
    await user.click(choices[0] as HTMLElement);
    expect(sent).toContainEqual({ titleKey: "movie:10" });
    expect(await screen.findByText("Matched to Nothing Real.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Nothing Real (1901)")).toBeNull());
  });

  test("a queue that cannot be loaded says so and can be tried again", async () => {
    queue = [waitingFilm()];
    servers = [home()];
    let failing = true;
    server.use(
      http.get("*/api/v1/media-servers/unmatched", () =>
        failing
          ? HttpResponse.json({ code: "internal", message: "Not now" }, { status: 500 })
          : HttpResponse.json({ items: queue }),
      ),
    );
    const user = userEvent.setup();
    renderIt();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That did not work");
    failing = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("1 viewing not matched")).toBeInTheDocument();
  });

  test("the webhook: on shows the address and how to add it in Jellyfin", async () => {
    servers = [home()];
    sent.length = 0;
    const user = userEvent.setup();
    renderIt();
    // The switch is named by words on the screen too, not only for screen readers.
    expect(await screen.findByText(/Webhook off/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show more sources" }));
    await user.click(await screen.findByRole("switch", { name: "Webhook" }));
    expect(sent).toContainEqual({ webhook: true });
    expect(
      await screen.findByText(
        "https://dimfall.lan/hooks/media/11111111-1111-4111-8111-111111111111/s3cret",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/install the Webhook plugin/)).toBeInTheDocument();
    // A new address needs a second press: the old one stops working.
    await user.click(screen.getByRole("button", { name: "Make a new address" }));
    expect(sent.filter((s) => JSON.stringify(s) === '{"webhook":true}')).toHaveLength(1);
  });

  test("Plex: a managed Home user is picked by their account on the server, without write back", async () => {
    queue = [];
    links = [];
    sent.length = 0;
    const plex = () => ({
      ...home(),
      kind: "plex",
      url: "http://192.168.1.10:32400",
      name: "Home Plex",
      version: "1.41.0",
      links,
    });
    servers = [plex()];
    server.use(
      http.get("*/api/v1/media-servers/:id/users", () =>
        HttpResponse.json({
          users: [
            { id: "1", name: "owner" },
            { id: "account:5001", name: "Kid" },
          ],
        }),
      ),
      http.put("*/api/v1/media-servers/:id/links/:userId", async ({ request, params }) => {
        const b = (await request.json()) as { remoteUserId: string };
        sent.push(b);
        links = [
          {
            userId: params.userId as string,
            userName: "Robin",
            remoteUserId: b.remoteUserId,
            remoteName: "Kid",
            importedAt: "2026-11-21T10:00:00.000Z",
            polledAt: "2026-11-21T10:05:00.000Z",
            canWriteBack: false,
          },
        ];
        servers = [plex()];
        return HttpResponse.json({ servers });
      }),
    );
    const user = userEvent.setup();
    renderIt();
    expect(await screen.findByText(/such as a managed Home user/)).toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", { name: "Choose who Robin is on this server" }),
    );
    await user.click(await screen.findByRole("button", { name: /Robin on Home Plex/ }));
    await user.click(await screen.findByRole("option", { name: "Kid" }));
    expect(sent).toEqual([{ remoteUserId: "account:5001" }]);
    expect(
      await screen.findByText(
        "Read from the server's play history. Write back needs their own Plex sign-in.",
      ),
    ).toBeInTheDocument();
  });

  test("the admin reads a person's history again: asks once, then it shows importing", async () => {
    queue = [];
    sent.length = 0;
    links = [
      {
        userId: "me",
        userName: "Robin",
        remoteUserId: "u1",
        remoteName: "robin",
        importedAt: "2026-11-21T10:00:00.000Z",
        polledAt: "2026-11-21T10:05:00.000Z",
        canWriteBack: true,
      },
    ];
    servers = [home()];
    server.use(
      http.post("*/api/v1/media-servers/:id/links/:userId/reimport", ({ params }) => {
        sent.push({ reimport: params.userId });
        links = links.map((l) => ({ ...l, importedAt: null, polledAt: null }));
        servers = [home()];
        return HttpResponse.json({ servers });
      }),
    );
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole("button", { name: "Change Robin" }));
    await user.click(await screen.findByRole("button", { name: "Import again" }));
    expect(sent).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Viewings from Home are read again for Robin; ones they added themselves stay.",
    );
    await user.click(
      within(screen.getByRole("alert")).getByRole("button", { name: "Import again" }),
    );
    expect(await screen.findByText("Bringing the history in…")).toBeInTheDocument();
    expect(sent).toEqual([{ reimport: "me" }]);
  });

  test("unlinking asks with the focus on Cancel, then goes back to the button", async () => {
    queue = [];
    links = [
      {
        userId: "me",
        userName: "Robin",
        remoteUserId: "u1",
        remoteName: "robin",
        importedAt: "2026-11-21T10:00:00.000Z",
        polledAt: "2026-11-21T10:05:00.000Z",
        canWriteBack: true,
      },
    ];
    servers = [home()];
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole("button", { name: "Change Robin" }));
    await user.click(await screen.findByRole("button", { name: /Robin on Home/ }));
    await user.click(await screen.findByRole("option", { name: "Not linked" }));
    const ask = await screen.findByRole("alert");
    const cancel = within(ask).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.click(cancel);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Done with Robin" })).toHaveFocus(),
    );

    await user.click(screen.getByRole("button", { name: "Import again" }));
    const again = within(screen.getByRole("alert")).getByRole("button", { name: "Cancel" });
    expect(again).toHaveFocus();
    await user.click(again);
    await waitFor(() => expect(screen.getByRole("button", { name: "Import again" })).toHaveFocus());
  });

  test("leaving out a viewing that fails says so", async () => {
    queue = [waitingFilm()];
    servers = [home()];
    server.use(
      http.post("*/api/v1/media-servers/:id/unmatched/:userId/:itemId/ignore", () =>
        HttpResponse.json({ code: "x", message: "no" }, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole("button", { name: "Leave out" }));
    expect(await screen.findByText("That did not work. Try again.")).toBeInTheDocument();
    expect(screen.getByText("Nothing Real (1901)")).toBeInTheDocument();
  });
});
