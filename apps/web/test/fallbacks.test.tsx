import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { NotFound, RouteError } from "../src/features/shell/Fallbacks.tsx";

const reloads: number[] = [];
vi.mock("../src/platform/index.ts", async (load) => ({
  ...(await load<typeof import("../src/platform/index.ts")>()),
  reloadOnce: () => reloads.push(Date.now()),
}));

function at(path: string, Broken?: () => never) {
  const root = createRootRoute();
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => <p>home</p> });
  const broken = createRoute({
    getParentRoute: () => root,
    path: "/broken",
    component: Broken ?? (() => null),
  });
  const router = createRouter({
    routeTree: root.addChildren([home, broken]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFound,
    defaultErrorComponent: RouteError,
  });
  return render(<RouterProvider router={router} />);
}

describe("fallback screens", () => {
  test("an unknown address says so and offers the way home", async () => {
    at("/nowhere");
    expect(await screen.findByRole("heading", { name: "This page does not exist" })).toBeVisible();
    await userEvent.setup().click(screen.getByRole("link", { name: "Go to Up Next" }));
    expect(await screen.findByText("home")).toBeInTheDocument();
  });

  test("a broken screen offers to try again; a screen gone after an update reloads once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    at("/broken", () => {
      throw new Error("boom");
    });
    expect(await screen.findByRole("heading", { name: "This screen did not load" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(reloads).toEqual([]);
  });

  test("a missing chunk after an update reloads the app", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    at("/broken", () => {
      throw new TypeError("Failed to fetch dynamically imported module: /assets/Old-abc.js");
    });
    expect(await screen.findByRole("heading", { name: "Dimfall was updated" })).toBeVisible();
    expect(reloads).toHaveLength(1);
  });
});
