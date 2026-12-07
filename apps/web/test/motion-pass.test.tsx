import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { Finished } from "../src/ui/Finished.tsx";
import { MarkButton } from "../src/ui/MarkButton.tsx";
import { Stars } from "../src/ui/Stars.tsx";
import { runSpring } from "../src/ui/spring.ts";

describe("the spring", () => {
  test("it settles on its target, and a stopped spring never moves again", async () => {
    const seen: number[] = [];
    const done = vi.fn();
    runSpring({
      from: 10,
      to: 0,
      config: { stiffness: 500, damping: 35 },
      onUpdate: (x) => seen.push(x),
      onDone: done,
    });
    await waitFor(() => expect(done).toHaveBeenCalled(), { timeout: 3000 });
    expect(seen.at(-1)).toBe(0);

    const later: number[] = [];
    const sp = runSpring({
      from: 10,
      to: 0,
      config: { stiffness: 500, damping: 35 },
      onUpdate: (x) => later.push(x),
    });
    sp.stop();
    await new Promise((r) => setTimeout(r, 100));
    expect(later).toEqual([]);
  });

  test("a spring caught mid-flight keeps its speed", async () => {
    const a = runSpring({
      from: 0,
      to: 100,
      config: { stiffness: 300, damping: 30 },
      onUpdate: () => {},
    });
    await new Promise((r) => setTimeout(r, 80));
    const { value, velocity } = a;
    a.stop();
    expect(value).toBeGreaterThan(0);
    expect(velocity).toBeGreaterThan(0);
    const b = runSpring({
      from: value,
      to: 100,
      velocity,
      config: { stiffness: 300, damping: 30 },
      onUpdate: () => {},
    });
    b.stop();
    expect(b.velocity).toBe(velocity);
  });
});

describe("stars", () => {
  test("they say what they hold: 'Not rated', then 'N of 5 stars'", async () => {
    const user = userEvent.setup();
    function Host() {
      const [v, setV] = useState<number | null>(null);
      return <Stars label="My rating" value={v} onChange={setV} />;
    }
    render(<Host />);
    const slider = screen.getByRole("slider", { name: "My rating" });
    expect(slider).toHaveAttribute("aria-valuetext", "Not rated");
    slider.focus();
    await user.keyboard(
      "{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}",
    );
    expect(slider).toHaveAttribute("aria-valuetext", "3.5 of 5 stars");
    expect(slider).toHaveAttribute("aria-valuenow", "3.5");
    await user.keyboard("{Delete}");
    expect(slider).toHaveAttribute("aria-valuetext", "Not rated");
  });
});

describe("the mark button", () => {
  test("a ring leaves the button once when it turns done, not on first render", () => {
    const { container, rerender } = render(
      <MarkButton done={true} onPress={() => {}} label="Mark" />,
    );
    expect(container.querySelector(".mark-ring")).toBeNull();
    rerender(<MarkButton done={false} onPress={() => {}} label="Mark" />);
    rerender(<MarkButton done={true} onPress={() => {}} label="Mark" />);
    expect(container.querySelector(".mark-ring")).not.toBeNull();
  });
});

describe("the finished card", () => {
  test("it rates in place, can be dismissed, and shows no rating without one", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onDone = vi.fn();
    const { container, rerender } = render(
      <Finished
        message="Season 1 finished"
        onDone={onDone}
        rate={{ label: "Rate this season", value: null, onChange }}
      />,
    );
    // Fourteen dots in the heat tints.
    expect(container.querySelectorAll(".finished-dot")).toHaveLength(14);
    const slider = screen.getByRole("slider", { name: "Rate this season" });
    slider.focus();
    await user.keyboard("{End}");
    expect(onChange).toHaveBeenCalledWith(5);
    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    rerender(<Finished message="Up to date" onDone={onDone} />);
    expect(screen.queryByRole("slider")).toBeNull();
  });
});
