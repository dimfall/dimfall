import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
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

const store = new Map<string, unknown>();
const cleared = vi.hoisted(() => ({ images: 0, unsub: 0 }));
vi.mock("../src/platform/index.ts", async (orig) => ({
  ...(await orig<object>()),
  kv: {
    get: async (k: string) => structuredClone(store.get(k)),
    set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)),
    del: async (k: string) => void store.delete(k),
  },
}));
vi.mock("../src/platform/kv.ts", async (orig) => ({
  ...(await orig<object>()),
  clearImageCache: async () => void cleared.images++,
}));
vi.mock("../src/platform/push.ts", async (orig) => ({
  ...(await orig<object>()),
  unsubscribePush: async () => {
    cleared.unsub++;
    return "https://push.example/1";
  },
}));

const { queryClient, mutationKeys, saveNow } = await import("../src/app/query.ts");
const { endSessionLocally } = await import("../src/app/session.ts");
const { router } = await import("../src/app/router.tsx");
const { SettingsPage } = await import("../src/features/shell/SettingsPage.tsx");
const { AccountSettings } = await import("../src/features/account/AccountSettings.tsx");
const { ToastProvider } = await import("../src/ui/Toast.tsx");
const { keys } = await import("../src/features/tracking/keys.ts");

let signOutStatus = 200;
const deleted: unknown[] = [];
const server = setupServer(
  http.post("*/api/auth/sign-out", () =>
    signOutStatus === 200
      ? HttpResponse.json({ success: true })
      : HttpResponse.json({ code: "x" }, { status: signOutStatus }),
  ),
  http.delete("*/api/v1/push/subscriptions", async ({ request }) => {
    deleted.push(await request.json());
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ name: "Dimfall", version: "1", mode: "selfhosted", supportUrl: null }),
  ),
  http.post("*/api/v1/account/delete", () => HttpResponse.json({ outcome: "deleted" })),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  signOutStatus = 200;
  deleted.length = 0;
  cleared.images = 0;
  cleared.unsub = 0;
  store.clear();
  queryClient.clear();
  queryClient.getMutationCache().clear();
  onlineManager.setOnline(true);
});
afterAll(() => server.close());

describe("starting offline", () => {
  test("with a saved session the guard resolves instead of waiting for the network", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.error()),
      http.get("*/api/v1/setup", () => HttpResponse.error()),
    );
    queryClient.setQueryData(["session"], { user: { id: "u1", name: "Robin" } }, { updatedAt: 0 });
    onlineManager.setOnline(false);
    const done = await Promise.race([
      router.navigate({ to: "/library" }).then(() => "resolved"),
      new Promise((r) => setTimeout(() => r("hung"), 2000)),
    ]);
    expect(done).toBe("resolved");
    expect(router.state.location.pathname).toBe("/library");
  });
});

describe("saving held writes", () => {
  test("a paused write that is not a queued one (a password) is never saved", async () => {
    onlineManager.setOnline(false);
    const mutations = queryClient.getMutationCache();
    void mutations
      .build(queryClient, { mutationKey: ["passkeys", "add"], mutationFn: async () => ({}) })
      .execute({ pw: "secret" })
      .catch(() => {});
    void mutations
      .build(queryClient, { mutationKey: mutationKeys.addEvents, mutationFn: async () => ({}) })
      .execute({ events: [{ id: "w1" }] })
      .catch(() => {});
    await Promise.resolve();
    await saveNow(queryClient);
    const saved = JSON.stringify(store.get("query-writes"));
    expect(saved).toContain("w1");
    expect(saved).not.toContain("secret");
  });
});

describe("ending the session on this device", () => {
  test("push, reads, writes and pictures are all dropped once the server step worked", async () => {
    queryClient.setQueryData(["of", "robin"], 1);
    expect(await endSessionLocally(async () => true)).toBe(true);
    expect(cleared.unsub).toBe(1);
    expect(queryClient.getQueryData(["of", "robin"])).toBeUndefined();
    expect(cleared.images).toBe(1);
  });

  test("without a server step push stops here and on the server first", async () => {
    expect(await endSessionLocally()).toBe(true);
    expect(deleted).toEqual([{ endpoint: "https://push.example/1" }]);
  });

  test("when the server step fails everything is kept", async () => {
    queryClient.setQueryData(["of", "robin"], 1);
    expect(await endSessionLocally(async () => false)).toBe(false);
    expect(cleared.unsub).toBe(0);
    expect(deleted).toEqual([]);
    expect(queryClient.getQueryData(["of", "robin"])).toBe(1);
    expect(cleared.images).toBe(0);
  });
});

function renderIn(node: React.ReactNode) {
  const client = queryClient;
  client.setQueryData(keys.session, {
    user: { id: "u1", name: "Robin", username: "robin", role: "user" },
    session: {},
  });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>{node}</ToastProvider>
      </QueryClientProvider>
    ),
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const r = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return { r, ...render(<RouterProvider router={r} />) };
}

describe("Sign out in Settings", () => {
  test("a server error shows a notice, keeps the cache and stays on the page", async () => {
    signOutStatus = 502;
    const user = userEvent.setup();
    const { r } = renderIn(<SettingsPage />);
    queryClient.setQueryData(["of", "robin"], 1);
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/did not work/i)).toBeInTheDocument();
    expect(queryClient.getQueryData(["of", "robin"])).toBe(1);
    expect(r.state.location.pathname).toBe("/");
  });

  test("on success the cache is forgotten and sign-in opens", async () => {
    const user = userEvent.setup();
    const { r } = renderIn(<SettingsPage />);
    queryClient.setQueryData(["of", "robin"], 1);
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(r.state.location.pathname).toBe("/sign-in"));
    expect(queryClient.getQueryData(["of", "robin"])).toBeUndefined();
    expect(cleared.images).toBe(1);
  });
});

describe("Deleting the account", () => {
  test("waits while writes are still waiting to be sent", async () => {
    onlineManager.setOnline(false);
    void queryClient
      .getMutationCache()
      .build(queryClient, { mutationKey: mutationKeys.addEvents, mutationFn: async () => ({}) })
      .execute({ events: [{ id: "w1" }] })
      .catch(() => {});
    const user = userEvent.setup();
    renderIn(<AccountSettings />);
    await user.click(await screen.findByRole("button", { name: "Delete my account" }));
    expect(await screen.findByText(/still waiting to be sent/i)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
