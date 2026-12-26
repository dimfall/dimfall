import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Backups, durationLabel, SystemHealth, sizeLabel } from "../src/features/admin/System.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const HEALTH = {
  version: "1.2.3",
  startedAt: 0,
  uptimeMs: 3 * 86_400_000,
  dataDir: "/data",
  disk: { freeBytes: 20 * 1024 ** 3, totalBytes: 64 * 1024 ** 3 },
  storage: { appDb: 3 * 1024 ** 2, catalogDb: 2 * 1024 ** 2, images: 0, avatars: 0, backups: 0 },
  proxy: { untrustedPeer: null as string | null, seenAt: null as number | null },
  jobs: { loop: true, waiting: 12, overdue: 0, failingCount: 0, failing: [] as unknown[] },
};
const FAILING = {
  id: 7,
  kind: "media.poll",
  error: "The server answered 500",
  stopped: true,
  failedAt: 1,
  nextAt: null,
  periodic: false,
};
const BACKUPS = {
  settings: { hour: 3, nightly: 7, weekly: 4, manual: 3 },
  preUpdateKept: 3,
  timeZone: "Europe/Brussels",
  running: null as null | { kind: string; step: string; startedAt: number },
  last: null as null | Record<string, unknown>,
  nextAt: Date.UTC(2026, 10, 28, 2),
  backups: [] as unknown[],
};
const MANUAL = {
  name: "20261127T120000000Z-manual",
  kind: "manual",
  createdAt: Date.UTC(2026, 10, 27, 12),
  bytes: 5 * 1024 ** 2,
};

let health: typeof HEALTH = HEALTH;
let backups: typeof BACKUPS = BACKUPS;
let fail = false;
let busy = false;
const calls: { path: string; body?: unknown }[] = [];

const server = setupServer(
  http.get("*/api/v1/instance/system", () =>
    fail ? HttpResponse.json({}, { status: 500 }) : HttpResponse.json(health),
  ),
  http.post("*/api/v1/instance/jobs/:id/retry", ({ params }) => {
    calls.push({ path: `retry ${params.id}` });
    health = { ...health, jobs: { ...health.jobs, failingCount: 0, failing: [] } };
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/v1/instance/backups", () =>
    fail ? HttpResponse.json({}, { status: 500 }) : HttpResponse.json(backups),
  ),
  http.patch("*/api/v1/instance/backups", async ({ request }) => {
    const body = (await request.json()) as Record<string, number>;
    calls.push({ path: "patch", body });
    backups = { ...backups, settings: { ...backups.settings, ...body } };
    return HttpResponse.json(backups);
  }),
  http.post("*/api/v1/instance/backups", () => {
    calls.push({ path: "run" });
    if (busy) {
      return HttpResponse.json(
        { type: "about:blank", title: "Busy", status: 409, code: "backup_running" },
        { status: 409, headers: { "content-type": "application/problem+json" } },
      );
    }
    const running = { kind: "manual", step: "catalog", startedAt: MANUAL.createdAt };
    // The next look finds it done.
    const started = { ...backups, running };
    backups = {
      ...backups,
      last: {
        kind: "manual",
        at: Date.now(),
        ok: true,
        name: MANUAL.name,
        error: null,
        durationMs: 900,
      },
      backups: [MANUAL],
    };
    return HttpResponse.json(started, { status: 202 });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(() => {
  health = HEALTH;
  backups = BACKUPS;
  fail = false;
  busy = false;
  calls.length = 0;
  onlineManager.setOnline(true);
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderIt(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe("formatting", () => {
  test("sizes and durations in words", () => {
    expect(sizeLabel(5 * 1024 ** 2)).toMatch(/^5 MB$/);
    expect(sizeLabel(512)).toMatch(/^512 byte/);
    expect(durationLabel(3 * 86_400_000)).toBe("3 days");
    expect(durationLabel(5 * 3_600_000)).toBe("5 hours");
    expect(durationLabel(90_000)).toBe("1 minute");
  });
});

describe("server health", () => {
  test("version, uptime, storage, the data folder and running jobs", async () => {
    renderIt(<SystemHealth />);
    expect(await screen.findByText("1.2.3")).toBeInTheDocument();
    expect(screen.getByText("3 days")).toBeInTheDocument();
    expect(screen.getByText("5 MB")).toBeInTheDocument();
    expect(screen.getByText("20 GB free of 64 GB")).toBeInTheDocument();
    expect(screen.getByText("/data")).toBeInTheDocument();
    expect(screen.getByText("Running. 12 jobs are planned.")).toBeInTheDocument();
    expect(screen.getByText("No job is failing.")).toBeInTheDocument();
  });

  test("forwarded headers from a peer that is not trusted are warned about", async () => {
    const { unmount } = renderIt(<SystemHealth />);
    await screen.findByText("1.2.3");
    expect(screen.queryByText(/forwarded headers/)).not.toBeInTheDocument();
    unmount();
    health = { ...HEALTH, proxy: { untrustedPeer: "172.18.0.2", seenAt: 1 } };
    renderIt(<SystemHealth />);
    expect(await screen.findByText(/172\.18\.0\.2 carry forwarded headers/)).toBeInTheDocument();
  });

  test("paused with WORKER=off, and late jobs are called out", async () => {
    health = { ...HEALTH, jobs: { ...HEALTH.jobs, loop: false } };
    const { unmount } = renderIt(<SystemHealth />);
    expect(
      await screen.findByText(/^Paused\. This server was started with WORKER=off/),
    ).toBeInTheDocument();
    unmount();
    health = { ...HEALTH, jobs: { ...HEALTH.jobs, overdue: 1 } };
    renderIt(<SystemHealth />);
    expect(
      await screen.findByText("Behind: 1 job is more than five minutes late."),
    ).toBeInTheDocument();
  });

  test("a failing job shows its error and can be retried", async () => {
    const user = userEvent.setup();
    health = { ...HEALTH, jobs: { ...HEALTH.jobs, failingCount: 1, failing: [FAILING] } };
    renderIt(<SystemHealth />);
    expect(await screen.findByText("Media servers")).toBeInTheDocument();
    expect(screen.getByText("The server answered 500")).toBeInTheDocument();
    expect(screen.getByText("Stopped after five tries")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry now" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "retry 7" }));
    expect(await screen.findByText("No job is failing.")).toBeInTheDocument();
  });

  test("an error can be retried", async () => {
    fail = true;
    renderIt(<SystemHealth />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("1.2.3")).toBeInTheDocument();
  });
});

describe("backups", () => {
  test("none yet: the warning, the next scheduled time, an empty list and the settings", async () => {
    renderIt(<Backups />);
    expect(await screen.findByText(/as safely as a password/)).toBeInTheDocument();
    expect(screen.getByText("No backup yet.")).toBeInTheDocument();
    expect(screen.getByText(/^Next scheduled backup:/)).toBeInTheDocument();
    expect(screen.getByText(/^None yet\./)).toBeInTheDocument();
    expect(screen.getByText("Server time (Europe/Brussels).")).toBeInTheDocument();
    expect(screen.getByText(/keeps the last 3\./)).toBeInTheDocument();
    expect(screen.getByText(/Restoring happens on the server/)).toBeInTheDocument();
    // Never a download: a backup holds the secret key.
    expect(screen.queryByRole("link", { name: /download/i })).toBeNull();
  });

  test("Run backup now shows the progress, then the result in the list", async () => {
    const user = userEvent.setup();
    renderIt(<Backups />);
    await user.click(await screen.findByRole("button", { name: "Run backup now" }));
    await waitFor(() => expect(calls).toContainEqual({ path: "run" }));
    expect(
      await screen.findByText(/^Last backup complete: manual, /, {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    const list = screen.getByRole("list");
    expect(within(list).getByText("manual")).toBeInTheDocument();
    expect(within(list).getByText("5 MB")).toBeInTheDocument();
  });

  test("while a backup runs, the button waits and the step is shown", async () => {
    backups = { ...BACKUPS, running: { kind: "nightly", step: "app", startedAt: 1 } };
    renderIt(<Backups />);
    expect(await screen.findByText("Backing up: your data")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run backup now" })).toBeDisabled();
  });

  test("a failed backup says why", async () => {
    backups = {
      ...BACKUPS,
      last: {
        kind: "nightly",
        at: Date.now(),
        ok: false,
        name: null,
        error: "No space left",
        durationMs: 5,
      },
    };
    renderIt(<Backups />);
    expect(
      await screen.findByText(/The last backup failed (.*): No space left/),
    ).toBeInTheDocument();
  });

  test("offline: Run backup now waits for the connection", async () => {
    renderIt(<Backups />);
    const button = await screen.findByRole("button", { name: "Run backup now" });
    expect(button).toBeEnabled();
    act(() => onlineManager.setOnline(false));
    await waitFor(() => expect(button).toBeDisabled());
  });

  test("changing how many daily backups to keep sends only that", async () => {
    const user = userEvent.setup();
    renderIt(<Backups />);
    await user.selectOptions(await screen.findByRole("combobox", { name: "Daily backups" }), "14");
    await waitFor(() => expect(calls).toContainEqual({ path: "patch", body: { nightly: 14 } }));
  });
});
