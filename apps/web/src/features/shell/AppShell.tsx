// The app frame: sidebar, top bar, bottom navigation and the routes' common chrome.
import { PRODUCT_NAME } from "@dimfall/core";
import { useMutationState, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  CalendarDays,
  ChartNoAxesColumn,
  CloudUpload,
  Compass,
  Library,
  ListChecks,
  ListVideo,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  User,
  Users,
  WifiOff,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { useOnline } from "../../app/online.ts";
import { preloadScreens } from "../../app/preload.ts";
import { saveNow } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { episodeCode } from "../../lib.ts";
import { storage, useAppUpdate } from "../../platform/index.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Button } from "../../ui/Button.tsx";
import { Logo, Wordmark } from "../../ui/Logo.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { watchTitleLinks } from "../../ui/sharedPoster.ts";
import { ToastProvider } from "../../ui/Toast.tsx";
import { useOpenReports } from "../admin/openReports.ts";
import { QuickSearch } from "../browse/QuickSearch.tsx";
import { useFriends } from "../friends/queries.ts";
import { Bell } from "../notifications/Bell.tsx";
import { SeasonRequestProvider } from "../requests/SeasonRequest.tsx";
import { useSession, useUpNext } from "../tracking/queries.ts";
import { useServerChanges } from "../tracking/serverChanges.ts";
import { BackButton } from "./BackButton.tsx";
import { InsecureBanner } from "./InsecureBanner.tsx";
import { InstallCard } from "./InstallCard.tsx";
import { ShortcutsSheet, useShortcuts } from "./Shortcuts.tsx";
import { WriteFailures } from "./WriteFailures.tsx";

const AccountSwitcher = lazy(() =>
  import("./AccountSwitcher.tsx").then((x) => ({ default: x.AccountSwitcher })),
);

const tabs = [
  { to: "/", label: () => m.nav_up_next(), icon: ListVideo },
  { to: "/calendar", label: () => m.nav_calendar(), icon: CalendarDays },
  { to: "/discover", label: () => m.nav_discover(), icon: Compass },
  { to: "/library", label: () => m.nav_library(), icon: Library },
] as const;

const more = [
  { to: "/stats", label: () => m.stats_title(), icon: ChartNoAxesColumn },
  { to: "/lists", label: () => m.lists_title(), icon: ListChecks },
  { to: "/friends", label: () => m.friends_title(), icon: Users },
] as const;

/** Storage key: the sidebar folded to icons. */
const COLLAPSED = "sidebar-collapsed";

const focus = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";
const iconButton = `flex flex-none items-center justify-center rounded-full text-ink-muted hover:bg-hover hover:text-ink ${focus}`;

function SideLink({
  to,
  label,
  icon: Icon,
  collapsed,
  badge = 0,
}: {
  to: string;
  label: () => string;
  icon: typeof User;
  collapsed: boolean;
  /** A count shown at the end of the row (a dot when folded); nothing at zero. */
  badge?: number;
}) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === "/" }}
      activeProps={{ "aria-current": "page" }}
      title={collapsed ? label() : undefined}
      className={`group relative flex min-h-[var(--size-tap)] items-center gap-3 rounded-xl px-3 t-label text-ink-muted hover:bg-hover hover:text-ink data-[status=active]:text-accent data-[status=active]:hover:bg-transparent ${collapsed ? "justify-center" : ""} ${focus}`}
    >
      <Icon
        size={22}
        strokeWidth={2}
        aria-hidden="true"
        className="flex-none transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] motion-safe:group-hover:translate-x-0.5"
      />
      <span className={collapsed ? "sr-only" : "truncate"} title={collapsed ? undefined : label()}>
        {label()}
      </span>
      {badge > 0 &&
        (collapsed ? (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 size-2.5 rounded-full bg-accent"
          />
        ) : (
          <span
            aria-hidden="true"
            className="ml-auto min-w-6 rounded-full bg-accent px-2 text-center t-meta text-on-accent"
          >
            {badge}
          </span>
        ))}
      {badge > 0 && <span className="sr-only">{m.nav_friends_waiting({ count: badge })}</span>}
    </Link>
  );
}

function TabLink({
  to,
  label,
  icon: Icon,
}: {
  to: string;
  label: () => string;
  icon: typeof User;
}) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === "/" }}
      activeProps={{ "aria-current": "page" }}
      className={`flex min-h-[var(--size-tap)] flex-1 flex-col items-center justify-center gap-1 rounded-xl text-ink-muted data-[status=active]:text-accent md:min-h-14 md:w-full md:flex-none md:hover:bg-hover ${focus}`}
    >
      <Icon size={24} strokeWidth={2} aria-hidden="true" />
      <span className="t-micro">{label()}</span>
    </Link>
  );
}

/**
 * Watching: up to four series from Up Next (the data is already cached), each with a small poster,
 * the next episode and the progress. Hidden when there is nothing to show.
 */
function Watching() {
  const q = useUpNext();
  if (q.isPending) {
    return (
      <>
        <hr className="my-2 border-hairline" />
        <div aria-busy="true" className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-1">
              <Skeleton className="aspect-[2/3] w-8 flex-none rounded-md" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      </>
    );
  }
  const items = (q.data?.items ?? []).slice(0, 4);
  if (items.length === 0) return null;
  return (
    <>
      <hr className="my-2 border-hairline" />
      <section aria-label={m.nav_watching()} className="flex flex-col gap-1">
        <h2 className="px-3 t-meta text-ink-muted">{m.nav_watching()}</h2>
        <ul className="flex flex-col gap-0.5">
          {items.map((it) => {
            const code = episodeCode(it.next.season, it.next.number);
            const progress = it.airedCount ? Math.min(1, it.watchedCount / it.airedCount) : 0;
            return (
              <li key={it.key}>
                <Link
                  to="/title/$key"
                  params={{ key: it.key }}
                  title={m.nav_watching_next({ title: it.title, code })}
                  className={`group flex min-h-[var(--size-tap)] items-center gap-3 rounded-xl px-3 py-1 hover:bg-hover ${focus}`}
                >
                  <span aria-hidden="true" className="w-8 flex-none">
                    <Poster
                      path={it.posterPath}
                      title={it.title}
                      size="row"
                      lift={false}
                      className="!w-8"
                    />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="t-label truncate">{it.title}</span>
                    <span className="t-meta truncate text-ink-muted">{code}</span>
                    <span
                      aria-hidden="true"
                      className="block h-0.5 overflow-hidden rounded-full bg-raised-2"
                    >
                      <span
                        className="block h-full origin-left bg-accent"
                        style={{ transform: `scaleX(${progress})` }}
                      />
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

/**
 * Offline, or changes still waiting: how many wait to be sent, and, once online
 * again, a way to send them now.
 */
function OfflinePill() {
  const online = useOnline();
  const client = useQueryClient();
  const waiting = useMutationState({ filters: { predicate: (x) => x.state.isPaused } }).length;
  if (online && waiting === 0) return null;
  return (
    <p
      role="status"
      className="mb-4 inline-flex min-h-8 items-center gap-2 rounded-full bg-raised py-1 pr-1 pl-3 t-meta text-ink-muted"
    >
      {online ? (
        <CloudUpload size={14} aria-hidden="true" />
      ) : (
        <WifiOff size={14} aria-hidden="true" />
      )}
      {online
        ? m.sync_waiting({ count: waiting })
        : waiting > 0
          ? m.offline_waiting({ count: waiting })
          : m.offline_notice()}
      {online && (
        <button
          type="button"
          onClick={() => void client.resumePausedMutations()}
          className="min-h-[var(--size-tap)] rounded-full px-3 t-label text-ink outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
        >
          {m.sync_now()}
        </button>
      )}
    </p>
  );
}

/** A new version is ready: say so, and let the person choose when to reload. */
function UpdateNotice() {
  const update = useAppUpdate();
  if (!update.available) return null;
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-surface-card px-4 py-2"
    >
      <span className="t-secondary flex-1">{m.update_available()}</span>
      <Button
        variant="secondary"
        className="px-4"
        onPress={() => void saveNow().then(update.reload)}
      >
        {m.update_reload()}
      </Button>
      <Button variant="quiet" className="px-4" onPress={update.dismiss}>
        {m.update_later()}
      </Button>
    </div>
  );
}

/**
 * The frame of every signed-in screen. Desktop: a sidebar with the sections and
 * the account that folds to icons, and a top bar with search and the bell. Phone: a top bar with
 * the logo, search and the bell, and a tab bar at the bottom. On a tablet the tab bar stands up
 * as a rail on the left. The bell opens a panel, not a page.
 */
export function AppShell({ children }: { children?: ReactNode }) {
  const session = useSession();
  const user = session.data?.user as
    | { name?: string; username?: string | null; image?: string | null }
    | undefined;
  const name = user?.name ?? "";
  // The operator sees how many reported comments wait (ADR 0022 §4); nobody else asks.
  const isAdmin = ((session.data?.user as { role?: string } | undefined)?.role ?? "")
    .split(",")
    .includes("admin");
  const reports = useOpenReports(isAdmin).data ?? 0;
  // The Library has its own column there, and the room is for the list.
  const inLibrary = useLocation({ select: (l) => l.pathname === "/library" });
  const waitingFriends = useFriends().data?.incoming.length ?? 0;
  const [switching, setSwitching] = useState(false);
  const [phoneSearch, setPhoneSearch] = useState(false);
  const phoneRef = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState(() => storage.get(COLLAPSED) === "1");
  const searchRef = useRef<HTMLInputElement>(null);
  const shortcuts = useShortcuts(searchRef);
  // Any tap on a title, anywhere in the app, lets its poster grow into the title page.
  useEffect(() => watchTitleLinks(), []);
  useEffect(() => preloadScreens(), []);
  // Viewings a media server, a webhook or an import added show up without a reload.
  useServerChanges((session.data?.user as { id?: string } | undefined)?.id);

  const toggle = () => {
    const next = !collapsed;
    storage.set(COLLAPSED, next ? "1" : "0");
    setCollapsed(next);
  };
  const toggleLabel = collapsed ? m.nav_expand() : m.nav_collapse();

  return (
    // Around the toasts too: they are drawn beside the page and must stay above the tab bar.
    // From a tablet up nothing lies along the bottom, so toasts only keep clear of the safe area.
    <div className="contents [--tabbar-height:calc(var(--size-tap)+var(--space-5)+env(safe-area-inset-bottom))] md:[--tabbar-height:env(safe-area-inset-bottom)]">
      <ToastProvider>
        <SeasonRequestProvider>
          <WriteFailures />
          <div
            className="app-glow isolate min-h-dvh bg-ground text-ink md:pl-[calc(5rem+env(safe-area-inset-left))] lg:pl-[var(--rail)]"
            style={
              {
                "--rail": collapsed ? "var(--size-rail)" : "var(--size-sidebar)",
              } as React.CSSProperties
            }
          >
            <aside
              aria-label={m.nav_main()}
              className="fixed inset-y-0 left-0 z-30 hidden w-[var(--rail)] flex-col gap-1 border-r border-hairline bg-bar p-3 lg:flex"
              style={{ viewTransitionName: "app-rail" }}
            >
              <div className={`mb-4 flex items-center gap-1 pt-1 ${collapsed ? "flex-col" : ""}`}>
                <Link
                  to="/"
                  aria-label={m.nav_home({ name: PRODUCT_NAME })}
                  className={`flex min-h-[var(--size-tap)] min-w-0 items-center gap-3 rounded-xl px-2 ${collapsed ? "" : "flex-1"} ${focus}`}
                >
                  {collapsed ? <Logo /> : <Wordmark className="t-section-title px-1" />}
                </Link>
                <button
                  type="button"
                  onClick={toggle}
                  aria-label={toggleLabel}
                  aria-expanded={!collapsed}
                  title={toggleLabel}
                  className={`${iconButton} size-[var(--size-tap)] rounded-lg`}
                >
                  {collapsed ? (
                    <PanelLeftOpen size={20} aria-hidden="true" />
                  ) : (
                    <PanelLeftClose size={20} aria-hidden="true" />
                  )}
                </button>
              </div>

              <div className="flex min-h-0 flex-1 flex-col gap-1 -mx-1 overflow-y-auto overscroll-contain px-1 py-1">
                <nav aria-label={m.nav_sections()} className="flex flex-col gap-1">
                  {tabs.map((t) => (
                    <SideLink key={t.to} {...t} collapsed={collapsed} />
                  ))}
                </nav>

                <hr className="my-2 border-hairline" />
                <nav
                  {...(collapsed
                    ? { "aria-label": m.nav_you() }
                    : { "aria-labelledby": "nav-you" })}
                  className="flex flex-col gap-1"
                >
                  {!collapsed && (
                    <span id="nav-you" className="px-3 pb-1 t-meta text-ink-muted">
                      {m.nav_you()}
                    </span>
                  )}
                  {more.map((t) => (
                    <SideLink
                      key={t.to}
                      {...t}
                      collapsed={collapsed}
                      badge={t.to === "/friends" ? waitingFriends : 0}
                    />
                  ))}
                </nav>

                {!collapsed && !inLibrary && <Watching />}
              </div>

              <div className={`flex items-center gap-1 ${collapsed ? "flex-col" : ""}`}>
                <Link
                  to="/profile"
                  activeProps={{ "aria-current": "page" }}
                  aria-label={collapsed ? m.nav_profile() : undefined}
                  title={collapsed ? m.nav_profile() : undefined}
                  className={`flex min-h-12 min-w-0 items-center gap-3 rounded-xl px-2 hover:bg-hover data-[status=active]:text-accent ${collapsed ? "" : "flex-1"} ${focus}`}
                >
                  <Avatar name={name} src={user?.image} />
                  {!collapsed && (
                    <span className="flex min-w-0 flex-col">
                      <span className="t-label truncate">{name || m.nav_profile()}</span>
                      {user?.username && (
                        <span className="t-meta truncate text-ink-muted">@{user.username}</span>
                      )}
                    </span>
                  )}
                </Link>
                <button
                  type="button"
                  onClick={() => setSwitching(true)}
                  aria-label={m.switch_title()}
                  title={m.switch_title()}
                  className={`${iconButton} size-[var(--size-tap)] rounded-lg`}
                >
                  <ArrowLeftRight size={18} aria-hidden="true" />
                </button>
                <Link
                  to="/settings"
                  aria-label={
                    reports > 0 ? m.settings_with_reports({ count: reports }) : m.settings_title()
                  }
                  title={m.settings_title()}
                  activeProps={{ "aria-current": "page" }}
                  className={`${iconButton} relative size-[var(--size-tap)] rounded-lg data-[status=active]:text-accent`}
                >
                  <Settings size={20} aria-hidden="true" />
                  {reports > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-accent"
                    />
                  )}
                </Link>
              </div>
            </aside>
            <ShortcutsSheet isOpen={shortcuts.help} onOpenChange={shortcuts.setHelp} />
            {/* Loaded when first opened: most devices never switch. */}
            {switching && (
              <Suspense fallback={null}>
                <AccountSwitcher isOpen onOpenChange={setSwitching} />
              </Suspense>
            )}

            <header
              className="app-top sticky top-0 z-20 flex items-center gap-2 bg-ground/85 px-5 pb-2 pt-[calc(var(--space-3)+env(safe-area-inset-top))] backdrop-blur-md lg:px-10"
              style={{ viewTransitionName: "app-top" }}
            >
              <Link
                to="/"
                aria-label={m.nav_home({ name: PRODUCT_NAME })}
                className={`flex min-h-[var(--size-tap)] items-center gap-2 rounded-lg md:hidden ${focus}`}
              >
                <Logo size={28} />
              </Link>
              {/* Tablet and wider: the field is always there. */}
              <QuickSearch
                inputRef={searchRef}
                className="relative hidden w-full max-w-[560px] md:block"
              />
              <div className="flex-1" />
              <button
                type="button"
                aria-label={m.nav_search()}
                aria-expanded={phoneSearch}
                onClick={() => setPhoneSearch(true)}
                className={`${iconButton} size-[var(--size-tap)] md:hidden`}
              >
                <Search size={22} aria-hidden="true" />
              </button>
              <Bell />
              {/* On a phone the field opens over the bar, with the results under it. */}
              {phoneSearch && (
                <div className="search-open absolute inset-x-0 top-0 z-30 flex items-center gap-2 bg-ground px-5 pb-2 pt-[calc(var(--space-3)+env(safe-area-inset-top))] md:hidden">
                  <QuickSearch
                    inputRef={phoneRef}
                    autoFocus
                    className="relative block min-w-0 flex-1"
                    onDone={() => setPhoneSearch(false)}
                  />
                  <button
                    type="button"
                    onClick={() => setPhoneSearch(false)}
                    className={`min-h-[var(--size-tap)] flex-none rounded-lg px-2 t-label text-ink-muted ${focus}`}
                  >
                    {m.cancel()}
                  </button>
                </div>
              )}
            </header>

            <main className="mx-auto w-full max-w-[var(--size-content-max)] px-5 pb-[calc(var(--tabbar-height)+var(--space-6))] pt-2 lg:px-10 lg:pb-12 lg:pt-4">
              <UpdateNotice />
              <OfflinePill />
              <InsecureBanner />
              <InstallCard dismissible />
              <BackButton />
              {/* A screen that is still loading leaves the frame in place, never a blank page. */}
              <Suspense fallback={null}>{children ?? <Outlet />}</Suspense>
            </main>

            <nav
              aria-label={m.nav_sections()}
              className="fixed inset-x-0 bottom-0 z-40 flex border-t border-hairline bg-bar/90 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:top-0 md:right-auto md:w-[calc(5rem+env(safe-area-inset-left))] md:flex-col md:gap-1 md:overflow-y-auto md:border-t-0 md:border-r md:pt-[calc(var(--space-3)+env(safe-area-inset-top))] md:pb-[calc(var(--space-3)+env(safe-area-inset-bottom))] md:pl-[calc(var(--space-2)+env(safe-area-inset-left))] lg:hidden"
              style={{ viewTransitionName: "app-tabs" }}
            >
              {/* The rail's mark; the top bar leaves it out there. */}
              <Link
                to="/"
                aria-label={m.nav_home({ name: PRODUCT_NAME })}
                className={`mb-3 hidden min-h-[var(--size-tap)] flex-none items-center justify-center rounded-lg md:flex ${focus}`}
              >
                <Logo size={28} />
              </Link>
              {tabs.map((t) => (
                <TabLink key={t.to} {...t} />
              ))}
              {/* At the bottom of the rail. */}
              <span className="hidden flex-1 md:block" />
              <TabLink to="/profile" label={() => m.nav_profile()} icon={User} />
            </nav>
          </div>
        </SeasonRequestProvider>
      </ToastProvider>
    </div>
  );
}
