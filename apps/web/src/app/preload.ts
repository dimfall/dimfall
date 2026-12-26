/**
 * The screens people open from the app frame, fetched in the background shortly after start: the
 * first tap on a tab, or on a title, then opens at once, and its poster can grow into the title
 * page the first time too. They stay out of the initial bundle.
 */
const SCREENS = [
  () => import("../features/home/UpNextPage.tsx"),
  () => import("../features/calendar/CalendarPage.tsx"),
  () => import("../features/browse/DiscoverPage.tsx"),
  () => import("../features/library/LibraryPage.tsx"),
  () => import("../features/title/TitlePage.tsx"),
  () => import("../features/browse/SearchPage.tsx"),
  () => import("../features/profile/ProfilePage.tsx"),
  () => import("../features/settings/SettingsShell.tsx"),
  () => import("../features/lists/ListsPage.tsx"),
  () => import("../features/lists/ListPage.tsx"),
  () => import("../features/stats/StatsPage.tsx"),
  () => import("../features/friends/FriendsPage.tsx"),
  () => import("../features/friends/FriendPage.tsx"),
  () => import("../features/people/PersonPage.tsx"),
];

let started = false;

/**
 * One at a time, so the screen in use keeps the network, and only once the page has loaded (its
 * images too): on a slow connection the open screen comes first.
 */
export function preloadScreens(delayMs = 1500): void {
  if (started) return;
  started = true;
  const start = () =>
    setTimeout(async () => {
      for (const load of SCREENS) {
        await load().catch(() => undefined);
      }
    }, delayMs);
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
