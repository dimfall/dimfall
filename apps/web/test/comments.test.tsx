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
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { Comments } from "../src/features/comments/Comments.tsx";
import { BlockedPeople } from "../src/features/settings/BlockedPeople.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const sam = { id: "u-sam", name: "Sam", username: "sam", image: null };
const at = new Date(Date.now() - 3_600_000).toISOString();
let items: unknown[] = [];
let publicOn = false;
let blocked: { userId: string; username: string }[] = [];
const scopes: string[] = [];
const sent: { method: string; path: string; body?: unknown }[] = [];

const server = setupServer(
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({
      name: "Dimfall",
      version: "1",
      mode: "public",
      supportUrl: null,
      publicComments: publicOn,
    }),
  ),
  http.get("*/api/v1/comments/:target", ({ request }) => {
    scopes.push(new URL(request.url).searchParams.get("scope") ?? "");
    return HttpResponse.json({ items });
  }),
  http.get("*/api/v1/comment-blocks", () => HttpResponse.json({ items: blocked })),
  http.post("*/api/v1/comment-blocks", async ({ request }) => {
    sent.push({ method: "POST", path: "/comment-blocks", body: await request.json() });
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete("*/api/v1/comment-blocks/:id", ({ params }) => {
    sent.push({ method: "DELETE", path: `/comment-blocks/${params.id}` });
    blocked = [];
    return new HttpResponse(null, { status: 204 });
  }),
  http.post("*/api/v1/comments/:id/report", async ({ request, params }) => {
    sent.push({
      method: "POST",
      path: `/comments/${params.id}/report`,
      body: await request.json(),
    });
    return new HttpResponse(null, { status: 204 });
  }),
  http.post("*/api/v1/comments", async ({ request }) => {
    sent.push({ method: "POST", path: "/comments", body: await request.json() });
    return HttpResponse.json({ id: "new" }, { status: 201 });
  }),
  http.delete("*/api/v1/comments/:id", ({ params }) => {
    sent.push({ method: "DELETE", path: `/comments/${params.id}` });
    return new HttpResponse(null, { status: 204 });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  items = [];
  publicOn = false;
  blocked = [];
  scopes.length = 0;
  sent.length = 0;
});
afterAll(() => server.close());

function renderBlocked() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <BlockedPeople />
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

function renderComments(gated = false, watched = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <Comments titleKey="tv:1" target="episode:5" gated={gated} watched={watched} />
        </ToastProvider>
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

const row = (o: Record<string, unknown>) => ({
  hidden: null,
  id: "c1",
  parentId: null,
  person: sam,
  mine: false,
  removed: false,
  text: "Loved it",
  containsSpoilers: false,
  createdAt: at,
  ...o,
});

describe("comments among friends", () => {
  test("says so when there are none, and says who sees them", async () => {
    renderComments();
    expect(await screen.findByText("No comments yet. Write the first one.")).toBeVisible();
    expect(screen.getByText("Only you and your friends see these.")).toBeVisible();
  });

  test("the box starts as a Write a comment button and opens on a press", async () => {
    const user = userEvent.setup();
    renderComments();
    const open = await screen.findByRole("button", { name: "Write a comment" });
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(open);
    expect(screen.getByLabelText("Write a comment")).toHaveFocus();
  });

  test("writing sends the text with the spoiler mark, then the box is empty", async () => {
    const user = userEvent.setup();
    renderComments();
    await user.click(await screen.findByRole("button", { name: "Write a comment" }));
    await user.type(screen.getByLabelText("Write a comment"), "  What an ending  ");
    await user.click(screen.getByRole("checkbox", { name: "Contains spoilers" }));
    await user.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: "POST",
          path: "/comments",
          body: {
            titleKey: "tv:1",
            target: "episode:5",
            text: "What an ending",
            containsSpoilers: true,
            scope: "friends",
          },
        },
      ]),
    );
    await waitFor(() => expect(screen.getByLabelText("Write a comment")).toHaveValue(""));
  });

  test("a refused comment says why right under the box, not only in a toast a sheet could cover", async () => {
    server.use(
      http.post("*/api/v1/comments", () =>
        HttpResponse.json(
          { type: "x", title: "no", status: 400, code: "no_links" },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderComments();
    await user.click(await screen.findByRole("button", { name: "Write a comment" }));
    await user.type(screen.getByLabelText("Write a comment"), "see https://x.example");
    await user.click(screen.getByRole("button", { name: "Post" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Links are not allowed in comments for everyone.",
    );
    // Typing again clears it.
    await user.type(screen.getByLabelText("Write a comment"), "!");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  test("an answer is sent with its parent, an erased comment is an empty line, mine can be removed after a second tap", async () => {
    items = [
      row({ id: "c1", text: "First" }),
      row({ id: "c2", parentId: "c1", person: null, mine: true, text: "My answer" }),
      row({ id: "c3", removed: true, person: null, text: null }),
    ];
    const user = userEvent.setup();
    renderComments();
    expect(await screen.findByText("First")).toBeVisible();
    expect(screen.getByText("This comment was removed.")).toBeVisible();
    expect(screen.getByText("You")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Reply to Sam" }));
    await user.type(screen.getByLabelText("Write a reply"), "Same");
    await user.click(
      within(screen.getByLabelText("Write a reply").closest("form") as HTMLElement).getByRole(
        "button",
        { name: "Post" },
      ),
    );
    await waitFor(() => expect(sent[0]?.body).toMatchObject({ parentId: "c1", text: "Same" }));

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(sent.some((s) => s.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Really remove?" }));
    await waitFor(() => expect(sent).toContainEqual({ method: "DELETE", path: "/comments/c2" }));
  });

  test("without public comments there is no switch, and only friends are asked for", async () => {
    renderComments();
    await screen.findByText("No comments yet. Write the first one.");
    expect(screen.queryByRole("radio", { name: "Everyone" })).toBeNull();
    expect(scopes).toEqual(["friends"]);
  });

  test("with public comments on, Everyone is one tap away, shown by username, and needs the episode watched to write", async () => {
    publicOn = true;
    const user = userEvent.setup();
    renderComments(false, false);
    await user.click(await screen.findByRole("radio", { name: "Everyone" }));
    await screen.findByText("Nobody has written here yet.");
    expect(scopes).toContain("public");
    expect(screen.getByText("Mark it as watched to join in.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Write a comment" })).toBeNull();
    expect(screen.getByText(/You show as your username and photo/)).toBeVisible();
    // Friends can still be written to, watched or not.
    await user.click(screen.getByRole("radio", { name: "Friends" }));
    expect(await screen.findByRole("button", { name: "Write a comment" })).toBeVisible();
  });

  test("writing for everyone sends the scope", async () => {
    publicOn = true;
    const user = userEvent.setup();
    renderComments(false, true);
    await user.click(await screen.findByRole("radio", { name: "Everyone" }));
    await user.click(await screen.findByRole("button", { name: "Write a comment" }));
    await user.type(screen.getByLabelText("Write a comment"), "Hello all");
    await user.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() =>
      expect(sent[0]?.body).toMatchObject({ text: "Hello all", scope: "public" }),
    );
  });

  test("the rules are one tap away from the composer and the report form, for everyone only", async () => {
    publicOn = true;
    items = [row({ id: "c8", text: "Hmm", person: { ...sam, name: "sam" } })];
    const user = userEvent.setup();
    renderComments();
    await screen.findByText("Hmm");
    expect(screen.queryByRole("link", { name: "Read the rules" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Everyone" }));
    expect(await screen.findByRole("link", { name: "Read the rules" })).toHaveAttribute(
      "href",
      "/rules",
    );
    await user.click(screen.getByRole("button", { name: "More for the comment by sam" }));
    await user.click(await screen.findByRole("menuitem", { name: "Report" }));
    const sheet = await screen.findByRole("dialog");
    // In the report form the rules open in place, so a half-written report is not lost.
    expect(within(sheet).getByText("Read the rules")).toBeInTheDocument();
  });

  test("a public comment of someone else can be reported, quietly; friends comments cannot", async () => {
    publicOn = true;
    items = [row({ id: "c9", text: "Rude", person: { ...sam, name: "sam" } })];
    const user = userEvent.setup();
    renderComments();
    // Friends first: nothing to report there.
    await screen.findByText("Rude");
    expect(screen.queryByRole("button", { name: /More for the comment/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Everyone" }));
    await user.click(await screen.findByRole("button", { name: "More for the comment by sam" }));
    await user.click(await screen.findByRole("menuitem", { name: "Report" }));
    const sheet = await screen.findByRole("dialog");
    // Nothing is chosen in advance: Send waits for a reason.
    expect(within(sheet).getByRole("button", { name: "Send report" })).toBeDisabled();
    await user.click(within(sheet).getByRole("radio", { name: "Abuse or insults" }));
    await user.type(within(sheet).getByLabelText(/Anything we should know/), "Insults");
    await user.click(within(sheet).getByRole("button", { name: "Send report" }));
    await waitFor(() =>
      expect(sent).toContainEqual({
        method: "POST",
        path: "/comments/c9/report",
        body: { reason: "abuse", note: "Insults" },
      }),
    );
    expect(await screen.findByText("Thanks. A moderator will look at it.")).toBeVisible();
  });

  test("blocking someone is in the comment's menu, only for everyone, quiet and undoable", async () => {
    publicOn = true;
    items = [row({ id: "c7", text: "Loud", person: { ...sam, name: "sam" } })];
    const user = userEvent.setup();
    renderComments();
    await screen.findByText("Loud");
    // Friends: nothing to report or block.
    expect(screen.queryByRole("button", { name: /More for the comment/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Everyone" }));
    await user.click(await screen.findByRole("button", { name: "More for the comment by sam" }));
    await user.click(await screen.findByRole("menuitem", { name: "Block sam" }));
    await waitFor(() =>
      expect(sent).toContainEqual({
        method: "POST",
        path: "/comment-blocks",
        body: { userId: "u-sam" },
      }),
    );
    expect(await screen.findByText(/Blocked\. You will not see/)).toBeVisible();
    // Done at once, and undone just as fast.
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(sent).toContainEqual({ method: "DELETE", path: "/comment-blocks/u-sam" }),
    );
  });

  test("my blocked people are listed in Settings with a way back; nothing when nobody", async () => {
    blocked = [{ userId: "u-sam", username: "sam" }];
    const user = userEvent.setup();
    const { unmount } = renderBlocked();
    expect(await screen.findByText("@sam")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Unblock" }));
    await waitFor(() =>
      expect(sent).toContainEqual({ method: "DELETE", path: "/comment-blocks/u-sam" }),
    );
    await waitFor(() => expect(screen.queryByText("@sam")).toBeNull());
    unmount();
  });

  test("my own hidden comment says why, or that it is under review", async () => {
    publicOn = true;
    items = [
      row({ id: "h1", mine: true, person: null, hidden: { by: "moderator", reason: "spam" } }),
      row({
        id: "h2",
        mine: true,
        person: null,
        text: "Waiting",
        hidden: { by: "auto", reason: null },
      }),
    ];
    const user = userEvent.setup();
    renderComments();
    await user.click(await screen.findByRole("radio", { name: "Everyone" }));
    expect(await screen.findByText(/Hidden by a moderator: Spam/)).toBeVisible();
    expect(screen.getByText("Hidden for now: a moderator will look at it.")).toBeVisible();
  });

  test("with the shield on, a comment stays behind the veil until revealed", async () => {
    items = [row({ text: "Surprise twist" })];
    const user = userEvent.setup();
    renderComments(true);
    await screen.findByText("Sam");
    // Hidden from the accessibility tree: only the reveal button stands for it.
    const veil = screen.getByRole("button", { name: "Show the comment of Sam" });
    await user.click(veil);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Show the comment of Sam" })).toBeNull(),
    );
    expect(screen.getByText("Surprise twist", { ignore: "[data-veil] *" })).toBeVisible();
  });
});
