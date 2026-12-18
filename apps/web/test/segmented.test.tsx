import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { Segmented } from "../src/ui/Segmented.tsx";

test("the chosen option is neutral (raised fill, ink text, a check), never amber", () => {
  const { container } = render(
    <Segmented
      label="Show"
      value="all"
      onChange={() => {}}
      options={[
        { value: "all", label: "All" },
        { value: "tv", label: "Series" },
      ]}
    />,
  );
  expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  const chosen = screen.getByText("All").closest("label") as HTMLElement;
  expect(chosen.className).toContain("selected:text-ink");
  expect(chosen.className).not.toContain("on-accent");
  expect(container.querySelector("svg.lucide-check")).not.toBeNull();
  expect(container.querySelector(".bg-accent")).toBeNull();
});
