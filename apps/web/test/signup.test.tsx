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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { ForgotPassword } from "../src/features/setup/ForgotPassword.tsx";
import { ResetPassword } from "../src/features/setup/ResetPassword.tsx";
import { SignIn } from "../src/features/setup/SignIn.tsx";
import { SignUp } from "../src/features/setup/SignUp.tsx";

let status = { open: true, reason: null as string | null, mail: true };
const calls: { path: string; body: unknown }[] = [];
let signInAnswer: { status: number; body: Record<string, unknown> } = {
  status: 200,
  body: { token: "t", user: { id: "u", name: "Sam" } },
};

const server = setupServer(
  http.get("*/api/v1/signup", () => HttpResponse.json(status)),
  http.post("*/api/auth/sign-up/email", async ({ request }) => {
    calls.push({ path: "sign-up", body: await request.json() });
    return HttpResponse.json({ token: null, user: { id: "u2" } });
  }),
  http.post("*/api/auth/sign-in/:how", async ({ request, params }) => {
    calls.push({ path: `sign-in/${params.how}`, body: await request.json() });
    return HttpResponse.json(signInAnswer.body, { status: signInAnswer.status });
  }),
  http.post("*/api/auth/request-password-reset", async ({ request }) => {
    calls.push({ path: "forgot", body: await request.json() });
    return HttpResponse.json({ status: true });
  }),
  http.post("*/api/auth/reset-password", async ({ request }) => {
    calls.push({ path: "reset", body: await request.json() });
    return HttpResponse.json({ status: true });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  status = { open: true, reason: null, mail: true };
  calls.length = 0;
  signInAnswer = { status: 200, body: { token: "t", user: { id: "u", name: "Sam" } } };
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPage(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return { router, ...render(<RouterProvider router={router} />) };
}

describe("signing up", () => {
  test("name, username, e-mail and password; then the app says to check the inbox", async () => {
    const user = userEvent.setup();
    renderPage(<SignUp />);
    await user.type(await screen.findByLabelText("Name"), "Sam");
    await user.type(screen.getByLabelText("Username"), "sam");
    await user.type(screen.getByLabelText("E-mail"), "sam@example.com");
    await user.type(screen.getByLabelText("Password"), "another long one");
    await user.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "sign-up",
        body: {
          name: "Sam",
          username: "sam",
          email: "sam@example.com",
          password: "another long one",
          callbackURL: "/sign-in?verified=1",
        },
      }),
    );
    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    expect(screen.getByText(/sam@example\.com/)).toBeInTheDocument();
  });

  test("bad input is caught before anything is sent", async () => {
    const user = userEvent.setup();
    renderPage(<SignUp />);
    await user.type(await screen.findByLabelText("Username"), "s");
    await user.type(screen.getByLabelText("E-mail"), "not-an-address");
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/3 to 32 letters/)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  test("the sign-up page says what you get, in three points, only while sign-up is open", async () => {
    renderPage(<SignUp />);
    const list = await screen.findByRole("list", { name: "What you get" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText("See your year")).toBeInTheDocument();
  });

  test("when the service is full it says so, and no form is shown", async () => {
    status = { open: false, reason: "full", mail: true };
    renderPage(<SignUp />);
    expect(await screen.findByRole("heading", { name: "We are full for now" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create account" })).toBeNull();
    expect(screen.queryByRole("list", { name: "What you get" })).toBeNull();
  });

  test("when sign-up is closed it says so", async () => {
    status = { open: false, reason: "closed", mail: true };
    renderPage(<SignUp />);
    expect(
      await screen.findByRole("heading", { name: "Sign-up is closed for now" }),
    ).toBeInTheDocument();
  });
});

describe("signing in", () => {
  test("an e-mail address signs in by e-mail, a name by username", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    renderPage(<SignIn onDone={done} />);
    await user.type(await screen.findByLabelText("Username or e-mail"), "sam@example.com");
    await user.type(screen.getByLabelText("Password"), "another long one");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls[0]).toEqual({
      path: "sign-in/email",
      body: { email: "sam@example.com", password: "another long one" },
    });
  });

  test("an unconfirmed address is told to check the inbox", async () => {
    signInAnswer = { status: 403, body: { code: "EMAIL_NOT_VERIFIED", message: "x" } };
    const user = userEvent.setup();
    renderPage(<SignIn onDone={() => {}} />);
    await user.type(await screen.findByLabelText("Username or e-mail"), "sam");
    await user.type(screen.getByLabelText("Password"), "another long one");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/confirm your e-mail/i);
  });

  test("links to sign up and to a forgotten password, when the server offers them", async () => {
    renderPage(<SignIn onDone={() => {}} />);
    expect(await screen.findByRole("link", { name: "Create an account" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Forgot your password?" })).toBeInTheDocument();
  });

  test("self-hosted without e-mail shows neither", async () => {
    status = { open: false, reason: "invite", mail: false };
    renderPage(<SignIn onDone={() => {}} />);
    await screen.findByLabelText("Username or e-mail");
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Create an account" })).toBeNull(),
    );
    expect(screen.queryByRole("link", { name: "Forgot your password?" })).toBeNull();
  });

  test("after confirming, the sign-in page says the address is confirmed", async () => {
    renderPage(<SignIn onDone={() => {}} notice="verified" />);
    expect(await screen.findByRole("status")).toHaveTextContent(/confirmed/i);
  });

  test("an expired confirmation link does not say confirmed", async () => {
    renderPage(<SignIn onDone={() => {}} notice="expired" />);
    const note = await screen.findByRole("status");
    expect(note).toHaveTextContent(/no longer works/i);
    expect(note).not.toHaveTextContent(/confirmed\./i);
  });
});

describe("a forgotten password", () => {
  test("ask for a link; the answer never says whether the address has an account", async () => {
    const user = userEvent.setup();
    renderPage(<ForgotPassword />);
    await user.type(await screen.findByLabelText("E-mail"), "sam@example.com");
    await user.click(screen.getByRole("button", { name: "Send the link" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "forgot",
        body: { email: "sam@example.com", redirectTo: "/reset-password" },
      }),
    );
    expect(await screen.findByText(/if an account uses this address/i)).toBeInTheDocument();
  });

  test("a new password with the token from the link", async () => {
    const user = userEvent.setup();
    renderPage(<ResetPassword token="tok123" />);
    await user.type(await screen.findByLabelText("New password"), "a brand new one");
    await user.click(screen.getByRole("button", { name: "Save the new password" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: "reset",
        body: { token: "tok123", newPassword: "a brand new one" },
      }),
    );
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });

  test("an expired or wrong link says so and offers a new one", async () => {
    renderPage(<ResetPassword error="INVALID_TOKEN" />);
    expect(
      await screen.findByRole("heading", { name: "This link no longer works" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Send a new link" })).toBeInTheDocument();
  });
});
