import { getSession } from "@dimfall/api-client";
import { PRODUCT_NAME } from "@dimfall/core";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { type DiscoverSearch, discoverSearch } from "../features/browse/discoverSearch.ts";
import { redirectOld } from "../features/settings/addresses.ts";
import { AppShell } from "../features/shell/AppShell.tsx";
import { NotFound, RouteError } from "../features/shell/Fallbacks.tsx";
import { titleQuery, upNextQuery } from "../features/tracking/queries.ts";
import { announceScreen } from "../platform/announce.ts";
import { replaceLocation } from "../platform/index.ts";
import { api } from "./api.ts";
import { instanceMode } from "./instance.ts";
import { queryClient } from "./query.ts";
import { endSessionLocally, lastUser, rememberUser } from "./session.ts";

// Each route is its own chunk: the wizard pulls in Motion, the sign-in page does not.
const Wizard = lazy(() =>
  import("../features/setup/Wizard.tsx").then((m) => ({ default: m.Wizard })),
);
const SignUp = lazy(() =>
  import("../features/setup/SignUp.tsx").then((m) => ({ default: m.SignUp })),
);
const ForgotPassword = lazy(() =>
  import("../features/setup/ForgotPassword.tsx").then((m) => ({ default: m.ForgotPassword })),
);
const ResetPassword = lazy(() =>
  import("../features/setup/ResetPassword.tsx").then((m) => ({ default: m.ResetPassword })),
);
const SignIn = lazy(() =>
  import("../features/setup/SignIn.tsx").then((m) => ({ default: m.SignIn })),
);
const Privacy = lazy(() =>
  import("../features/legal/LegalPages.tsx").then((m) => ({ default: m.Privacy })),
);
const Terms = lazy(() =>
  import("../features/legal/LegalPages.tsx").then((m) => ({ default: m.Terms })),
);
const Rules = lazy(() =>
  import("../features/legal/LegalPages.tsx").then((m) => ({ default: m.Rules })),
);
const AcceptInvite = lazy(() =>
  import("../features/setup/AcceptInvite.tsx").then((m) => ({ default: m.AcceptInvite })),
);
const ListsPage = lazy(() =>
  import("../features/lists/ListsPage.tsx").then((m) => ({ default: m.ListsPage })),
);
const ListPage = lazy(() =>
  import("../features/lists/ListPage.tsx").then((m) => ({ default: m.ListPage })),
);
const ImportPage = lazy(() =>
  import("../features/import/ImportPage.tsx").then((m) => ({ default: m.ImportPage })),
);
const StatsPage = lazy(() =>
  import("../features/stats/StatsPage.tsx").then((m) => ({ default: m.StatsPage })),
);
const Review = lazy(() =>
  import("../features/stats/Review.tsx").then((m) => ({ default: m.Review })),
);
const PersonPage = lazy(() =>
  import("../features/people/PersonPage.tsx").then((m) => ({ default: m.PersonPage })),
);
const CollectionPage = lazy(() =>
  import("../features/title/CollectionPage.tsx").then((m) => ({ default: m.CollectionPage })),
);
const About = lazy(() => import("../features/about/About.tsx").then((m) => ({ default: m.About })));
const ProfilePage = lazy(() =>
  import("../features/profile/ProfilePage.tsx").then((m) => ({ default: m.ProfilePage })),
);
const FriendsPage = lazy(() =>
  import("../features/friends/FriendsPage.tsx").then((m) => ({ default: m.FriendsPage })),
);
const FriendPage = lazy(() =>
  import("../features/friends/FriendPage.tsx").then((m) => ({ default: m.FriendPage })),
);
const FriendInvitePage = lazy(() =>
  import("../features/friends/FriendInvitePage.tsx").then((m) => ({
    default: m.FriendInvitePage,
  })),
);
const SettingsShell = lazy(() =>
  import("../features/settings/SettingsShell.tsx").then((m) => ({ default: m.SettingsShell })),
);

const PublicPage = lazy(() =>
  import("../features/public/PublicPage.tsx").then((m) => ({ default: m.PublicPage })),
);
const WelcomePage = lazy(() =>
  import("../features/welcome/WelcomePage.tsx").then((m) => ({ default: m.WelcomePage })),
);
const UpNext = lazy(() =>
  import("../features/home/UpNextPage.tsx").then((m) => ({ default: m.UpNextPage })),
);
const Calendar = lazy(() =>
  import("../features/calendar/CalendarPage.tsx").then((m) => ({ default: m.CalendarPage })),
);
const Notifications = lazy(() =>
  import("../features/notifications/NotificationsPage.tsx").then((m) => ({
    default: m.NotificationsPage,
  })),
);
const Discover = lazy(() =>
  import("../features/browse/DiscoverPage.tsx").then((m) => ({ default: m.DiscoverPage })),
);
const Search = lazy(() =>
  import("../features/browse/SearchPage.tsx").then((m) => ({ default: m.SearchPage })),
);
const Library = lazy(() =>
  import("../features/library/LibraryPage.tsx").then((m) => ({ default: m.LibraryPage })),
);
const Share = lazy(() =>
  import("../features/share/SharePage.tsx").then((m) => ({ default: m.SharePage })),
);
// Loaded ahead, once the first screen is there: the poster that was pressed can only grow into a
// page that draws at once. A lazy component waits a moment even when its code has arrived, so the
// page itself is used as soon as it is known.
type TitlePageType = typeof import("../features/title/TitlePage.tsx").TitlePage;
let titlePage: TitlePageType | null = null;
const loadTitlePage = () =>
  import("../features/title/TitlePage.tsx").then((m) => {
    titlePage = m.TitlePage;
    return { default: m.TitlePage };
  });
const LazyTitlePage = lazy(loadTitlePage);

/**
 * Whether the instance still needs its setup wizard. Once set up, it never needs it again, so that
 * answer is kept: a screen change does not wait for the question. "Still needed" is
 * always asked again, so finishing the wizard takes effect at once.
 */
const setupStatus = () =>
  queryClient.fetchQuery({
    queryKey: ["setup"],
    // Offline there is nothing to wait for: fail at once so the guards use what they know.
    retry: false,
    networkMode: "always",
    staleTime: (q) => (q.state.data === false ? Number.POSITIVE_INFINITY : 0),
    queryFn: async () => (await api.GET("/setup")).data?.required ?? false,
  });

const root = createRootRoute({
  component: () => (
    <Suspense fallback={<div className="min-h-dvh bg-ground" />}>
      <Outlet />
    </Suspense>
  ),
});

/**
 * Screens for a signed-in person: a fresh instance goes to setup, a stranger to sign-in. Both
 * questions go out at once, so the first screen waits for one round trip, not two. Offline, the
 * last known session is trusted so the cached screens still open; the server checks it again on
 * the next request.
 */
/** Where to go after signing in: only a path in this app, never another site. */
const safeNext = (next: unknown): string | undefined =>
  typeof next === "string" &&
  next.startsWith("/") &&
  !next.startsWith("//") &&
  // Browsers read a backslash as a slash, and drop tabs and line breaks: "/\evil.example".
  ![...next].some((c) => c === "\\" || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) &&
  !next.startsWith("/sign-in")
    ? next
    : undefined;

async function requireSignedIn({ location }: { location: { href: string } }) {
  const setupAsked = setupStatus().catch(() => false);
  const sessionAsked = queryClient
    .fetchQuery({
      queryKey: ["session"],
      queryFn: () => getSession(),
      retry: false,
      networkMode: "always",
      // A signed-in answer is trusted for a minute; "not signed in" is always asked again, so
      // signing in takes effect at once.
      staleTime: (q) => (q.state.data ? 60_000 : 0),
    })
    .catch(() => queryClient.getQueryData(["session"]) ?? null);
  if (await setupAsked) throw redirect({ to: "/setup" });
  const session = (await sessionAsked) as { user?: { id: string } } | null;
  if (session?.user) rememberUser(session.user.id);
  if (!session) {
    // The link that was opened is kept, so signing in lands there (a shared list, a notification).
    const next = safeNext(location.href);
    throw redirect({ to: "/sign-in", search: next && next !== "/" ? { next } : {} });
  }
}

const app = createRoute({
  getParentRoute: () => root,
  id: "app",
  beforeLoad: requireSignedIn,
  component: AppShell,
});

// A public link: readable by anyone, no account and no app frame.
const publicRoute = createRoute({
  getParentRoute: () => root,
  path: "/p/$id",
  component: function PublicRoute() {
    return <PublicPage id={publicRoute.useParams().id} />;
  },
});

// Full screen, outside the app frame: the first thing a new account sees.
const welcome = createRoute({
  getParentRoute: () => root,
  path: "/welcome",
  beforeLoad: requireSignedIn,
  component: WelcomePage,
});

// The most opened screens ask for their data as soon as they are chosen, while their code is still
// loading, instead of after it has rendered: one round trip less before they fill. The
// loaders do not wait for the answer; the screen shows its skeleton meanwhile.
const home = createRoute({
  getParentRoute: () => app,
  path: "/",
  loader: () => {
    void queryClient.prefetchQuery(upNextQuery);
  },
  component: UpNext,
});
const calendar = createRoute({ getParentRoute: () => app, path: "/calendar", component: Calendar });
const notificationsRoute = createRoute({
  getParentRoute: () => app,
  path: "/notifications",
  component: Notifications,
});
const str = (v: unknown) => (typeof v === "string" && v.length < 2000 ? v : undefined);

export type { DiscoverSearch };

const discover = createRoute({
  getParentRoute: () => app,
  path: "/discover",
  validateSearch: discoverSearch,
  component: Discover,
});
const library = createRoute({
  getParentRoute: () => app,
  path: "/library",
  // Watched or Titles, so going back from a title lands on the side it came from.
  // One status shown on its own (Watching, Up to date...); the page checks the value. The type,
  // the list filtered by and the title open beside the list are kept the same way.
  validateSearch: (
    s: Record<string, unknown>,
  ): {
    view?: "titles" | "watched";
    status?: string;
    type?: "movie" | "tv";
    list?: string;
    open?: string;
  } => ({
    ...(s.view === "watched" || s.view === "titles" ? { view: s.view } : {}),
    ...(typeof s.status === "string" && /^[a-z_]{1,20}$/.test(s.status)
      ? { status: s.status }
      : {}),
    ...(s.type === "movie" || s.type === "tv" ? { type: s.type } : {}),
    ...(typeof s.list === "string" && /^[\w-]{1,64}$/.test(s.list) ? { list: s.list } : {}),
    ...(typeof s.open === "string" && /^(tv|movie):\d{1,12}$/.test(s.open) ? { open: s.open } : {}),
  }),
  component: Library,
});
const search = createRoute({
  getParentRoute: () => app,
  path: "/search",
  validateSearch: (s: Record<string, unknown>): { q?: string } => {
    const q = str(s.q);
    return q ? { q } : {};
  },
  component: function SearchRoute() {
    const { q } = search.useSearch();
    return <Search initialQuery={q ?? ""} />;
  },
});
const share = createRoute({
  getParentRoute: () => app,
  path: "/share",
  validateSearch: (
    s: Record<string, unknown>,
  ): { title?: string; text?: string; url?: string } => ({
    ...(str(s.title) ? { title: str(s.title) } : {}),
    ...(str(s.text) ? { text: str(s.text) } : {}),
    ...(str(s.url) ? { url: str(s.url) } : {}),
  }),
  component: function ShareRoute() {
    const p = share.useSearch();
    const { title, text, url } = p;
    const params = useMemo(() => ({ title, text, url }), [title, text, url]);
    return <Share params={params} />;
  },
});
const titleRoute = createRoute({
  getParentRoute: () => app,
  path: "/title/$key",
  loader: ({ params }) => {
    void queryClient.prefetchQuery(titleQuery(params.key));
  },
  component: function TitleRoute() {
    const { key } = titleRoute.useParams();
    // Kept for as long as the page is open: changing it halfway would start the page again.
    const [Page] = useState<TitlePageType | typeof LazyTitlePage>(() => titlePage ?? LazyTitlePage);
    return <Page titleKey={key} />;
  },
});
const lists = createRoute({ getParentRoute: () => app, path: "/lists", component: ListsPage });
const listRoute = createRoute({
  getParentRoute: () => app,
  path: "/lists/$id",
  component: function ListRoute() {
    return <ListPage id={listRoute.useParams().id} />;
  },
});
const importRoute = createRoute({
  getParentRoute: () => app,
  path: "/import",
  component: function ImportRoute() {
    return <ImportPage />;
  },
});
const stats = createRoute({ getParentRoute: () => app, path: "/stats", component: StatsPage });
const review = createRoute({
  getParentRoute: () => app,
  path: "/review/$period",
  component: function ReviewRoute() {
    return <Review period={review.useParams().period} />;
  },
});
const person = createRoute({
  getParentRoute: () => app,
  path: "/person/$id",
  component: function PersonRoute() {
    const { id } = person.useParams();
    return <PersonPage id={Number(id)} />;
  },
});
const collection = createRoute({
  getParentRoute: () => app,
  path: "/collection/$id",
  component: function CollectionRoute() {
    const { id } = collection.useParams();
    return <CollectionPage id={Number(id)} />;
  },
});
// Manage became part of Settings: its addresses lead there.
const manage = createRoute({
  getParentRoute: () => app,
  path: "/manage",
  beforeLoad: ({ location }) => redirectOld("/manage", location),
});
const about = createRoute({ getParentRoute: () => app, path: "/about", component: About });
const profile = createRoute({
  getParentRoute: () => app,
  path: "/profile",
  component: ProfilePage,
});
const friends = createRoute({
  getParentRoute: () => app,
  path: "/friends",
  component: FriendsPage,
});
const friend = createRoute({
  getParentRoute: () => app,
  path: "/friends/$userId",
  component: function FriendRoute() {
    return <FriendPage userId={friend.useParams().userId} />;
  },
});
const friendInvite = createRoute({
  getParentRoute: () => app,
  path: "/friends/invite/$token",
  component: function FriendInviteRoute() {
    return <FriendInvitePage token={friendInvite.useParams().token} />;
  },
});
const settings = createRoute({
  getParentRoute: () => app,
  path: "/settings",
  component: SettingsShell,
});
// The shell draws the chosen page itself, so the list stays where it was.
const settingsList = createRoute({
  getParentRoute: () => settings,
  path: "/",
  beforeLoad: ({ location }) => redirectOld("/settings", location),
});
const settingsPage = createRoute({ getParentRoute: () => settings, path: "$page" });

const privacy = createRoute({ getParentRoute: () => root, path: "/privacy", component: Privacy });
const terms = createRoute({ getParentRoute: () => root, path: "/terms", component: Terms });
const rules = createRoute({ getParentRoute: () => root, path: "/rules", component: Rules });

const invite = createRoute({
  getParentRoute: () => root,
  path: "/invite/$token",
  component: function InviteRoute() {
    return <AcceptInvite token={invite.useParams().token} />;
  },
});

const setup = createRoute({
  getParentRoute: () => root,
  path: "/setup",
  beforeLoad: async () => {
    if (!(await setupStatus())) throw redirect({ to: "/sign-in" });
    return { mode: await instanceMode() };
  },
  component: function SetupPage() {
    const navigate = useNavigate();
    const { mode } = setup.useRouteContext();
    return <Wizard mode={mode} onDone={() => void navigate({ to: "/" })} />;
  },
});

const VERIFY_ERRORS = new Set(["invalid_token", "token_expired", "user_not_found"]);

/**
 * After a normal sign-in: when it was somebody else than the saved session, what this device kept
 * of the first person (reads, held writes, pictures, push) is dropped.
 */
async function forgetIfOtherPerson() {
  // After an expired cookie the cached session is already null, so compare with the last person kept.
  const before = lastUser();
  const now = await getSession().catch(() => null);
  if (before && now?.user && before !== now.user.id) await endSessionLocally();
  if (now) queryClient.setQueryData(["session"], now);
  if (now?.user) rememberUser(now.user.id);
}

const signIn = createRoute({
  getParentRoute: () => root,
  path: "/sign-in",
  // The confirmation link comes back here with `verified`, and Better Auth adds `error` when the
  // link was wrong or expired.
  validateSearch: (
    s: Record<string, unknown>,
  ): { verified?: boolean; error?: string; add?: boolean; next?: string } => ({
    ...(s.verified ? { verified: true } : {}),
    ...(typeof s.error === "string" ? { error: s.error } : {}),
    // Adding an account on a shared device: whoever is signed in stays signed in.
    ...(s.add ? { add: true } : {}),
    ...(safeNext(s.next) ? { next: safeNext(s.next) } : {}),
  }),
  beforeLoad: async () => {
    if (await setupStatus()) throw redirect({ to: "/setup" });
  },
  component: function SignInPage() {
    const navigate = useNavigate();
    const { verified, error, add, next } = signIn.useSearch();
    // Better Auth's e-mail link codes; any other `error` came back from a sign-in provider.
    const linkExpired = error !== undefined && VERIFY_ERRORS.has(error.toLowerCase());
    const notice = linkExpired ? "expired" : verified ? "verified" : undefined;
    return (
      <SignIn
        notice={notice}
        errorCode={error && !linkExpired ? error : undefined}
        onErrorRead={() =>
          void navigate({
            to: "/sign-in",
            search: (prev) => ({ ...prev, error: undefined }),
            replace: true,
          })
        }
        adding={add ?? false}
        onDone={() =>
          // A new person on this device: nothing of the previous one may show.
          add
            ? void endSessionLocally().then(() => replaceLocation("/"))
            : safeNext(next)
              ? // Checked again here: the search a parent route hands on can still hold the raw value.
                void forgetIfOtherPerson().then(() => navigate({ href: safeNext(next) as string }))
              : void forgetIfOtherPerson().then(() => navigate({ to: "/" }))
        }
      />
    );
  },
});

const signUp = createRoute({
  getParentRoute: () => root,
  path: "/sign-up",
  beforeLoad: async () => {
    if (await setupStatus()) throw redirect({ to: "/setup" });
  },
  component: SignUp,
});

const forgotPassword = createRoute({
  getParentRoute: () => root,
  path: "/forgot-password",
  component: ForgotPassword,
});

const resetPassword = createRoute({
  getParentRoute: () => root,
  path: "/reset-password",
  validateSearch: (s: Record<string, unknown>): { token?: string; error?: string } => ({
    ...(str(s.token) ? { token: str(s.token) } : {}),
    ...(str(s.error) ? { error: str(s.error) } : {}),
  }),
  component: function ResetPasswordPage() {
    const { token, error } = resetPassword.useSearch();
    return <ResetPassword {...(token ? { token } : {})} {...(error ? { error } : {})} />;
  },
});

// The browser's back and forward buttons arrive as popstate. Listening before the router is made
// puts this first in line; after it, the note came too late and stuck to the next screen instead.
let popped = false;
window.addEventListener("popstate", () => {
  popped = true;
});

export const router = createRouter({
  // A short cross-fade between screens where the browser supports it (app.css; off with reduced
  // motion). It starts after the first screen: there is nothing to fade from, and an app opened
  // in a background tab would otherwise wait for the tab to be shown before it draws anything.
  defaultViewTransition: false,
  // Back to a list or a grid lands where it was left.
  scrollRestoration: true,
  // An unknown address or a broken screen is a page of our own, never the router's raw text.
  defaultNotFoundComponent: NotFound,
  defaultErrorComponent: RouteError,
  routeTree: root.addChildren([
    app.addChildren([
      home,
      calendar,
      notificationsRoute,
      discover,
      library,
      search,
      share,
      titleRoute,
      profile,
      settings.addChildren([settingsList, settingsPage]),
      friends,
      friend,
      friendInvite,
      about,
      manage,
      person,
      collection,
      stats,
      review,
      importRoute,
      lists,
      listRoute,
    ]),
    welcome,
    publicRoute,
    setup,
    invite,
    privacy,
    terms,
    rules,
    signIn,
    signUp,
    forgotPassword,
    resetPassword,
  ]),
});

/** The five main screens: moving between them is a tab switch, not going deeper. */
const TABS = new Set(["/", "/calendar", "/discover", "/library", "/profile"]);

// How a screen change should look (app.css `data-nav`): a tab switch or going back is a quick
// cross-fade without the screen's entrance; going deeper uses the full one.
router.subscribe("onBeforeNavigate", (e) => {
  const from = e.fromLocation?.pathname;
  const to = e.toLocation.pathname;
  document.documentElement.dataset.nav = popped ? "back" : from && TABS.has(to) ? "tab" : "detail";
  popped = false;
});

const stopWaiting = router.subscribe("onResolved", () => {
  stopWaiting();
  router.update({ ...router.options, defaultViewTransition: true });
  const ahead = () => void loadTitlePage().catch(() => undefined);
  if (typeof requestIdleCallback === "function") requestIdleCallback(ahead, { timeout: 3000 });
  else setTimeout(ahead, 1000);
});

// A new screen gets its heading as page title and as the focus; a change of filters on the same
// screen does not move focus.
let lastPath: string | undefined;
router.subscribe("onResolved", (e) => {
  const path = e.toLocation.pathname;
  if (lastPath !== undefined && path !== lastPath) announceScreen(PRODUCT_NAME);
  lastPath = path;
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
