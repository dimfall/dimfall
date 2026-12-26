import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { rememberWith } from "../src/features/friends/lastWith.ts";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { useMark } from "../src/features/tracking/useMark.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const sam = { id: "u-sam", name: "Sam", username: "sam" };
const noor = { id: "u-noor", name: "Noor", username: "noor" };
let friends = [sam];
const posted: { events: { id: string }[]; with?: string[] }[] = [];

const server = setupServer(
  http.get("*/api/v1/friends", () =>
    HttpResponse.json({
      friends,
      incoming: [],
      outgoing: [],
      everyoneConnected: true,
      canAddByEmail: false,
      canInvite: false,
      canSearch: false,
      findableByEmail: false,
      shareActivity: false,
    }),
  ),
  http.post("*/api/v1/events", async ({ request }) => {
    const body = (await request.json()) as (typeof posted)[number];
    posted.push(body);
    return HttpResponse.json({ created: body.events.map((e) => e.id), existing: [], rejected: [] });
  }),
  http.get("*/api/v1/*", () => HttpResponse.json({}, { status: 404 })),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  posted.length = 0;
  friends = [sam];
  localStorage.clear();
  vi.useRealTimers();
});
afterAll(() => server.close());

function Marker({ with: ids }: { with?: string[] }) {
  const { mark } = useMark();
  return (
    <button
      type="button"
      onClick={() =>
        mark({
          titleKey: "movie:1",
          items: [{ episodeId: null, watchedAt: null, precision: "unknown" }],
          message: "Marked as watched",
          ...(ids ? { with: ids } : {}),
        })
      }
    >
      Mark
    </button>
  );
}

function show(props: { with?: string[] } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  registerMutationDefaults(client);
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <Marker {...props} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("watched with, right after marking", () => {
  test("one friend: a single button that asks them for the same viewing", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Mark" }));
    await user.click(await screen.findByRole("button", { name: "Watched with Sam" }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]?.with).toEqual(["u-sam"]);
    expect(posted[1]?.events.map((e) => e.id)).toEqual(posted[0]?.events.map((e) => e.id));
    expect(await screen.findByText("Asked Sam")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Watched with Sam" })).toBeNull();
    // The mark can still be undone.
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  test("more friends stay behind one button until it is pressed", async () => {
    friends = [noor, sam];
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Mark" }));
    const more = await screen.findByRole("button", { name: "Watched with someone" });
    expect(screen.queryByRole("button", { name: "Noor" })).toBeNull();
    await user.click(more);
    const first = await screen.findByRole("button", { name: "Noor" });
    expect(first).toHaveFocus();
    await user.click(first);
    await waitFor(() => expect(posted[1]?.with).toEqual(["u-noor"]));
    // Someone else can be asked too.
    await user.click(screen.getByRole("button", { name: "Sam" }));
    await waitFor(() => expect(posted[2]?.with).toEqual(["u-sam"]));
  });

  test("the friend I watched with last comes first the next time", async () => {
    friends = [noor, sam];
    rememberWith("movie:1", "u-sam");
    rememberWith("tv:2", "u-noor");
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Mark" }));
    // This title's friend, not the last one overall.
    await user.click(await screen.findByRole("button", { name: "Watched with Sam" }));
    await waitFor(() => expect(posted[1]?.with).toEqual(["u-sam"]));
    await user.click(screen.getByRole("button", { name: "Someone else" }));
    await user.click(await screen.findByRole("button", { name: "Noor" }));
    await waitFor(() => expect(posted[2]?.with).toEqual(["u-noor"]));
  });

  test("nothing is offered without friends, or when they were chosen already", async () => {
    const user = userEvent.setup();
    show({ with: ["u-sam"] });
    await user.click(screen.getByRole("button", { name: "Mark" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: /Watched with/ })).toBeNull();
  });

  test("a second mark joins: asking then covers both", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Mark" }));
    await user.click(await screen.findByRole("button", { name: "Watched with Sam" }));
    await user.click(screen.getByRole("button", { name: "Mark" }));
    await user.click(await screen.findByRole("button", { name: "Watched with Sam" }));
    await waitFor(() => expect(posted).toHaveLength(4));
    expect(posted[3]?.events).toHaveLength(2);
  });

  test("opening the names gives the toast its time again", async () => {
    friends = [noor, sam];
    show();
    // The friends are known before the clock is faked.
    fireEvent.click(screen.getByRole("button", { name: "Mark" }));
    const more = await screen.findByRole("button", { name: "Watched with someone" });
    fireEvent.click(more);
    const name = await screen.findByRole("button", { name: "Noor" });
    vi.useFakeTimers();
    fireEvent.click(name);
    act(() => name.blur());
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });
});
