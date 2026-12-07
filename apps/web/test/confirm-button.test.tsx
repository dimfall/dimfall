import { act, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { ConfirmButton } from "../src/ui/ConfirmButton.tsx";

describe("a button that asks twice", () => {
  test("the first tap says what will happen, the second does it", async () => {
    const done = vi.fn();
    const user = userEvent.setup();
    render(<ConfirmButton label="Remove" armedLabel="Really remove?" onConfirm={done} />);
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(done).not.toHaveBeenCalled();
    // Also said out loud, not only on the button.
    expect(screen.getByRole("status")).toHaveTextContent("Really remove?");
    await user.click(screen.getByRole("button", { name: "Really remove?" }));
    expect(done).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  test("it lets go by itself, and on Escape", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const done = vi.fn();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<ConfirmButton label="Block" armedLabel="Block sam?" onConfirm={done} />);
    await user.click(screen.getByRole("button", { name: "Block" }));
    expect(screen.getByRole("button", { name: "Block sam?" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(4100));
    expect(screen.getByRole("button", { name: "Block" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Block" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Block" })).toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
