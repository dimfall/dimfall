import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { OpinionSheet } from "../src/features/opinions/OpinionSheet.tsx";
import { registerMutationDefaults } from "../src/features/tracking/mutations.ts";
import { Stars, starsFromPosition } from "../src/ui/Stars.tsx";
import { ToastProvider } from "../src/ui/Toast.tsx";

const sent: Record<string, unknown>[] = [];
let opinions: Record<string, unknown> = {};

const server = setupServer(
  http.get("*/api/v1/library/titles/:key", ({ params }) =>
    HttpResponse.json({
      titleKey: params.key,
      status: null,
      manualStatus: null,
      includeSpecials: false,
      watchedCount: 0,
      airedCount: 0,
      totalCount: 0,
      nextEpisodeId: null,
      lastViewingAt: null,
      items: {},
      opinions,
    }),
  ),
  http.patch("*/api/v1/opinions/:target", async ({ request, params }) => {
    const body = (await request.json()) as Record<string, unknown>;
    sent.push({ target: params.target, ...body });
    // Like the server: what was sent is kept, the rest stays.
    const prev = (opinions[params.target as string] ?? {}) as Record<string, unknown>;
    opinions[params.target as string] = {
      target: params.target,
      titleKey: body.titleKey,
      rating: null,
      reaction: null,
      review: null,
      updatedAt: body.at,
      ...prev,
      ...(body.rating !== undefined ? { rating: body.rating } : {}),
      ...(body.reaction !== undefined ? { reaction: body.reaction } : {}),
      ...(body.review !== undefined
        ? {
            review: body.review && {
              ...(body.review as object),
              visibility: "private",
              createdAt: body.at,
              updatedAt: body.at,
            },
          }
        : {}),
    };
    return HttpResponse.json({
      target: params.target,
      titleKey: body.titleKey,
      rating: (body.rating as number | null | undefined) ?? null,
      reaction: (body.reaction as string | null | undefined) ?? null,
      review: null,
      updatedAt: body.at,
    });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  sent.length = 0;
  opinions = {};
});
afterAll(() => server.close());

describe("stars from a position", () => {
  test("half steps across the width, clamped to 0.5 to 5", () => {
    expect(starsFromPosition(0, 200)).toBe(0.5);
    expect(starsFromPosition(19, 200)).toBe(0.5);
    expect(starsFromPosition(21, 200)).toBe(1);
    expect(starsFromPosition(100, 200)).toBe(2.5);
    expect(starsFromPosition(199, 200)).toBe(5);
    expect(starsFromPosition(400, 200)).toBe(5);
    expect(starsFromPosition(-30, 200)).toBe(0.5);
  });
});

describe("the star control", () => {
  function Harness({ start = null as number | null }) {
    const [v, setV] = useState<number | null>(start);
    return <Stars label="Rating" value={v} onChange={setV} />;
  }

  test("arrow keys move in half steps, Delete clears", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const slider = screen.getByRole("slider", { name: "Rating" });
    slider.focus();
    await user.keyboard("{ArrowRight}");
    expect(slider).toHaveAttribute("aria-valuenow", "0.5");
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(slider).toHaveAttribute("aria-valuenow", "1.5");
    await user.keyboard("{ArrowLeft}");
    expect(slider).toHaveAttribute("aria-valuenow", "1");
    await user.keyboard("{End}");
    expect(slider).toHaveAttribute("aria-valuenow", "5");
    await user.keyboard("{ArrowRight}");
    expect(slider).toHaveAttribute("aria-valuenow", "5");
    await user.keyboard("{Delete}");
    expect(slider).toHaveAttribute("aria-valuenow", "0");
    expect(slider).toHaveAttribute("aria-valuetext", "Not rated");
  });

  test("a tap sets the stars under the finger; the same tap again clears them", () => {
    render(<Harness />);
    const slider = screen.getByRole("slider", { name: "Rating" });
    slider.getBoundingClientRect = () =>
      ({
        left: 0,
        width: 200,
        top: 0,
        height: 40,
        right: 200,
        bottom: 40,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect;
    fireEvent.pointerDown(slider, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });
    expect(slider).toHaveAttribute("aria-valuenow", "2.5");
    expect(slider).toHaveAttribute("aria-valuetext", "2.5 of 5 stars");
    fireEvent.pointerDown(slider, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });
    expect(slider).toHaveAttribute("aria-valuenow", "0");
  });

  test("dragging follows the finger and keeps the last value", () => {
    render(<Harness />);
    const slider = screen.getByRole("slider", { name: "Rating" });
    slider.getBoundingClientRect = () =>
      ({
        left: 0,
        width: 200,
        top: 0,
        height: 40,
        right: 200,
        bottom: 40,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect;
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 1 });
    fireEvent.pointerMove(slider, { clientX: 120, pointerId: 1 });
    fireEvent.pointerMove(slider, { clientX: 170, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 170, pointerId: 1 });
    expect(slider).toHaveAttribute("aria-valuenow", "4.5");
  });

  test("read-only shows the stars without a control", () => {
    render(<Stars label="Rating" value={3.5} />);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByRole("img", { name: "3.5 of 5 stars" })).toBeInTheDocument();
  });
});

describe("the opinion sheet", () => {
  function renderSheet(props: Partial<React.ComponentProps<typeof OpinionSheet>> = {}) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    registerMutationDefaults(client);
    client.mount();
    return render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <OpinionSheet
            isOpen
            onOpenChange={() => {}}
            titleKey="tv:9001"
            target="episode:11"
            subject="S1E2"
            {...props}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );
  }

  test("an episode: stars, a reaction and a review, each saved on its own", async () => {
    const user = userEvent.setup();
    renderSheet();
    const dialog = await screen.findByRole("dialog");
    const slider = within(dialog).getByRole("slider", { name: "Rating" });
    slider.focus();
    await user.keyboard(
      "{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}",
    );
    await waitFor(() =>
      expect(sent.at(-1)).toMatchObject({ target: "episode:11", titleKey: "tv:9001", rating: 3.5 }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Shocked" }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ reaction: "shocked" }));
    await user.type(within(dialog).getByLabelText("Your review"), "Did not see that coming.");
    await user.click(within(dialog).getByLabelText("Contains spoilers"));
    await user.click(within(dialog).getByRole("button", { name: "Save review" }));
    await waitFor(() =>
      expect(sent.at(-1)).toMatchObject({
        review: { text: "Did not see that coming.", containsSpoilers: true },
      }),
    );
  });

  test("a season or a series has no reaction", async () => {
    renderSheet({ target: "season:9001:1", subject: "Season 1" });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("slider", { name: "Rating" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Shocked" })).toBeNull();
  });

  test("what I said before is shown, a reaction can be taken back, a review removed", async () => {
    opinions = {
      "episode:11": {
        target: "episode:11",
        titleKey: "tv:9001",
        rating: 4,
        reaction: "loved",
        review: {
          text: "Lovely.",
          containsSpoilers: false,
          visibility: "private",
          createdAt: "2026-10-01T10:00:00.000Z",
          updatedAt: "2026-10-01T10:00:00.000Z",
        },
        updatedAt: "2026-10-01T10:00:00.000Z",
      },
    };
    const user = userEvent.setup();
    renderSheet();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByRole("slider", { name: "Rating" })).toHaveAttribute(
        "aria-valuenow",
        "4",
      ),
    );
    expect(within(dialog).getByRole("button", { name: "Loved it" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dialog).getByLabelText("Your review")).toHaveValue("Lovely.");
    await user.click(within(dialog).getByRole("button", { name: "Loved it" }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ reaction: null }));
    await user.click(within(dialog).getByRole("button", { name: "Delete review" }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ review: null }));
  });

  test("a review is private, and says so", async () => {
    renderSheet();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/only you can see/i)).toBeInTheDocument();
  });

  test("an empty review cannot be saved", async () => {
    renderSheet();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Save review" })).toBeDisabled();
  });
});
