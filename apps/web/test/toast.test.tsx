import { act, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ToastProvider, useToast } from "../src/ui/Toast.tsx";

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

function Trigger({ onUndo }: { onUndo: () => void }) {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        toast.show({ message: "Marked S1E1 as watched", actionLabel: "Undo", onAction: onUndo })
      }
    >
      mark
    </button>
  );
}

const setup = (onUndo = vi.fn()) => {
  render(
    <ToastProvider>
      <Trigger onUndo={onUndo} />
    </ToastProvider>,
  );
  return { onUndo, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) };
};

test("the toast announces itself, offers Undo, and Undo runs the action once", async () => {
  const { onUndo, user } = setup();
  await user.click(screen.getByRole("button", { name: "mark" }));
  expect(screen.getByRole("status")).toHaveTextContent("Marked S1E1 as watched");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(onUndo).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(screen.queryByRole("status")).toBeNull();
});

test("it stays six seconds, then leaves", async () => {
  const { user } = setup();
  await user.click(screen.getByRole("button", { name: "mark" }));
  await act(() => vi.advanceTimersByTimeAsync(5900));
  expect(screen.getByRole("status")).toHaveAttribute("data-state", "open");
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(screen.getByRole("status")).toHaveAttribute("data-state", "leaving");
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(screen.queryByRole("status")).toBeNull();
});

test("hovering pauses the countdown and leaving resumes it with what was left", async () => {
  const { user } = setup();
  await user.click(screen.getByRole("button", { name: "mark" }));
  await act(() => vi.advanceTimersByTimeAsync(4000));
  await user.hover(screen.getByRole("status"));
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(screen.getByRole("status")).toHaveAttribute("data-state", "open");
  await user.unhover(screen.getByRole("status"));
  await act(() => vi.advanceTimersByTimeAsync(1900));
  expect(screen.getByRole("status")).toHaveAttribute("data-state", "open");
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(screen.getByRole("status")).toHaveAttribute("data-state", "leaving");
});

test("a newer toast replaces the one on screen", async () => {
  const { user } = setup();
  await user.click(screen.getByRole("button", { name: "mark" }));
  await user.click(screen.getByRole("button", { name: "mark" }));
  expect(screen.getAllByRole("status")).toHaveLength(1);
});

test("toasts of one group replace each other in place, with the time starting again", async () => {
  const closed = vi.fn();
  function Group() {
    const toast = useToast();
    let n = 0;
    return (
      <button
        type="button"
        onClick={() => {
          n++;
          toast.show({ group: "mark", message: `marked ${n}`, onClose: closed });
        }}
      >
        group
      </button>
    );
  }
  render(
    <ToastProvider>
      <Group />
    </ToastProvider>,
  );
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.click(screen.getByRole("button", { name: "group" }));
  act(() => vi.advanceTimersByTime(5000));
  await user.click(screen.getByRole("button", { name: "group" }));
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.getByRole("status")).toHaveTextContent("marked 2");
  // Five seconds after the second one it is still there: its time started again.
  act(() => vi.advanceTimersByTime(5000));
  expect(screen.getByRole("status")).toHaveAttribute("data-state", "open");
  act(() => vi.advanceTimersByTime(1500));
  act(() => vi.advanceTimersByTime(200));
  expect(screen.queryByRole("status")).toBeNull();
  expect(closed).toHaveBeenCalledTimes(1);
});
