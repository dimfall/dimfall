import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { KeyHint } from "../src/features/browse/KeyHint.tsx";
import { keys } from "../src/features/tracking/keys.ts";

function renderHint(role: string, error: unknown) {
  const client = new QueryClient();
  client.setQueryData(keys.session, {
    user: { id: "u1", name: "Robin", username: "robin", role },
    session: {},
  });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <KeyHint error={error} />
        <p>page</p>
      </QueryClientProvider>
    ),
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

describe("the way to the TMDB key", () => {
  test("an admin facing a missing key gets a link to Manage", async () => {
    renderHint("admin", { code: "tmdb_key_unusable" });
    expect(await screen.findByRole("link", { name: "Add a TMDB key in Settings" })).toHaveAttribute(
      "href",
      "/settings/titles",
    );
  });

  test("nobody else, and not for other failures", async () => {
    const { unmount } = renderHint("user", { code: "tmdb_key_unusable" });
    await screen.findByText("page");
    expect(screen.queryByRole("link")).toBeNull();
    unmount();
    renderHint("admin", { code: "tmdb_unavailable" });
    await screen.findByText("page");
    expect(screen.queryByRole("link")).toBeNull();
  });
});
