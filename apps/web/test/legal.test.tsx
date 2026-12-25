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
import { queryClient } from "../src/app/query.ts";
import { Privacy, Rules, Terms } from "../src/features/legal/LegalPages.tsx";
import { LegalPage } from "../src/features/settings/screens/Operator.tsx";
import { SignUp } from "../src/features/setup/SignUp.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

let legal = {
  operatorName: "",
  contactEmail: "",
  hostingProvider: "",
  backupRetention: "",
  complete: false,
};
const calls: { path: string; body: unknown }[] = [];

const server = setupServer(
  http.get("*/api/v1/legal", () => HttpResponse.json(legal)),
  http.patch("*/api/v1/legal", async ({ request }) => {
    const body = (await request.json()) as object;
    calls.push({ path: "legal", body });
    legal = { ...legal, ...body, complete: true };
    return HttpResponse.json(legal);
  }),
  http.get("*/api/v1/signup", () => HttpResponse.json({ open: true, reason: null, mail: true })),
  http.post("*/api/auth/sign-up/email", async ({ request }) => {
    calls.push({ path: "sign-up", body: await request.json() });
    return HttpResponse.json({ token: null, user: { id: "u" } });
  }),
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({
      name: "Dimfall",
      version: "1",
      mode: "public",
      supportUrl: null,
      publicComments: publicComments,
    }),
  ),
  http.get("*/api/v1/admin/stats", () =>
    HttpResponse.json({
      accounts: 1,
      unconfirmed: 0,
      active7: 1,
      active30: 1,
      signupsPerWeek: [],
      storageBytes: 1,
    }),
  ),
  http.get("*/api/v1/admin/users", () => HttpResponse.json({ users: [], nextOffset: null })),
  http.get("*/api/v1/signup/settings", () =>
    HttpResponse.json({ open: true, maxAccounts: null, accounts: 0 }),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  queryClient.clear();
  publicComments = false;
  calls.length = 0;
  legal = {
    operatorName: "",
    contactEmail: "",
    hostingProvider: "",
    backupRetention: "",
    complete: false,
  };
});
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
  return render(<RouterProvider router={router} />);
}

let publicComments = false;

const FILLED = {
  operatorName: "Rowan Example",
  contactEmail: "hello@example.test",
  hostingProvider: "Hetzner Online GmbH",
  backupRetention: "5 weeks",
  complete: true,
};

describe("the public pages", () => {
  test("the privacy statement names the operator, the host and the backup time", async () => {
    legal = FILLED;
    renderPage(<Privacy />);
    expect(await screen.findByRole("heading", { name: "Privacy statement" })).toBeInTheDocument();
    expect(await screen.findByText(/Rowan Example runs this service/)).toBeInTheDocument();
    expect(screen.getByText(/runs at Hetzner Online GmbH/)).toBeInTheDocument();
    expect(screen.getByText(/kept for 5 weeks/)).toBeInTheDocument();
    expect(screen.getByText(/No ads, no analytics, no tracking/)).toBeInTheDocument();
  });

  test("what is not filled in shows a visible placeholder, never a blank", async () => {
    renderPage(<Privacy />);
    expect(await screen.findByText(/\[not filled in yet\] runs this service/)).toBeInTheDocument();
  });

  test("comments for everyone are in the terms and the privacy statement only while they are on", async () => {
    legal = FILLED;
    const { unmount } = renderPage(<Terms />);
    await screen.findByText("Rowan Example, hello@example.test.");
    expect(screen.queryByRole("region", { name: "Comments for everyone" })).toBeNull();
    unmount();
    queryClient.clear();

    publicComments = true;
    const second = renderPage(<Terms />);
    const section = await screen.findByRole("region", { name: "Comments for everyone" });
    expect(
      within(section).getByText(/object by writing to hello@example\.test/),
    ).toBeInTheDocument();
    second.unmount();
    queryClient.clear();
    renderPage(<Privacy />);
    expect(
      await screen.findByText(/shows with your username and your photo, never your display name/),
    ).toBeInTheDocument();
  });

  test("the community rules are short and say where to object", async () => {
    legal = FILLED;
    renderPage(<Rules />);
    expect(await screen.findByRole("heading", { name: "Community rules" })).toBeInTheDocument();
    expect(await screen.findByText(/No spam, no links/)).toBeInTheDocument();
    expect(screen.getByText(/Write to hello@example\.test/)).toBeInTheDocument();
  });

  test("the terms say who to write to", async () => {
    legal = FILLED;
    renderPage(<Terms />);
    expect(await screen.findByText("Rowan Example, hello@example.test.")).toBeInTheDocument();
  });
});

describe("signing up asks for agreement", () => {
  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText("Name"), "Sam");
    await user.type(screen.getByLabelText("Username"), "sam");
    await user.type(screen.getByLabelText("E-mail"), "sam@example.com");
    await user.type(screen.getByLabelText("Password"), "another long one");
  }

  test("nothing is sent until the box is ticked, and the terms are one click away", async () => {
    const user = userEvent.setup();
    renderPage(<SignUp />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Please agree to continue.")).toBeInTheDocument();
    expect(calls).toEqual([]);
    expect(screen.getByRole("link", { name: "Terms of use" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy statement" })).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(calls.some((c) => c.path === "sign-up")).toBe(true));
  });
});

describe("the operator fills in the details", () => {
  test("they are saved, and the page says when they are not complete", async () => {
    const user = userEvent.setup();
    renderPage(<LegalPage />);
    expect(await screen.findByText(/Not complete yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Legal details" }));
    await user.type(screen.getByLabelText("Operator name"), "Rowan Example");
    await user.click(screen.getByRole("button", { name: "Save the details" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: "legal", body: { operatorName: "Rowan Example" } }),
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });
});
