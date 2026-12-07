import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { Wizard } from "../src/features/setup/Wizard.tsx";

const calls: { path: string; body: unknown }[] = [];
const server = setupServer(
  http.post("*/api/v1/setup/code", async ({ request }) => {
    const { code } = (await request.json()) as { code: string };
    calls.push({ path: "code", body: code });
    return code === "GOOD-CODE-0000"
      ? new HttpResponse(null, { status: 204 })
      : HttpResponse.json(
          { type: "x", title: "no", status: 403, code: "setup_code_invalid" },
          { status: 403, headers: { "content-type": "application/problem+json" } },
        );
  }),
  http.post("*/api/v1/setup", async ({ request }) => {
    calls.push({ path: "setup", body: await request.json() });
    return HttpResponse.json({ userId: "u1" }, { status: 201 });
  }),
  http.post("*/api/auth/sign-in/username", async ({ request }) => {
    calls.push({ path: "sign-in", body: await request.json() });
    return HttpResponse.json({ token: "t", user: { id: "u1", name: "Rowan" } });
  }),
  http.patch("*/api/v1/instance/settings", async ({ request }) => {
    calls.push({ path: "settings", body: await request.json() });
    return HttpResponse.json({});
  }),
  http.put("*/api/v1/instance/tmdb", async ({ request }) => {
    calls.push({ path: "tmdb", body: await request.json() });
    return HttpResponse.json({ source: "admin" });
  }),
  http.patch("*/api/v1/instance/updates", async ({ request }) => {
    calls.push({ path: "updates", body: await request.json() });
    return HttpResponse.json({});
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  calls.length = 0;
});
afterAll(() => server.close());

async function continueTo(user: ReturnType<typeof userEvent.setup>, heading: RegExp) {
  await user.click(screen.getByRole("button", { name: /continue/i }));
  return screen.findByRole("heading", { name: heading });
}

test("a wrong setup code stays on the first step with a message", async () => {
  const user = userEvent.setup();
  render(<Wizard onDone={() => {}} />);
  await user.type(screen.getByRole("textbox", { name: "Setup code" }), "BAD-CODE-1111");
  await user.click(screen.getByRole("button", { name: /continue/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/code is not right/i);
  expect(screen.getByRole("heading", { name: /welcome/i })).toBeInTheDocument();
});

// Five steps of typing: slow when the whole suite runs at once, hence the longer limit.
test("the full flow creates the admin, signs in and saves the address", async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  render(<Wizard onDone={done} />);

  await user.type(screen.getByRole("textbox", { name: "Setup code" }), "GOOD-CODE-0000");
  await continueTo(user, /create the admin account/i);

  // Short password and bad username are caught before anything is sent.
  await user.type(screen.getByLabelText("Name"), "Rowan");
  await user.type(screen.getByLabelText("Username"), "r");
  await user.type(screen.getByLabelText("Password"), "short");
  await user.click(screen.getByRole("button", { name: /continue/i }));
  expect(await screen.findByText(/3 to 32 letters/i)).toBeInTheDocument();
  expect(
    screen.getByText(/at least 10 characters\./i, { selector: "[slot=errorMessage]" }),
  ).toBeInTheDocument();

  await user.clear(screen.getByLabelText("Username"));
  await user.type(screen.getByLabelText("Username"), "rowan");
  await user.clear(screen.getByLabelText("Password"));
  await user.type(screen.getByLabelText("Password"), "correct horse 1");
  await continueTo(user, /where will people reach/i);

  await user.clear(screen.getByLabelText("Public address"));
  await user.type(screen.getByLabelText("Public address"), "https://tv.example.test");
  await user.type(screen.getByLabelText(/trusted proxies/i), "10.0.0.0/8");
  // The update check is offered here, off until the admin switches it on (ADR 0011).
  const updates = screen.getByRole("switch", { name: "Check for updates" });
  expect(updates).not.toBeChecked();
  await user.click(updates);
  // The TMDB key: optional, saved once signed in.
  await continueTo(user, /where titles come from/i);
  await user.type(screen.getByLabelText("TMDB key"), "a-tmdb-key-of-enough-length");
  await continueTo(user, /is ready/i);
  expect(screen.getByText(/sign in as rowan/i)).toBeInTheDocument();
  expect(screen.getByText("Update check").nextElementSibling).toHaveTextContent("On");

  await user.click(screen.getByRole("button", { name: /create account and sign in/i }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(calls.map((c) => c.path)).toEqual([
    "code",
    "setup",
    "sign-in",
    "settings",
    "updates",
    "tmdb",
  ]);
  expect(calls[5]?.body).toEqual({ key: "a-tmdb-key-of-enough-length" });
  expect(calls[4]?.body).toEqual({ enabled: true });
  expect(calls[1]?.body).toEqual({
    code: "GOOD-CODE-0000",
    name: "Rowan",
    username: "rowan",
    password: "correct horse 1",
  });
  expect(calls[3]?.body).toEqual({
    publicUrl: "https://tv.example.test",
    trustedProxies: ["10.0.0.0/8"],
  });
}, 15_000);

test("on a public instance the wizard makes the operator account and asks no address", async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  render(<Wizard mode="public" onDone={done} />);
  expect(screen.getByText(/operator account/i, { selector: "p" })).toBeInTheDocument();
  await user.type(screen.getByRole("textbox", { name: "Setup code" }), "GOOD-CODE-0000");
  await continueTo(user, /create the operator account/i);
  await user.type(screen.getByLabelText("Name"), "Rowan");
  await user.type(screen.getByLabelText("Username"), "rowan");
  await user.type(screen.getByLabelText("Password"), "correct horse 1");
  // No address step: the key (left empty), then the review.
  await continueTo(user, /where titles come from/i);
  await continueTo(user, /is ready/i);
  expect(screen.queryByText("Public address")).toBeNull();
  await user.click(screen.getByRole("button", { name: /create account and sign in/i }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  // The public address comes from the server's configuration, never from the wizard.
  expect(calls.map((c) => c.path)).toEqual(["code", "setup", "sign-in"]);
});
