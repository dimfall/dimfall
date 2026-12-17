import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { MyPlex } from "../src/features/settings/MyPlex.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const ID = "22222222-2222-4222-8222-222222222222";
let linked = false;
let sent: unknown[] = [];
let reimportBodies: unknown[] = [];
let reading = false;

const view = () => ({
  servers: [
    {
      id: ID,
      kind: "jellyfin",
      name: "Home Jellyfin",
      link: linked
        ? {
            remoteName: "robin",
            importedAt: reading ? null : "2026-11-14T10:00:00.000Z",
            error: null,
            reimport: reading ? null : { added: 11, removed: 52, unmatched: 0 },
          }
        : null,
    },
  ],
});
const problem = (status: number, code: string) =>
  HttpResponse.json({ type: "about:blank", title: code, status, code }, { status });

const server = setupServer(
  http.get("*/api/v1/me/media-servers", () => HttpResponse.json(view())),
  http.post("*/api/v1/me/media-servers/:id/sign-in", async ({ request }) => {
    const body = (await request.json()) as { username: string; password: string };
    sent.push(body);
    if (body.password !== "right one") return problem(403, "wrong_credentials");
    linked = true;
    return HttpResponse.json(view());
  }),
  http.post("*/api/v1/me/media-servers/:id/reimport", async ({ request }) => {
    sent.push("reimport");
    reimportBodies.push(await request.json());
    reading = true;
    return HttpResponse.json(view());
  }),
  http.delete("*/api/v1/me/media-servers/:id/link", () => {
    linked = false;
    return HttpResponse.json(view());
  }),
);
beforeAll(() => server.listen());
beforeEach(() => {
  linked = false;
  reading = false;
  sent = [];
  reimportBodies = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MyPlex />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("linking my own Jellyfin or Emby user", () => {
  test("sign in once: a wrong password says so, the right one links", async () => {
    const user = userEvent.setup();
    mount();
    expect(await screen.findByText("Not linked")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Link my account" }));
    const name = screen.getByLabelText("Username on Home Jellyfin");
    const password = screen.getByLabelText("Password");
    expect(name).toHaveFocus();
    expect(password).toHaveAttribute("type", "password");
    // Another service's password: the browser must not fill in this app's own.
    expect(password).toHaveAttribute("autocomplete", "new-password");
    expect(name).toHaveAttribute("autocomplete", "off");

    await user.type(name, "robin");
    await user.type(password, "wrong");
    await user.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong username or password.");
    // The password is cleared for the next try; the name stays.
    expect(password).toHaveValue("");
    expect(name).toHaveValue("robin");

    await user.type(password, "right one");
    await user.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByText("Linked as robin")).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(sent).toEqual([
      { username: "robin", password: "wrong" },
      { username: "robin", password: "right one" },
    ]);
  });

  test.each([
    [
      429,
      "too_many_attempts",
      "Too many wrong passwords. Wait a quarter of an hour and try again.",
    ],
    [409, "taken", "That user is already linked to someone else here."],
    [422, "unreachable", "Home Jellyfin could not be reached. Try again later."],
  ])("a %i answer (%s) is shown in words", async (status, code, words) => {
    server.use(http.post("*/api/v1/me/media-servers/:id/sign-in", () => problem(status, code)));
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("button", { name: "Link my account" }));
    await user.type(screen.getByLabelText("Username on Home Jellyfin"), "robin");
    await user.type(screen.getByLabelText("Password"), "right one");
    await user.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
  });

  test("Cancel closes the form and gives the focus back", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("button", { name: "Link my account" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Link my account" })).toHaveFocus();
  });

  test("a linked account can be unlinked, after a confirmation", async () => {
    linked = true;
    const user = userEvent.setup();
    mount();
    expect(await screen.findByText("Linked as robin")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unlink" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Unlink your account on Home Jellyfin?");
    await user.click(screen.getByRole("button", { name: "Unlink" }));
    expect(await screen.findByText("Not linked")).toBeInTheDocument();
  });
});

describe("reading my history again", () => {
  test("asks once, then shows importing; the last run is a muted line", async () => {
    linked = true;
    const user = userEvent.setup();
    mount();
    expect(
      await screen.findByText("Read again: 11 added, 52 removed, 0 not matched"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import my history again" }));
    expect(sent).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Viewings from Home Jellyfin are read again; ones you added yourself stay.",
    );
    await user.click(
      within(screen.getByRole("alert")).getByRole("button", { name: "Import my history again" }),
    );
    expect(await screen.findByText("Bringing the history in…")).toBeInTheDocument();
    expect(sent).toEqual(["reimport"]);
    expect(screen.queryByRole("button", { name: "Import my history again" })).toBeNull();
  });

  test("removing what the server no longer shows is a checkbox, off unless ticked", async () => {
    linked = true;
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("button", { name: "Import my history again" }));
    const box = screen.getByRole("checkbox", {
      name: "Also remove what the server no longer shows as watched",
    });
    expect(box).not.toBeChecked();
    expect(screen.getByText("Only to clean up an earlier import.")).toBeInTheDocument();
    await user.click(box);
    await user.click(
      within(screen.getByRole("alert")).getByRole("button", { name: "Import my history again" }),
    );
    await screen.findByText("Bringing the history in…");
    expect(reimportBodies).toEqual([{ removeMissing: true }]);
  });

  test("pressed while the server is being read: a short message, nothing starts", async () => {
    linked = true;
    server.use(
      http.post("*/api/v1/me/media-servers/:id/reimport", () =>
        HttpResponse.json(
          { type: "about:blank", title: "busy", status: 409, code: "busy" },
          { status: 409 },
        ),
      ),
    );
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("button", { name: "Import my history again" }));
    await user.click(
      within(screen.getByRole("alert")).getByRole("button", { name: "Import my history again" }),
    );
    expect(
      await screen.findByText("This server is being read right now. Try again in a minute."),
    ).toBeInTheDocument();
  });
});
