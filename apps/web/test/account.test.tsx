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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { queryClient } from "../src/app/query.ts";
import { AccountSettings } from "../src/features/account/AccountSettings.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

let mode = "public";
let deleteAnswer: { status: number; body: Record<string, unknown> } = {
  status: 200,
  body: { outcome: "scheduled", dueAt: "2026-11-03T00:00:00.000Z" },
};
const calls: { path: string; body: unknown }[] = [];

const problem = (status: number, code: string) => ({
  status,
  body: { type: "x", title: code, status, code },
});

const server = setupServer(
  http.get("*/api/v1/instance", () => HttpResponse.json({ mode })),
  http.get("*/api/v1/account/sign-in-methods", () =>
    HttpResponse.json({ password: true, passkeys: 0, linked: [], available: [] }),
  ),
  http.post("*/api/auth/change-password", async ({ request }) => {
    const body = (await request.json()) as { currentPassword: string };
    calls.push({ path: "change-password", body });
    return body.currentPassword === "right one now"
      ? HttpResponse.json({ token: null })
      : HttpResponse.json({ code: "INVALID_PASSWORD", message: "x" }, { status: 400 });
  }),
  http.get("*/api/v1/account/export", () => {
    calls.push({ path: "export", body: null });
    return new HttpResponse(JSON.stringify({ format: "dimfall-export" }), {
      headers: { "content-type": "application/json" },
    });
  }),
  http.post("*/api/v1/account/delete", async ({ request }) => {
    calls.push({ path: "delete", body: await request.json() });
    return HttpResponse.json(deleteAnswer.body, {
      status: deleteAnswer.status,
      headers: deleteAnswer.status === 200 ? {} : { "content-type": "application/problem+json" },
    });
  }),
  http.post("*/api/auth/sign-out", () => HttpResponse.json({ success: true })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  // The mode is read once and kept by the app; each test starts without it.
  queryClient.clear();
  mode = "public";
  calls.length = 0;
  deleteAnswer = {
    status: 200,
    body: { outcome: "scheduled", dueAt: "2026-11-03T00:00:00.000Z" },
  };
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <AccountSettings />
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
  return { router, ...render(<RouterProvider router={router} />) };
}

describe("password", () => {
  test("a wrong current password is said so on the field", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Password" }));
    await user.type(screen.getByLabelText("Current password"), "not it at all");
    await user.type(screen.getByLabelText("New password"), "a brand new one");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("That is not your password.")).toBeInTheDocument();
  });

  test("a changed password is confirmed and the other devices are signed out", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Password" }));
    await user.type(screen.getByLabelText("Current password"), "right one now");
    await user.type(screen.getByLabelText("New password"), "a brand new one");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText(/password.*changed|changed.*password/i)).toBeInTheDocument();
    // The form closes and the row has the focus again.
    expect(screen.getByRole("button", { name: "Password" })).toHaveFocus();
    expect(calls[0]?.body).toMatchObject({ revokeOtherSessions: true });
  });
});

describe("export", () => {
  test("asks the server for the file and saves it", async () => {
    const created = vi.fn(() => "blob:x");
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Download my data" }));
    expect(await screen.findByText("Your file is saved.")).toBeInTheDocument();
    expect(created).toHaveBeenCalled();
    expect(calls.some((c) => c.path === "export")).toBe(true);
  });
});

describe("deleting the account", () => {
  async function openSheet(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Delete my account" }));
    return screen.findByRole("dialog");
  }

  test("public instance: says there are 14 days to change your mind", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/for 14 days nothing is lost/i);
    const dialog = await openSheet(user);
    expect(dialog).toHaveTextContent(/14 days to change your mind/i);
  });

  test("self-hosted: says it is final", async () => {
    mode = "selfhosted";
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/right away. It cannot be undone/i);
    const dialog = await openSheet(user);
    expect(dialog).toHaveTextContent(/for good/i);
  });

  test("a wrong password is said so and nothing is deleted", async () => {
    deleteAnswer = problem(403, "wrong_password");
    const user = userEvent.setup();
    renderPage();
    const dialog = await openSheet(user);
    await user.type(dialog.querySelector("input") as HTMLInputElement, "nope");
    await user.click(dialog.querySelector("button[type=submit]") as HTMLButtonElement);
    expect(await screen.findByText("That is not your password.")).toBeInTheDocument();
  });

  test("the only admin is told to hand over first", async () => {
    deleteAnswer = problem(409, "last_admin");
    const user = userEvent.setup();
    renderPage();
    const dialog = await openSheet(user);
    await user.type(dialog.querySelector("input") as HTMLInputElement, "whatever");
    await user.click(dialog.querySelector("button[type=submit]") as HTMLButtonElement);
    expect(await screen.findByText(/only admin/i)).toBeInTheDocument();
  });

  test("with the right password the request is sent and the person is signed out", async () => {
    const user = userEvent.setup();
    const { router } = renderPage();
    const dialog = await openSheet(user);
    await user.type(dialog.querySelector("input") as HTMLInputElement, "my password");
    await user.click(dialog.querySelector("button[type=submit]") as HTMLButtonElement);
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "delete", body: { password: "my password" } }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  });
});
