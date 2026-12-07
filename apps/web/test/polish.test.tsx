import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, test } from "vitest";
import { Drawer } from "../src/ui/Drawer.tsx";
import { Segmented } from "../src/ui/Segmented.tsx";
import { Sheet } from "../src/ui/Sheet.tsx";
import { Spoiler } from "../src/ui/Spoiler.tsx";

afterEach(() => {
  localStorage.clear();
});

describe("the drawer", () => {
  test("a titled dialog over the page; the close button and Escape shut it", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Drawer isOpen={open} onOpenChange={setOpen} title="Notifications">
            <p>Inside</p>
          </Drawer>
        </>
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    const dialog = await screen.findByRole("dialog", { name: "Notifications" });
    expect(dialog).toHaveTextContent("Inside");

    await user.click(screen.getByRole("button", { name: "Close Notifications" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("filter chips", () => {
  test("the chosen one carries a check, the others do not", async () => {
    const user = userEvent.setup();
    let value = "a";
    const { rerender } = render(
      <Segmented
        label="Filter"
        value={value}
        onChange={(v) => {
          value = v;
        }}
        options={[
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta" },
        ]}
      />,
    );
    const alpha = screen.getByRole("radio", { name: "Alpha" }).closest("label");
    const beta = screen.getByRole("radio", { name: "Beta" }).closest("label");
    expect(alpha?.querySelector("svg")).not.toBeNull();
    expect(beta?.querySelector("svg")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Beta" }));
    rerender(
      <Segmented
        label="Filter"
        value={value}
        onChange={() => {}}
        options={[
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta" },
        ]}
      />,
    );
    expect(beta?.querySelector("svg")).not.toBeNull();
    expect(alpha?.querySelector("svg")).toBeNull();
  });
});

describe("the spoiler veil", () => {
  test("the text is shown blurred behind a crossed-out eye; a tap brings it into focus", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Spoiler gated label="Show the title">
        The Storm
      </Spoiler>,
    );
    const veil = screen.getByRole("button", { name: "Show the title" });
    expect(container.querySelector("[data-veil]")?.className).toContain("blur");
    expect(container.querySelector("svg")).not.toBeNull();
    // Nothing readable for a screen reader while hidden.
    expect(
      screen.queryByText("The Storm", { ignore: "[aria-hidden=true] *, [aria-hidden=true]" }),
    ).toBeNull();
    await user.click(veil);
    expect(container.querySelector("[data-veil]")?.className).toContain("opacity-0");
    expect(container.querySelector("svg")).toBeNull();
  });
});

describe("a sheet over a sheet", () => {
  test("the second one adds no scrim of its own, so the page is not dimmed twice", async () => {
    render(
      <>
        <Sheet isOpen onOpenChange={() => {}} title="Outer">
          <p>outer</p>
        </Sheet>
        <Sheet isOpen onOpenChange={() => {}} title="Inner">
          <p>inner</p>
        </Sheet>
      </>,
    );
    const outer = (await screen.findByRole("dialog", { name: "Outer", hidden: true })).closest(
      ".sheet-overlay",
    );
    const inner = screen
      .getByRole("dialog", { name: "Inner", hidden: true })
      .closest(".sheet-overlay");
    expect(outer?.className).toContain("bg-scrim");
    expect(inner?.className).toContain("bg-transparent");
  });
});
