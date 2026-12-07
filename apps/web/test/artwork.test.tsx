import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { initials, Poster } from "../src/ui/Poster.tsx";

describe("a poster without artwork", () => {
  test("shows the title's initials, skipping a leading article", () => {
    expect(initials("The Lantern Keepers")).toBe("LK");
    expect(initials("Severance")).toBe("S");
    expect(initials("Mr. Robot")).toBe("MR");
    expect(initials("Amélie")).toBe("A");
    expect(initials("")).toBe("");
  });

  test("is an image named after the title, with the initials hidden from screen readers", () => {
    render(<Poster path={null} title="The Lantern Keepers" />);
    const img = screen.getByRole("img", { name: "The Lantern Keepers" });
    expect(img).toHaveTextContent("LK");
    expect(screen.getByText("LK")).toHaveAttribute("aria-hidden", "true");
  });
});
