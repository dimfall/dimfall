// Settings: one grouped list, and the page chosen from it. Side by side where both fit.
import { Link, Navigate, useParams } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useInstanceMode } from "../../app/instance.ts";
import { m } from "../../i18n.ts";
import { roomBelow, scrollToTop, watchLayout } from "../../platform/index.ts";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useMyRequests } from "../requests/queries.ts";
import { useSession } from "../tracking/queries.ts";
import { type Entry, groupsFor, matches, type PageId } from "./pages.ts";
import { SCREENS } from "./screens/index.ts";
import { Alerts, Mark, StateLine } from "./status.tsx";
import { UnsavedProvider, useUnsaved } from "./unsaved.tsx";

/** From this width of content, the list and the page stand side by side. */
export const SIDE_BY_SIDE_PX = 840;

/** Whether the element is wide enough for both, followed as the window changes. */
function useSideBySide() {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= SIDE_BY_SIDE_PX);
    measure();
    return watchLayout(el, measure);
  }, []);
  return [ref, wide] as const;
}

const linkTo = (e: Entry) => ({ to: "/settings/$page", params: { page: e.id } }) as const;

type Groups = ReturnType<typeof groupsFor>;

/** The list beside the page: names, with a mark for what wants a look. */
function SideRow({ entry, current }: { entry: Entry; current: boolean }) {
  return (
    <Link
      {...linkTo(entry)}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-[var(--size-tap)] flex-none items-center gap-3 rounded-xl px-3 t-label outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
        current ? "bg-raised text-ink" : "text-ink-muted"
      }`}
    >
      <entry.icon size={20} aria-hidden="true" className="flex-none" />
      <span className="min-w-0 break-words">{entry.name}</span>
      <Mark id={entry.id} />
    </Link>
  );
}

/** The list on its own: every row says how it stands. */
function CardRow({ entry }: { entry: Entry }) {
  return (
    <Link
      {...linkTo(entry)}
      className="flex min-h-16 items-center gap-3 px-4 py-2 outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      <entry.icon size={20} aria-hidden="true" className="flex-none text-ink-muted" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="t-label break-words">{entry.name}</span>
        <span className="t-meta break-words text-ink-muted empty:hidden">
          <StateLine id={entry.id} />
        </span>
      </span>
      <ChevronRight size={20} aria-hidden="true" className="flex-none text-ink-muted" />
    </Link>
  );
}

function List({
  groups,
  wide,
  current,
  query,
  onQuery,
}: {
  groups: Groups;
  wide: boolean;
  current: PageId | undefined;
  query: string;
  onQuery: (q: string) => void;
}) {
  const found = groups
    .map((g) => ({ ...g, entries: g.entries.filter((e) => matches(e, query)) }))
    .filter((g) => g.entries.length > 0);
  // Beside the page the rows scroll by themselves, inside what fits in the window from where the
  // list starts; Find stays above them.
  const nav = useRef<HTMLElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = nav.current;
    if (!wide || !el) return setHeight(undefined);
    const measure = () => setHeight(roomBelow(el));
    measure();
    // The title or an alert above can move where it starts.
    return watchLayout(el.closest("[data-settings]") ?? el, measure);
  }, [wide]);
  // The chosen row is brought into the list's view without moving the page.
  useEffect(() => {
    if (!current || !height) return;
    const box = rows.current;
    const row = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !row) return;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
    }
  }, [current, height]);
  return (
    <nav
      ref={nav}
      aria-label={m.settings_title()}
      // Its own layer, so the list stands still while the page beside it changes.
      style={wide ? { viewTransitionName: "settings-list", maxHeight: height } : undefined}
      className={wide ? "sticky top-24 flex flex-col gap-3 self-start p-1" : "flex flex-col gap-5"}
    >
      {/* A form of its own: without one, a browser takes this field for the name that goes with a
          password field elsewhere on the page and fills it in. */}
      <form autoComplete="off" onSubmit={(e) => e.preventDefault()} className="relative flex-none">
        <Search
          size={18}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-muted"
        />
        <input
          type="search"
          name="settings-search"
          autoComplete="off"
          aria-label={m.settings_find()}
          placeholder={m.settings_find()}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          className="min-h-[var(--size-tap)] w-full rounded-full field pr-4 pl-11 t-body text-ink outline-hidden placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-accent"
        />
      </form>
      <div
        ref={rows}
        className={
          wide ? "relative -m-1 flex min-h-0 flex-col gap-3 overflow-y-auto p-1" : "contents"
        }
      >
        {found.length === 0 && (
          <p role="status" className="t-secondary text-ink-muted">
            {m.settings_find_none()}
          </p>
        )}
        {found.map((g) => (
          <div
            key={g.entries[0]?.id}
            className={`flex flex-none flex-col ${wide ? "gap-1" : "gap-2"}`}
          >
            {g.title && (
              <h2 className={`t-label text-ink-muted ${wide ? "px-3" : ""}`}>{g.title}</h2>
            )}
            {wide ? (
              g.entries.map((e) => <SideRow key={e.id} entry={e} current={current === e.id} />)
            ) : (
              <div className="flex flex-col divide-y divide-hairline overflow-hidden card-sheen rounded-2xl bg-surface-card">
                {g.entries.map((e) => (
                  <CardRow key={e.id} entry={e} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </nav>
  );
}

const Loading = () => (
  <div role="status" aria-label={m.profile_loading()} className="flex flex-col gap-3">
    <Skeleton className="h-16" />
    <Skeleton className="h-16" />
    <Skeleton className="h-16" />
  </div>
);

function Shell() {
  const session = useSession();
  const mode = useInstanceMode();
  const requests = useMyRequests().data?.connected === true;
  const { page } = useParams({ strict: false }) as { page?: string };
  const [ref, wide] = useSideBySide();
  const [query, setQuery] = useState("");
  const unsaved = useUnsaved();

  const publicInstance = mode.data === "public";
  const role = (session.data?.user as { role?: string | null } | undefined)?.role ?? "";
  const admin = role.split(",").includes("admin");
  const groups = groupsFor({ publicInstance, admin, requests });
  const ready = !mode.isPending && !session.isPending;
  const entries = groups.flatMap((g) => g.entries);
  const chosen = entries.find((e) => e.id === page);
  // Account stays when the content narrows around a form in use (a tablet turned).
  const held = unsaved?.openRow != null || unsaved?.isDirty() === true;
  const [sawWide, setSawWide] = useState(false);
  if (wide && !sawWide) setSawWide(true);
  const beside = !page && (wide || (sawWide && held));
  const shown = (chosen?.id ?? (beside ? "account" : undefined)) as PageId | undefined;
  const list = wide || !(page || shown);

  // After a choice the focus goes to the page's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef(page);
  useEffect(() => {
    if (last.current === page) return;
    last.current = page;
    // A page starts at its top, wherever the list was chosen from.
    if (page) scrollToTop();
    heading.current?.focus({ preventScroll: true });
  }, [page]);

  // An unknown page, or an admin page for a member, goes to the list.
  if (page && ready && !chosen) {
    // The server's health is "System" on your own server and "Service health" on the public one.
    return page === "system" && publicInstance && admin ? (
      <Navigate to="/settings/$page" params={{ page: "health" }} replace />
    ) : (
      <Navigate to="/settings" replace />
    );
  }

  const name = entries.find((e) => e.id === shown)?.name;
  const Screen = shown ? SCREENS[shown] : null;
  return (
    <div
      data-settings
      data-list-beside={wide || undefined}
      ref={ref}
      className="flex flex-col gap-6"
    >
      {/* Always the screen's h1, so headings keep their order; a page on its own shows its name. */}
      <h1
        ref={shown ? undefined : heading}
        tabIndex={-1}
        className={list ? "t-large-title outline-hidden" : "sr-only"}
      >
        {m.settings_title()}
      </h1>
      {/* Beside the list only while no page was chosen, so never above the page it is about. */}
      {wide && !page && admin && ready && !publicInstance && <Alerts />}
      <div
        className={
          wide
            ? "grid grid-cols-[minmax(0,17rem)_minmax(0,40rem)] items-start gap-10"
            : "flex flex-col gap-6"
        }
      >
        {list && (
          <div className={wide ? "contents" : "flex flex-col gap-6"}>
            {!wide && admin && ready && !publicInstance && <Alerts />}
            <List groups={groups} wide={wide} current={shown} query={query} onQuery={setQuery} />
          </div>
        )}
        {(shown || page) && (
          <section aria-label={name} className="flex min-w-0 flex-col gap-5">
            {!wide && (
              <Link
                to="/settings"
                // Already at this address: the link only closes the form that kept the page.
                onClick={(e) => {
                  if (page) return;
                  e.preventDefault();
                  unsaved?.guard(() => unsaved.close());
                }}
                className="-ml-2 inline-flex min-h-[var(--size-tap)] items-center gap-1 self-start rounded-md pr-2 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ChevronLeft size={20} aria-hidden="true" />
                {m.settings_back()}
              </Link>
            )}
            {name && (
              <h2
                ref={heading}
                tabIndex={-1}
                data-screen-heading
                className={`${wide ? "t-section-title" : "t-large-title"} outline-hidden`}
              >
                {name}
              </h2>
            )}
            {Screen && ready ? (
              <Suspense fallback={<Loading />}>
                <Screen key={shown} />
              </Suspense>
            ) : (
              <Loading />
            )}
          </section>
        )}
      </div>
    </div>
  );
}

export function SettingsShell() {
  return (
    <UnsavedProvider>
      <Shell />
    </UnsavedProvider>
  );
}
