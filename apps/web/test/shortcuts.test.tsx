import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useRef } from "react";
import { describe, expect, test } from "vitest";
import { ShortcutsSheet, useShortcuts } from "../src/features/shell/Shortcuts.tsx";

function Shell() {
  const field = useRef<HTMLInputElement>(null);
  const s = useShortcuts(field);
  return (
    <>
      <input ref={field} aria-label="Search field" />
      <Outlet />
      <ShortcutsSheet isOpen={s.help} onOpenChange={s.setHelp} />
    </>
  );
}

function renderShell() {
  const root = createRootRoute({ component: Shell });
  const page = (path: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => <p>{`at ${path}`}</p> });
  const router = createRouter({
    routeTree: root.addChildren(["/", "/discover", "/library", "/search"].map(page)),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe("keyboard shortcuts", () => {
  test("g then a letter goes to a main screen; ? lists the shortcuts", async () => {
    const user = userEvent.setup();
    const router = renderShell();
    await screen.findByText("at /");
    await user.keyboard("gd");
    await waitFor(() => expect(router.state.location.pathname).toBe("/discover"));
    await user.keyboard("gl");
    await waitFor(() => expect(router.state.location.pathname).toBe("/library"));
    await user.keyboard("?");
    expect(await screen.findByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
  });

  test("keys typed into a field are text, not shortcuts", async () => {
    const user = userEvent.setup();
    const router = renderShell();
    await screen.findByText("at /");
    await user.click(screen.getByRole("textbox", { name: "Search field" }));
    await user.keyboard("gd");
    expect(router.state.location.pathname).toBe("/");
    expect(screen.getByRole("textbox", { name: "Search field" })).toHaveValue("gd");
  });
});
