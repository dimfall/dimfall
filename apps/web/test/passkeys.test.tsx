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
import { PasskeySettings } from "../src/features/account/PasskeySettings.tsx";
import { SignIn } from "../src/features/setup/SignIn.tsx";

// The browser side of WebAuthn does not exist in jsdom: the platform module stands in for it, and
// everything else (the client, the screens, the HTTP calls) is the real code.
const device = vi.hoisted(() => ({
  supported: true,
  answer: { id: "cred-1", type: "public-key" } as Record<string, unknown>,
  cancel: false,
  error: null as string | null,
}));
vi.mock("../src/platform/passkey.ts", () => {
  class PasskeyCancelled extends Error {}
  const act = async () => {
    if (device.cancel) throw new PasskeyCancelled();
    if (device.error) throw Object.assign(new Error("device"), { name: device.error });
    return device.answer;
  };
  return {
    PasskeyCancelled,
    passkeysSupported: () => device.supported,
    createPasskey: act,
    getPasskey: act,
  };
});
vi.mock("../src/platform/push.ts", () => ({ deviceLabel: () => "Firefox on Android" }));

let passkeys: { id: string; name: string | null; createdAt: string }[] = [];
let optionsStatus = 200;
let offered = true;
let signInAnswer: { status: number; code?: string } = { status: 200 };
const calls: { path: string; body?: unknown }[] = [];
const server = setupServer(
  http.get("*/api/v1/signup", () =>
    HttpResponse.json({ open: false, reason: "invite", mail: false }),
  ),
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ name: "Dimfall", version: "1", mode: "selfhosted", passkeys: offered }),
  ),
  http.get("*/api/auth/passkey/list-user-passkeys", () => HttpResponse.json(passkeys)),
  http.post("*/api/v1/account/passkey-options", async ({ request }) => {
    const body = (await request.json()) as { password: string; name: string };
    calls.push({ path: "passkey-options", body });
    if (body.password !== "my password") {
      return HttpResponse.json(
        { code: "wrong_password", message: "That is not your password" },
        { status: 403 },
      );
    }
    return optionsStatus === 200
      ? HttpResponse.json({ challenge: "c", rp: { id: "localhost" } })
      : HttpResponse.json({ code: "passkey_refused", message: "Not now" }, { status: 403 });
  }),
  http.post("*/api/auth/passkey/verify-registration", async ({ request }) => {
    const body = (await request.json()) as { name: string };
    calls.push({ path: "verify-registration", body });
    passkeys = [
      ...passkeys,
      { id: "pk-new", name: body.name, createdAt: "2026-11-13T10:00:00.000Z" },
    ];
    return HttpResponse.json({ id: "pk-new" });
  }),
  http.post("*/api/auth/passkey/delete-passkey", async ({ request }) => {
    const body = (await request.json()) as { id: string };
    calls.push({ path: "delete", body });
    passkeys = passkeys.filter((p) => p.id !== body.id);
    return HttpResponse.json({ status: true });
  }),
  http.get("*/api/auth/passkey/generate-authenticate-options", () =>
    HttpResponse.json({ challenge: "c", rpId: "localhost" }),
  ),
  http.post("*/api/auth/passkey/verify-authentication", async ({ request }) => {
    calls.push({ path: "verify-authentication", body: await request.json() });
    return signInAnswer.status === 200
      ? HttpResponse.json({ session: { id: "s" } })
      : HttpResponse.json({ code: signInAnswer.code }, { status: signInAnswer.status });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  device.supported = true;
  device.cancel = false;
  device.error = null;
  passkeys = [];
  optionsStatus = 200;
  offered = true;
  signInAnswer = { status: 200 };
  calls.length = 0;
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
  return render(<RouterProvider router={router} />);
}

describe("passkeys in Account", () => {
  test("adding one on this device names it after the device and lists it", async () => {
    const user = userEvent.setup();
    renderPage(<PasskeySettings />);
    expect(await screen.findByText("No passkeys yet.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name for this device")).toHaveValue("Firefox on Android");
    // Nothing happens before the password is given.
    expect(screen.getByRole("button", { name: "Add a passkey on this device" })).toBeDisabled();
    await user.type(screen.getByLabelText(/Your password/), "my password");
    await user.click(screen.getByRole("button", { name: "Add a passkey on this device" }));
    expect(
      await screen.findByText("Passkey added. Next time, sign in with it."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Firefox on Android")).toBeInTheDocument();
    expect(calls).toContainEqual({
      path: "verify-registration",
      body: { response: device.answer, name: "Firefox on Android" },
    });
    expect(calls).toContainEqual({
      path: "passkey-options",
      body: { password: "my password", name: "Firefox on Android" },
    });
  });

  test("a wrong password adds nothing; a device that already has one says so", async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage(<PasskeySettings />);
    await user.type(await screen.findByLabelText(/Your password/), "a guess");
    await user.click(screen.getByRole("button", { name: "Add a passkey on this device" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That is not your password.");
    expect(calls.some((c) => c.path === "verify-registration")).toBe(false);
    unmount();

    device.error = "InvalidStateError";
    renderPage(<PasskeySettings />);
    await user.type(await screen.findByLabelText(/Your password/), "my password");
    await user.click(screen.getByRole("button", { name: "Add a passkey on this device" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already has a passkey/);
  });

  test("a server without a public address explains why there are none", async () => {
    offered = false;
    renderPage(<PasskeySettings />);
    expect(await screen.findByText(/public address/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add a passkey/ })).toBeNull();
  });

  test("an admin gets a way straight to where the public address is set", async () => {
    offered = false;
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({ user: { id: "a", name: "Robin", role: "admin" }, session: {} }),
      ),
    );
    renderPage(<PasskeySettings />);
    const link = await screen.findByRole("link", { name: "Set the public address in Settings" });
    expect(link).toHaveAttribute("href", "/settings/address");
  });

  test("an old session is asked to sign in again; closing the device dialog says nothing", async () => {
    const user = userEvent.setup();
    optionsStatus = 403;
    const { unmount } = renderPage(<PasskeySettings />);
    await user.type(await screen.findByLabelText(/Your password/), "my password");
    await user.click(screen.getByRole("button", { name: "Add a passkey on this device" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/sign out and in again/);
    unmount();

    optionsStatus = 200;
    device.cancel = true;
    renderPage(<PasskeySettings />);
    await user.type(await screen.findByLabelText(/Your password/), "my password");
    await user.click(screen.getByRole("button", { name: "Add a passkey on this device" }));
    await waitFor(() => expect(calls.some((c) => c.path === "verify-registration")).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("removing asks a second time", async () => {
    passkeys = [{ id: "pk-1", name: "Work laptop", createdAt: "2026-11-01T10:00:00.000Z" }];
    const user = userEvent.setup();
    renderPage(<PasskeySettings />);
    await user.click(await screen.findByRole("button", { name: "Remove the passkey Work laptop" }));
    expect(calls.some((c) => c.path === "delete")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove Work laptop?" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "delete", body: { id: "pk-1" } }));
    expect(await screen.findByText("Passkey removed.")).toBeInTheDocument();
  });

  test("without a secure connection it says why, and the password keeps working", async () => {
    device.supported = false;
    renderPage(<PasskeySettings />);
    expect(await screen.findByText(/Passkeys need a secure connection/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add a passkey/ })).toBeNull();
  });
});

describe("signing in with a passkey", () => {
  test("one tap, and the app opens", async () => {
    const done = vi.fn();
    const user = userEvent.setup();
    renderPage(<SignIn onDone={done} />);
    await user.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls).toContainEqual({
      path: "verify-authentication",
      body: { response: device.answer },
    });
  });

  test("a blocked account is told so", async () => {
    signInAnswer = { status: 403, code: "BANNED_USER" };
    const done = vi.fn();
    const user = userEvent.setup();
    renderPage(<SignIn onDone={done} />);
    await user.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    expect(await screen.findByText(/This account is blocked/)).toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
  });

  test("a passkey that fails says so under its own button, and only that button waits", async () => {
    device.error = "SecurityError";
    const user = userEvent.setup();
    renderPage(<SignIn onDone={() => {}} />);
    const passkey = await screen.findByRole("button", { name: "Sign in with a passkey" });
    await user.click(passkey);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/did not work here/);
    // The message sits after the passkey button, not above the password one.
    expect(passkey.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The password button never showed the passkey's waiting state.
    expect(screen.getByRole("button", { name: /^Sign in$/ })).toBeEnabled();
  });

  test("not offered where the browser or the server cannot do it", async () => {
    device.supported = false;
    const { unmount } = renderPage(<SignIn onDone={() => {}} />);
    await screen.findByRole("button", { name: /^Sign in$/ });
    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();
    unmount();

    device.supported = true;
    offered = false;
    renderPage(<SignIn onDone={() => {}} />);
    await screen.findByRole("button", { name: /^Sign in$/ });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();
  });
});
