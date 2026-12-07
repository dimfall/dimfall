import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { AccountSwitcher } from "../src/features/shell/AccountSwitcher.tsx";
import { keys } from "../src/features/tracking/keys.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const moved = vi.hoisted(() => [] as string[]);
vi.mock("../src/platform/index.ts", async (original) => ({
  ...(await original<typeof import("../src/platform/index.ts")>()),
  replaceLocation: (path: string) => moved.push(path),
}));

const active: string[] = [];
const server = setupServer(
  http.get("*/api/v1/me/device-accounts", () =>
    HttpResponse.json({
      items: [
        { user: { id: "u1", name: "Robin", username: "robin", image: null }, hasPin: false },
        { user: { id: "u2", name: "Sam", username: "sam", image: null }, hasPin: true },
      ],
    }),
  ),
  http.post("*/api/v1/me/switch", async ({ request }) => {
    const b = (await request.json()) as { userId: string; pin?: string };
    active.push(`${b.userId}:${b.pin ?? ""}`);
    if (b.userId === "u2" && b.pin !== "2468") {
      return HttpResponse.json(
        { type: "x", title: "pin", status: 403, code: b.pin ? "pin_wrong" : "pin_required" },
        { status: 403 },
      );
    }
    return HttpResponse.json({});
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  active.length = 0;
  moved.length = 0;
});
afterAll(() => server.close());

function renderSwitcher(client: QueryClient) {
  client.setQueryData(keys.session, { user: { id: "u1", name: "Robin" }, session: {} });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <AccountSwitcher isOpen onOpenChange={() => {}} />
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
  render(<RouterProvider router={router} />);
}

describe("switching accounts on a shared device", () => {
  test("the accounts here, mine marked; another one becomes active and the app starts afresh", async () => {
    const user = userEvent.setup();
    const client = new QueryClient();
    client.setQueryData(["something", "of", "robin"], 1);
    renderSwitcher(client);
    expect(await screen.findByRole("button", { name: /Robin.*Active/ })).toBeDisabled();
    // Sam's account asks for its PIN first; a wrong one is said so.
    await user.click(screen.getByRole("button", { name: /^Sam/ }));
    const field = await screen.findByLabelText("PIN");
    await user.type(field, "1111");
    await user.click(screen.getByRole("button", { name: "Switch" }));
    expect(await screen.findByText("That PIN is not right.")).toBeInTheDocument();
    expect(moved).toEqual([]);
    await user.clear(field);
    await user.type(field, "2468");
    await user.click(screen.getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(moved).toEqual(["/"]));
    expect(active).toEqual(["u2:", "u2:1111", "u2:2468"]);
    // Nothing of the previous person is kept.
    expect(client.getQueryData(["something", "of", "robin"])).toBeUndefined();
  });
});
