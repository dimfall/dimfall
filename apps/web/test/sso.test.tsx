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
import { queryClient } from "../src/app/query.ts";
import { SignInMethods } from "../src/features/account/SignInMethods.tsx";
import { SignInProviders } from "../src/features/admin/SignInProviders.tsx";
import { AcceptInvite } from "../src/features/setup/AcceptInvite.tsx";
import { SignIn } from "../src/features/setup/SignIn.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const leave = vi.hoisted(() => vi.fn());
vi.mock("../src/platform/index.ts", async (orig) => ({
  ...(await orig<typeof import("../src/platform/index.ts")>()),
  replaceLocation: leave,
}));

type Provider = { id: string; name: string; kind: "jellyfin" | "oidc" };
let providers: Provider[] = [];
let publicUrl = true;
let jellyfinAnswer: { status: number; body: Record<string, unknown> } = {
  status: 200,
  body: { token: "t", user: { id: "u", name: "Sam" } },
};
let methods: Record<string, unknown> = {};
let unlinkStatus = 204;
let oidcLinkStatus = 200;
let admin: Record<string, unknown> = {};
let saveStatus = 200;
const calls: { path: string; body?: unknown }[] = [];

const problem = (status: number, code: string, title = code) =>
  HttpResponse.json({ type: "x", title, status, code }, { status });

const server = setupServer(
  http.get("*/api/v1/instance", () =>
    HttpResponse.json({ mode: "selfhosted", passkeys: publicUrl, signInProviders: providers }),
  ),
  http.get("*/api/v1/signup/status", () => HttpResponse.json({ reason: "closed", mail: false })),
  http.get("*/api/v1/setup/status", () => HttpResponse.json({ needsSetup: false })),
  http.get("*/api/v1/invites/by-token/:token", () => HttpResponse.json({ role: "member" })),
  http.post("*/api/auth/sign-in/social", async ({ request }) => {
    calls.push({ path: "social", body: await request.json() });
    return HttpResponse.json({ url: "https://idp.example/authorize?x=1", redirect: true });
  }),
  http.post("*/api/auth/sign-in/jellyfin", async ({ request }) => {
    calls.push({ path: "jellyfin", body: await request.json() });
    return HttpResponse.json(jellyfinAnswer.body, { status: jellyfinAnswer.status });
  }),
  http.get("*/api/v1/account/sign-in-methods", () => HttpResponse.json(methods)),
  http.delete("*/api/v1/account/sign-in-methods/:id", ({ params }) => {
    calls.push({ path: `unlink:${params.id}` });
    return unlinkStatus === 204
      ? new HttpResponse(null, { status: 204 })
      : problem(unlinkStatus, "last_sign_in");
  }),
  http.post("*/api/v1/account/sign-in-methods/oidc/:id/link", async ({ request, params }) => {
    calls.push({ path: `link:${params.id}`, body: await request.json() });
    return oidcLinkStatus === 200
      ? HttpResponse.json({ url: "https://idp.example/link" })
      : problem(oidcLinkStatus, oidcLinkStatus === 403 ? "reauth_required" : "wrong_password");
  }),
  http.get("*/api/v1/admin/sign-in", () => HttpResponse.json(admin)),
  http.put("*/api/v1/admin/sign-in/jellyfin", async ({ request }) => {
    calls.push({ path: "put-jellyfin", body: await request.json() });
    return HttpResponse.json({ enabled: true, serverId: "s1", newAccounts: "invite" });
  }),
  http.post("*/api/v1/admin/sign-in/oidc", async ({ request }) => {
    calls.push({ path: "create", body: await request.json() });
    return saveStatus === 200
      ? HttpResponse.json({}, { status: 201 })
      : problem(422, "discovery_failed", "The issuer in the document does not match");
  }),
  http.patch("*/api/v1/admin/sign-in/oidc/:id", async ({ request, params }) => {
    calls.push({ path: `patch:${params.id}`, body: await request.json() });
    return HttpResponse.json({});
  }),
  http.delete("*/api/v1/admin/sign-in/oidc/:id", ({ params }) => {
    calls.push({ path: `delete:${params.id}` });
    return new HttpResponse(null, { status: 204 });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  providers = [];
  publicUrl = true;
  jellyfinAnswer = { status: 200, body: { token: "t", user: { id: "u", name: "Sam" } } };
  methods = { password: true, passkeys: 0, linked: [], available: [] };
  unlinkStatus = 204;
  oidcLinkStatus = 200;
  saveStatus = 200;
  admin = {
    jellyfin: { enabled: false, serverId: null, newAccounts: "invite" },
    servers: [],
    oidc: [],
    callbackBase: "https://tv.example.com/api/auth/callback/",
  };
  calls.length = 0;
  leave.mockClear();
  queryClient.clear();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPage(ui: React.ReactElement, path = "/") {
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
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  return render(<RouterProvider router={router} />);
}

const authentik: Provider = { id: "authentik", name: "Authentik", kind: "oidc" };
const jelly: Provider = { id: "jellyfin", name: "Jellyfin", kind: "jellyfin" };

describe("the sign-in page", () => {
  test("shows nothing extra when no provider is set up", async () => {
    renderPage(<SignIn onDone={() => {}} />);
    await screen.findByLabelText("Password");
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in with Jellyfin" })).toBeNull();
  });

  test("OIDC leaves for the provider and asks for sign-up", async () => {
    providers = [authentik];
    const user = userEvent.setup();
    renderPage(<SignIn onDone={() => {}} />);
    await user.click(await screen.findByRole("button", { name: "Continue with Authentik" }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith("https://idp.example/authorize?x=1"));
    expect(calls[0]?.body).toMatchObject({
      provider: "authentik",
      requestSignUp: true,
      errorCallbackURL: "/sign-in",
    });
  });

  test("Jellyfin opens a form without autofill and signs in", async () => {
    providers = [jelly];
    const done = vi.fn();
    const user = userEvent.setup();
    renderPage(<SignIn onDone={done} />);
    await user.click(await screen.findByRole("button", { name: "Sign in with Jellyfin" }));
    expect(screen.getByLabelText("Jellyfin password")).toHaveAttribute("autocomplete", "off");
    await user.type(screen.getByLabelText("Jellyfin username"), "sam");
    await user.type(screen.getByLabelText("Jellyfin password"), "pw");
    const form = screen.getByLabelText("Jellyfin username").closest("form") as HTMLElement;
    await user.click(within(form).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls[0]?.body).toEqual({ username: "sam", password: "pw" });
  });

  const askedForNew = async () => {
    providers = [jelly];
    jellyfinAnswer = { status: 409, body: { code: "new_account_confirm", message: "x" } };
    const done = vi.fn();
    const user = userEvent.setup();
    renderPage(<SignIn onDone={done} />);
    await user.click(await screen.findByRole("button", { name: "Sign in with Jellyfin" }));
    await user.type(screen.getByLabelText("Jellyfin username"), "sam");
    await user.type(screen.getByLabelText("Jellyfin password"), "pw");
    const form = screen.getByLabelText("Jellyfin username").closest("form") as HTMLElement;
    await user.click(within(form).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/No account here uses the Jellyfin user sam yet/)).toBeVisible();
    return { user, done };
  };

  test("a Jellyfin user nobody linked is asked first: a new account only when chosen", async () => {
    const { user, done } = await askedForNew();
    expect(done).not.toHaveBeenCalled();
    jellyfinAnswer = { status: 200, body: { token: "t", user: { id: "u", name: "Sam" } } };
    await user.click(screen.getByRole("button", { name: "Make a new account" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls.at(-1)?.body).toEqual({ username: "sam", password: "pw", create: true });
  });

  test("someone who already has an account is sent to sign in and link instead", async () => {
    const { user, done } = await askedForNew();
    await user.click(screen.getByRole("button", { name: "I already have an account" }));
    expect(await screen.findByText(/then link Jellyfin in Account/)).toBeVisible();
    expect(screen.queryByLabelText("Jellyfin password")).toBeNull();
    expect(calls.filter((c) => c.path === "jellyfin")).toHaveLength(1);
    expect(done).not.toHaveBeenCalled();
  });

  test.each([
    [401, "wrong_credentials", /Wrong Jellyfin username or password/],
    [429, "too_many_attempts", /Too many wrong passwords/],
    [401, "no_linked_account", /No account here is linked to this Jellyfin user/],
    [502, "jellyfin_unavailable", /could not be reached/],
  ])("Jellyfin answer %i %s is explained", async (status, code, text) => {
    providers = [jelly];
    jellyfinAnswer = { status, body: { code, message: code } };
    const user = userEvent.setup();
    renderPage(<SignIn onDone={() => {}} />);
    await user.click(await screen.findByRole("button", { name: "Sign in with Jellyfin" }));
    await user.type(screen.getByLabelText("Jellyfin username"), "sam");
    await user.type(screen.getByLabelText("Jellyfin password"), "pw");
    const form = screen.getByLabelText("Jellyfin username").closest("form") as HTMLElement;
    await user.click(within(form).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  test.each([
    ["account_not_linked", /link Authentik in Account/],
    ["sign_up_not_allowed", /Ask your admin for an invitation/],
    ["state_mismatch", /Try again/],
    ["something_new", /Signing in did not work/],
  ])("?error=%s shows its message once and is taken from the address", async (code, text) => {
    providers = [authentik];
    const read = vi.fn();
    renderPage(<SignIn onDone={() => {}} errorCode={code} onErrorRead={read} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(read).toHaveBeenCalled();
  });
});

describe("the invitation page", () => {
  test("offers Join with, carrying the token", async () => {
    providers = [authentik];
    const user = userEvent.setup();
    renderPage(<AcceptInvite token="tok" />);
    await user.click(await screen.findByRole("button", { name: "Join with Authentik" }));
    await waitFor(() => expect(leave).toHaveBeenCalled());
    expect(calls[0]?.body).toMatchObject({ additionalData: { inviteToken: "tok" } });
  });

  test("Join with Jellyfin carries the token too", async () => {
    providers = [jelly];
    const user = userEvent.setup();
    renderPage(<AcceptInvite token="tok" />);
    await user.click(await screen.findByRole("button", { name: "Join with Jellyfin" }));
    await user.type(screen.getByLabelText("Jellyfin username"), "sam");
    await user.type(screen.getByLabelText("Jellyfin password"), "pw");
    const form = screen.getByLabelText("Jellyfin username").closest("form") as HTMLElement;
    await user.click(within(form).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(calls.some((c) => c.path === "jellyfin")).toBe(true));
    expect(calls.find((c) => c.path === "jellyfin")?.body).toMatchObject({ inviteToken: "tok" });
  });

  test("no buttons without providers", async () => {
    renderPage(<AcceptInvite token="tok" />);
    await screen.findByRole("button", { name: "Create account" });
    expect(screen.queryByText("or")).toBeNull();
  });
});

describe("Account: sign-in methods", () => {
  test("back from the provider: a link that is there is reported, any other name is not", async () => {
    methods = {
      password: true,
      passkeys: 0,
      linked: [{ providerId: "authentik", name: "Authentik", kind: "oidc", label: null }],
      available: [],
    };
    const { unmount } = renderPage(<SignInMethods />, "/?linked=authentik");
    expect(await screen.findByText("Authentik is linked")).toBeInTheDocument();
    unmount();
    renderPage(<SignInMethods />, "/?linked=Your%20bank");
    expect(await screen.findByText("Authentik")).toBeInTheDocument();
    expect(screen.queryByText(/is linked/)).toBeNull();
  });

  test("hidden with no providers and nothing linked", async () => {
    renderPage(<SignInMethods />);
    await waitFor(() => expect(screen.queryByRole("heading")).toBeNull());
    expect(screen.queryByText("Sign-in methods")).toBeNull();
  });

  test("lists linked ones and unlinks after confirming", async () => {
    methods = {
      password: true,
      passkeys: 0,
      linked: [{ providerId: "authentik", name: "Authentik", kind: "oidc" }],
      available: [authentik],
    };
    const user = userEvent.setup();
    renderPage(<SignInMethods />);
    await user.click(await screen.findByRole("button", { name: "Unlink Authentik" }));
    await user.click(screen.getByRole("button", { name: "Unlink Authentik?" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "unlink:authentik" }));
  });

  test("the last way in is explained", async () => {
    methods = {
      password: false,
      passkeys: 0,
      linked: [{ providerId: "authentik", name: "Authentik", kind: "oidc" }],
      available: [authentik],
    };
    unlinkStatus = 409;
    const user = userEvent.setup();
    renderPage(<SignInMethods />);
    await user.click(await screen.findByRole("button", { name: "Unlink Authentik" }));
    await user.click(screen.getByRole("button", { name: "Unlink Authentik?" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This is your only way to sign in. Add a password or a passkey first.",
    );
  });

  test("linking OIDC asks for the password first, then follows the provider's address", async () => {
    methods = { password: true, passkeys: 0, linked: [], available: [authentik] };
    const user = userEvent.setup();
    renderPage(<SignInMethods />);
    const link = await screen.findByRole("button", { name: "Link Authentik" });
    // No password field until it is needed: browsers would fill the page in as a sign-in.
    expect(screen.queryByLabelText("Your password")).toBeNull();
    await user.click(link);
    expect(leave).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Your password"), "my password");
    await user.click(screen.getByRole("button", { name: "Link Authentik" }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith("https://idp.example/link"));
    expect(calls[0]?.body).toMatchObject({ password: "my password" });
  });

  test("without a password nothing is asked; a recent-sign-in answer is explained", async () => {
    methods = { password: false, passkeys: 1, linked: [], available: [authentik] };
    oidcLinkStatus = 403;
    const user = userEvent.setup();
    renderPage(<SignInMethods />);
    expect(screen.queryByLabelText("Your password")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Link Authentik" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sign out and in again to link a new sign-in method.",
    );
  });

  test("a wrong password is the passkey message", async () => {
    methods = { password: true, passkeys: 0, linked: [], available: [authentik] };
    oidcLinkStatus = 401;
    const user = userEvent.setup();
    renderPage(<SignInMethods />);
    await user.click(await screen.findByRole("button", { name: "Link Authentik" }));
    await user.type(screen.getByLabelText("Your password"), "nope");
    await user.click(screen.getByRole("button", { name: "Link Authentik" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That is not your password.");
  });

  test("shows the failure from the provider's return trip", async () => {
    methods = { password: true, passkeys: 0, linked: [], available: [authentik] };
    renderPage(<SignInMethods />, "/?error=unable_to_link_account");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not link/);
  });

  test("an error loading offers a retry", async () => {
    server.use(http.get("*/api/v1/account/sign-in-methods", () => problem(500, "boom")));
    renderPage(<SignInMethods />);
    expect(await screen.findByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe("Settings: ways to sign in", () => {
  test("Jellyfin without a server points to Media servers", async () => {
    renderPage(<SignInProviders />);
    expect(await screen.findByText("Connect a Jellyfin server first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Media servers" })).toBeInTheDocument();
  });

  test("Jellyfin: switching on saves the chosen server", async () => {
    admin = { ...admin, servers: [{ id: "s1", name: "Home Jellyfin" }] };
    const user = userEvent.setup();
    renderPage(<SignInProviders />);
    await user.click(await screen.findByRole("switch", { name: "Sign in with Jellyfin" }));
    await waitFor(() =>
      expect(calls[0]).toEqual({
        path: "put-jellyfin",
        body: { enabled: true, newAccounts: "invite", serverId: "s1" },
      }),
    );
  });

  test("without a public address OIDC says why and cannot be added", async () => {
    publicUrl = false;
    admin = { ...admin, callbackBase: null };
    renderPage(<SignInProviders />);
    expect(await screen.findByText(/need this server's public address/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a provider" })).toBeDisabled();
  });

  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Add a provider" }));
    const dialog = screen.getByRole("group", { name: "Add a provider" });
    await user.type(within(dialog).getByLabelText(/Display name/), "Authentik");
    await user.type(within(dialog).getByLabelText(/^ID/), "authentik");
    await user.type(within(dialog).getByLabelText(/Issuer URL/), "https://auth.example.com/o/x/");
    await user.type(within(dialog).getByLabelText(/Client ID/), "cid");
    await user.type(within(dialog).getByLabelText(/Client secret/), "shh");
    return dialog;
  }

  test("creating sends the secret once and shows the redirect URI to copy", async () => {
    const user = userEvent.setup();
    renderPage(<SignInProviders />);
    const dialog = await fill(user);
    expect(within(dialog).getByText(/\/api\/auth\/callback\/authentik$/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls[0]).toMatchObject({
        path: "create",
        body: { id: "authentik", clientSecret: "shh", newAccounts: "invite", enabled: true },
      }),
    );
  });

  test("a discovery failure shows under the issuer field", async () => {
    saveStatus = 422;
    const user = userEvent.setup();
    renderPage(<SignInProviders />);
    const dialog = await fill(user);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "Could not read the provider's settings: The issuer in the document does not match",
      ),
    ).toBeInTheDocument();
  });

  const existing = {
    id: "authentik",
    name: "Authentik",
    issuer: "https://auth.example.com",
    clientId: "cid",
    hasSecret: true,
    newAccounts: "invite",
    enabled: true,
    redirectUri: "https://dim.example/api/auth/callback/authentik",
    linkedAccounts: 3,
    onlyWayIn: 2,
  };

  test("editing with an empty secret keeps it, and the ID cannot change", async () => {
    admin = { ...admin, oidc: [existing] };
    const user = userEvent.setup();
    renderPage(<SignInProviders />);
    await user.click(await screen.findByRole("button", { name: "Edit Authentik" }));
    const dialog = screen.getByRole("group", { name: "Edit Authentik" });
    expect(within(dialog).queryByLabelText(/^ID/)).toBeNull();
    expect(within(dialog).getByText(existing.redirectUri)).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(/Display name/));
    await user.type(within(dialog).getByLabelText(/Display name/), "SSO");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls[0]?.path).toBe("patch:authentik"));
    expect(calls[0]?.body).not.toHaveProperty("clientSecret");
    expect(calls[0]?.body).toMatchObject({ name: "SSO" });
  });

  test("disabling is one switch", async () => {
    admin = { ...admin, oidc: [existing] };
    const user = userEvent.setup();
    renderPage(<SignInProviders />);
    await user.click(await screen.findByRole("switch", { name: "Authentik enabled" }));
    await waitFor(() => expect(calls[0]).toMatchObject({ body: { enabled: false } }));
  });

  test("deleting says how many people need a password reset", async () => {
    admin = { ...admin, oidc: [existing] };
    const user = userEvent.setup();
    renderPage(<SignInProviders />);
    await user.click(await screen.findByRole("button", { name: "Edit Authentik" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("2 people have no other way to sign in");
    await user.click(within(dialog).getByRole("button", { name: "Delete Authentik" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "delete:authentik" }));
  });

  test("loading error offers a retry", async () => {
    server.use(http.get("*/api/v1/admin/sign-in", () => problem(500, "boom")));
    renderPage(<SignInProviders />);
    expect(await screen.findByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
  });
});
