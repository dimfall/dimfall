import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { BackButton } from "../src/features/shell/BackButton.tsx";

function renderAt(initial: string[]) {
  const root = createRootRoute({
    component: () => (
      <>
        <BackButton />
        <Outlet />
      </>
    ),
  });
  const page = (path: string, text: string, link?: string) =>
    createRoute({
      getParentRoute: () => root,
      path,
      component: () => (
        <div>
          <p>{text}</p>
          {link && <Link to={link}>go on</Link>}
        </div>
      ),
    });
  const tree = root.addChildren([
    page("/", "Up Next", "/person/1"),
    page("/library", "Library", "/stats"),
    page("/person/$id", "A person"),
    page("/stats", "Statistics"),
  ]);
  const router = createRouter({
    routeTree: tree,
    history: createMemoryHistory({ initialEntries: initial }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe("the back button", () => {
  test("not on the main screens", async () => {
    renderAt(["/library"]);
    await screen.findByText("Library");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  test("on a detail screen it goes back to where you came from", async () => {
    const user = userEvent.setup();
    const router = renderAt(["/library"]);
    await user.click(await screen.findByRole("link", { name: "go on" }));
    await screen.findByText("Statistics");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/library"));
    expect(await screen.findByText("Library")).toBeInTheDocument();
  });

  test("with nothing to go back to (opened directly) it goes to Up Next", async () => {
    const user = userEvent.setup();
    const router = renderAt(["/person/1"]);
    await screen.findByText("A person");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });
});
