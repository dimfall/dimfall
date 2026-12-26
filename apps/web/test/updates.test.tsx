import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Updates } from "../src/features/admin/Updates.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const OFF = {
  enabled: false,
  channel: "stable",
  current: "1.0.0",
  state: "off",
  checkedAt: null,
  latest: null,
  error: null,
  retryAt: null,
};
const RELEASE = {
  version: "1.1.0",
  url: "https://github.com/someone/dimfall/releases/tag/v1.1.0",
  notes: "What's Changed\n* Calendar <img src=x onerror=alert(1)> by someone",
  migrations: true,
  publishedAt: "2026-12-01T10:00:00Z",
  prerelease: false,
};

let status: Record<string, unknown> = OFF;
let afterCheck: Record<string, unknown> | null = null;
let fail = false;
const calls: { path: string; body?: unknown }[] = [];

const server = setupServer(
  http.get("*/api/v1/instance/updates", () =>
    fail ? HttpResponse.json({}, { status: 500 }) : HttpResponse.json(status),
  ),
  http.patch("*/api/v1/instance/updates", async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    calls.push({ path: "patch", body });
    status = { ...status, ...body, state: body.enabled === false ? "off" : "current" };
    return HttpResponse.json(status);
  }),
  http.post("*/api/v1/instance/updates/check", () => {
    calls.push({ path: "check" });
    if (afterCheck) status = afterCheck;
    return HttpResponse.json(status);
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  status = OFF;
  afterCheck = null;
  fail = false;
  calls.length = 0;
  onlineManager.setOnline(true);
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <Updates />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("the update check in Settings", () => {
  test("off: the running version, a switch that is off, and no check button", async () => {
    renderIt();
    expect(await screen.findByText("This server runs version 1.0.0.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Check for updates" })).not.toBeChecked();
    expect(screen.getByText(/Off\. New releases are listed on GitHub/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check now" })).toBeNull();
  });

  test("switching on sends only the switch, then shows the channel and up to date", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole("switch", { name: "Check for updates" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "patch", body: { enabled: true } }));
    expect(await screen.findByText("Up to date.")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Which releases" }), "beta");
    await waitFor(() => expect(calls).toContainEqual({ path: "patch", body: { channel: "beta" } }));
    expect(await screen.findByText(/Betas arrive first/)).toBeInTheDocument();
  });

  test("an update: version, the migration warning, notes as text, how to update", async () => {
    status = { ...OFF, enabled: true, state: "available", checkedAt: Date.now(), latest: RELEASE };
    const user = userEvent.setup();
    const { container } = renderIt();
    expect(
      await screen.findByRole("heading", { name: "Version 1.1.0 is available" }),
    ).toBeVisible();
    expect(screen.getByRole("note")).toHaveTextContent(/This release changes the database/);
    expect(screen.getByText("docker compose pull && docker compose up -d")).toBeInTheDocument();
    expect(screen.getByText("bash /root/proxmox.sh update")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the release on GitHub" })).toHaveAttribute(
      "href",
      RELEASE.url,
    );
    const toggle = screen.getByRole("button", { name: "Show the release notes" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    // Shown as text: the tag in the notes is never turned into an element.
    expect(await screen.findByText(/Calendar <img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  test("check now: checking, then the answer", async () => {
    status = { ...OFF, enabled: true, state: "current", checkedAt: Date.now() - 3_600_000 };
    afterCheck = { ...status, state: "available", checkedAt: Date.now(), latest: RELEASE };
    const user = userEvent.setup();
    renderIt();
    expect(await screen.findByText("Last checked 1 hour ago.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Check now" }));
    expect(await screen.findByText("Version 1.1.0 is available")).toBeInTheDocument();
    expect(calls).toContainEqual({ path: "check" });
  });

  test("a failed check and a rate limit say so", async () => {
    status = { ...OFF, enabled: true, state: "failed", error: "failed", checkedAt: null };
    const { unmount } = renderIt();
    expect(await screen.findByText("GitHub could not be reached.")).toBeInTheDocument();
    unmount();
    status = {
      ...OFF,
      enabled: true,
      state: "current",
      error: "rate_limited",
      retryAt: Date.now() + 3_600_000,
      checkedAt: Date.now() - 60_000,
    };
    renderIt();
    expect(await screen.findByText(/GitHub asks to wait a while/)).toBeInTheDocument();
  });

  test("a development build has nothing to compare with", async () => {
    status = { ...OFF, enabled: true, state: "dev", current: "0.0.0" };
    renderIt();
    expect(await screen.findByText(/development build/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check now" })).toBeNull();
  });

  test("offline: checking waits for the connection", async () => {
    status = { ...OFF, enabled: true, state: "current", checkedAt: Date.now() };
    renderIt();
    expect(await screen.findByText("Up to date.")).toBeInTheDocument();
    onlineManager.setOnline(false);
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check now" })).toBeDisabled();
  });

  test("when the status cannot load, it says so and offers to try again", async () => {
    fail = true;
    renderIt();
    expect(await screen.findByRole("alert")).toHaveTextContent(/That did not work/);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
