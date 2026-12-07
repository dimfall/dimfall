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
import { AddToList } from "../src/features/lists/AddToList.tsx";
import { ListPage, reordered } from "../src/features/lists/ListPage.tsx";
import { ListsPage } from "../src/features/lists/ListsPage.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

type Item = {
  key: string;
  kind: "movie" | "tv";
  title: string;
  year: number | null;
  posterPath: null;
  backdropPath: null;
  addedAt: string;
  watched: boolean;
  progress: number | null;
};
const item = (key: string, title: string): Item => ({
  key,
  kind: key.startsWith("tv") ? "tv" : "movie",
  title,
  year: 2020,
  posterPath: null,
  backdropPath: null,
  addedAt: "2026-10-01T00:00:00.000Z",
  watched: false,
  progress: key.startsWith("tv") ? 0 : null,
});

let lists: { id: string; name: string; description: string; items: Item[] }[] = [];
const calls: { path: string; body?: unknown }[] = [];

const detail = (l: (typeof lists)[number]) => ({
  id: l.id,
  role: "owner",
  owner: null,
  members: [],
  name: l.name,
  description: l.description,
  count: l.items.length,
  updatedAt: "2026-10-01T00:00:00.000Z",
  items: l.items,
});

const server = setupServer(
  http.get("*/api/v1/friends", () =>
    HttpResponse.json({
      friends: [],
      incoming: [],
      outgoing: [],
      everyoneConnected: true,
      canAddByEmail: false,
      canInvite: false,
      canSearch: false,
      findableByEmail: false,
    }),
  ),
  http.get("*/api/v1/lists", ({ request }) => {
    const title = new URL(request.url).searchParams.get("title");
    return HttpResponse.json({
      items: lists.map((l) => ({
        id: l.id,
        role: "owner",
        owner: null,
        name: l.name,
        description: l.description,
        count: l.items.length,
        posters: [],
        updatedAt: "2026-10-01T00:00:00.000Z",
        ...(title ? { contains: l.items.some((i) => i.key === title) } : {}),
      })),
    });
  }),
  http.post("*/api/v1/lists", async ({ request }) => {
    const body = (await request.json()) as { name: string };
    calls.push({ path: "create", body });
    const l = { id: `l${lists.length + 1}`, name: body.name, description: "", items: [] };
    lists.push(l);
    return HttpResponse.json(detail(l), { status: 201 });
  }),
  http.get("*/api/v1/lists/:id", ({ params }) => {
    const l = lists.find((x) => x.id === params.id);
    return l
      ? HttpResponse.json(detail(l))
      : HttpResponse.json(
          { type: "x", title: "no", status: 404, code: "no_such_list" },
          { status: 404, headers: { "content-type": "application/problem+json" } },
        );
  }),
  http.patch("*/api/v1/lists/:id", async ({ params, request }) => {
    const body = (await request.json()) as { name?: string; description?: string };
    calls.push({ path: "patch", body });
    const l = lists.find((x) => x.id === params.id);
    if (l)
      Object.assign(l, Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)));
    return HttpResponse.json(l ? detail(l) : {});
  }),
  http.delete("*/api/v1/lists/:id", ({ params }) => {
    calls.push({ path: `delete:${params.id}` });
    lists = lists.filter((x) => x.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post("*/api/v1/lists/:id/items", async ({ params, request }) => {
    const body = (await request.json()) as { titleKey: string };
    calls.push({ path: `add:${params.id}`, body });
    const l = lists.find((x) => x.id === params.id);
    if (l && !l.items.some((i) => i.key === body.titleKey))
      l.items.push(item(body.titleKey, body.titleKey));
    return HttpResponse.json(l ? detail(l) : {});
  }),
  http.delete("*/api/v1/lists/:id/items/:key", ({ params }) => {
    calls.push({ path: `remove:${params.id}:${decodeURIComponent(String(params.key))}` });
    const l = lists.find((x) => x.id === params.id);
    if (l) l.items = l.items.filter((i) => i.key !== decodeURIComponent(String(params.key)));
    return HttpResponse.json(l ? detail(l) : {});
  }),
  http.put("*/api/v1/lists/:id/order", async ({ params, request }) => {
    const body = (await request.json()) as { keys: string[] };
    calls.push({ path: `order:${params.id}`, body });
    const l = lists.find((x) => x.id === params.id);
    if (l) l.items = body.keys.map((k) => l.items.find((i) => i.key === k) as Item);
    return HttpResponse.json(l ? detail(l) : {});
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  lists = [];
  calls.length = 0;
});
// The layout choice is remembered per viewer; every test starts from the list.
beforeEach(() => localStorage.clear());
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
  return { router, ...render(<RouterProvider router={router} />) };
}

describe("my lists", () => {
  test("none yet says how to start; making one adds it to the grid", async () => {
    const user = userEvent.setup();
    renderPage(<ListsPage />);
    expect(await screen.findByText(/You have no lists yet/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Name"), "Cosy nights");
    await user.click(screen.getByRole("button", { name: "Make list" }));
    expect(await screen.findByRole("link", { name: /Cosy nights/ })).toBeInTheDocument();
    expect(calls).toContainEqual({ path: "create", body: { name: "Cosy nights" } });
  });

  test("each list shows its size and opens its page", async () => {
    lists = [
      { id: "a", name: "A", description: "", items: [item("movie:1", "One"), item("tv:2", "Two")] },
    ];
    renderPage(<ListsPage />);
    const link = await screen.findByRole("link", { name: /A/ });
    expect(link).toHaveTextContent("2 titles");
    expect(link).toHaveAttribute("href", "/lists/a");
  });
});

describe("one list", () => {
  const two = () => [item("movie:1", "One"), item("tv:2", "Two")];

  test("its titles in order, numbered", async () => {
    lists = [{ id: "a", name: "Rainy", description: "For rainy days", items: two() }];
    renderPage(<ListPage id="a" />);
    expect(await screen.findByRole("heading", { name: "Rainy" })).toBeInTheDocument();
    expect(screen.getByText("For rainy days")).toBeInTheDocument();
    const rows = within(screen.getByRole("grid", { name: "Titles on this list" })).getAllByRole(
      "row",
    );
    expect(rows[0]).toHaveTextContent("One");
    expect(rows[1]).toHaveTextContent("Two");
  });

  test("how much of it I have seen, as words and a bar", async () => {
    lists = [
      {
        id: "a",
        name: "Rainy",
        description: "",
        items: [{ ...item("movie:1", "One"), watched: true }, item("tv:2", "Two")],
      },
    ];
    renderPage(<ListPage id="a" />);
    expect(await screen.findByText("1 of 2 watched")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "50% watched" })).toBeInTheDocument();
  });

  test("a poster grid instead of the list", async () => {
    lists = [{ id: "a", name: "Rainy", description: "", items: two() }];
    const user = userEvent.setup();
    renderPage(<ListPage id="a" />);
    await user.click(await screen.findByRole("radio", { name: "Grid" }));
    expect(screen.getByRole("grid", { name: "Titles on this list" })).toHaveAttribute(
      "data-layout",
      "grid",
    );
  });

  test("dropping a title before or after another gives the whole new order", () => {
    const keys = ["a", "b", "c", "d"];
    expect(reordered(keys, ["d"], "a", "before")).toEqual(["d", "a", "b", "c"]);
    expect(reordered(keys, ["a"], "c", "after")).toEqual(["b", "c", "a", "d"]);
    expect(reordered(keys, ["b", "c"], "d", "after")).toEqual(["a", "d", "b", "c"]);
    expect(reordered(keys, ["b"], "b", "before")).toEqual(keys);
  });

  test("each title has a grip to move it by pointer, touch or keyboard", async () => {
    lists = [{ id: "a", name: "Rainy", description: "", items: two() }];
    renderPage(<ListPage id="a" />);
    expect(await screen.findByRole("button", { name: "Move One" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Two" })).toBeInTheDocument();
  });

  test("taking a title off", async () => {
    lists = [{ id: "a", name: "Rainy", description: "", items: two() }];
    const user = userEvent.setup();
    renderPage(<ListPage id="a" />);
    await screen.findByRole("button", { name: "Move One" });
    await user.click(await screen.findByRole("button", { name: "Take One off the list" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "remove:a:movie:1" }));
    await waitFor(() => expect(screen.queryByText("One")).toBeNull());
    // Undo puts it back, in its old place.
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "order:a",
        body: { keys: ["movie:1", "tv:2"] },
      }),
    );
  });

  test("renaming", async () => {
    lists = [{ id: "a", name: "Rainy", description: "", items: [] }];
    const user = userEvent.setup();
    renderPage(<ListPage id="a" />);
    await user.click(await screen.findByRole("button", { name: "Edit list" }));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText("Name");
    await user.clear(field);
    await user.type(field, "Sunny");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Sunny" })).toBeInTheDocument();
  });

  test("deleting asks first, and then goes back to the lists", async () => {
    lists = [{ id: "a", name: "Rainy", description: "", items: [] }];
    const user = userEvent.setup();
    renderPage(<ListPage id="a" />);
    await user.click(await screen.findByRole("button", { name: "Delete list" }));
    expect(calls).toEqual([]);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/titles on it stay where they are/);
    await user.click(within(dialog).getByRole("button", { name: "Delete the list" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "delete:a" }));
  });

  test("a list that is not there says so", async () => {
    renderPage(<ListPage id="nope" />);
    expect(await screen.findByRole("heading", { name: /could not be found/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lists" })).toBeInTheDocument();
  });
});

describe("adding a title to a list", () => {
  test("a check on the lists that hold it; tapping puts it on or takes it off", async () => {
    lists = [
      { id: "a", name: "Has it", description: "", items: [item("movie:1", "One")] },
      { id: "b", name: "Does not", description: "", items: [] },
    ];
    const user = userEvent.setup();
    renderPage(<AddToList titleKey="movie:1" title="One" isOpen onOpenChange={() => {}} />);
    const has = await screen.findByRole("button", { name: /Has it/ });
    expect(has).toHaveAttribute("aria-pressed", "true");
    const not = screen.getByRole("button", { name: /Does not/ });
    expect(not).toHaveAttribute("aria-pressed", "false");

    await user.click(not);
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "add:b", body: { titleKey: "movie:1" } }),
    );
    await user.click(has);
    await waitFor(() => expect(calls).toContainEqual({ path: "remove:a:movie:1" }));
  });

  test("a new list made here gets the title at once", async () => {
    const user = userEvent.setup();
    renderPage(<AddToList titleKey="tv:2" title="Two" isOpen onOpenChange={() => {}} />);
    await user.type(await screen.findByLabelText("Name"), "Fresh");
    await user.click(screen.getByRole("button", { name: "Make list" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "add:l1", body: { titleKey: "tv:2" } }),
    );
  });
});
