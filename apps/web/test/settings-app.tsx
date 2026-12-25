// Renders Settings as the app routes it: the list, its pages and the old addresses.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { redirectOld } from "../src/features/settings/addresses.ts";
import { SettingsShell } from "../src/features/settings/SettingsShell.tsx";
import { keys } from "../src/features/tracking/keys.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

export interface Options {
  role?: "admin" | "member";
  userId?: string;
  name?: string;
  /** The browser's own history: only that one asks the blockers on Back. */
  browser?: boolean;
}

export function renderSettings(address: string, options: Options = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.session, {
    user: {
      id: options.userId ?? "u-me",
      name: options.name ?? "Robin",
      username: "robin",
      role: options.role ?? "admin",
    },
    session: {},
  });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <main>
            <Outlet />
          </main>
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/settings",
    component: SettingsShell,
  });
  const list = createRoute({
    getParentRoute: () => settings,
    path: "/",
    beforeLoad: ({ location }) => redirectOld("/settings", location),
  });
  const page = createRoute({ getParentRoute: () => settings, path: "$page" });
  const manage = createRoute({
    getParentRoute: () => root,
    path: "/manage",
    beforeLoad: ({ location }) => redirectOld("/manage", location),
  });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const other = createRoute({
    getParentRoute: () => root,
    path: "/$",
    component: () => <p>another screen</p>,
  });
  if (options.browser) window.history.replaceState(null, "", address);
  const router = createRouter({
    routeTree: root.addChildren([home, other, manage, settings.addChildren([list, page])]),
    history: options.browser
      ? createBrowserHistory()
      : createMemoryHistory({ initialEntries: [address] }),
  });
  return Object.assign(render(<RouterProvider router={router as never} />), { router, client });
}
