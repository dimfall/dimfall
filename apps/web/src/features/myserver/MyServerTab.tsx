// The "On my server" tab of Discover: a suggestion and rails from what is there, and behind a button
// all of it in one grid.
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Server, TriangleAlert } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useOnline } from "../../app/online.ts";
import { getLocale, m } from "../../i18n.ts";
import { agoLabel, episodeCode, minutesLabel } from "../../lib.ts";
import { whenNear } from "../../platform/index.ts";
import { BackLink } from "../../ui/BackLink.tsx";
import { Button } from "../../ui/Button.tsx";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { FilterLine, FilterRow, FilterSheet } from "../../ui/FilterRow.tsx";
import { KindSwitch } from "../../ui/KindSwitch.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import type { DiscoverSearch } from "../browse/discoverSearch.ts";
import { TitleGrid, useQuickAdd } from "../browse/TitleGrid.tsx";
import { TitleRail } from "../browse/TitleRail.tsx";
import {
  type Mood,
  type MyServerHome,
  type MyServerItem,
  type ServerFilters,
  type ServerSort,
  useLinkable,
  useMyServerHome,
  useMyServerList,
} from "./queries.ts";
import { Suggestion } from "./Suggestion.tsx";

const LENGTHS = [95, 120];
const SORTS: ServerSort[] = ["top", "new", "shortest", "name"];

const moodLabel = (mood: Mood) =>
  ({
    funny: m.mood_funny,
    exciting: m.mood_exciting,
    tense: m.mood_tense,
    scary: m.mood_scary,
    touching: m.mood_touching,
    otherWorlds: m.mood_other_worlds,
    family: m.mood_family,
    trueStories: m.mood_true_stories,
  })[mood]();
/** "Up to 2 h", not "Up to 2 h 0 min". */
const lengthLabel = (max: number) =>
  m.my_server_up_to({
    length: max % 60 ? minutesLabel(max) : m.my_server_hours({ hours: max / 60 }),
  });
const sortLabel = (sort: ServerSort) =>
  ({
    top: m.my_server_sort_top,
    new: m.my_server_sort_new,
    shortest: m.my_server_sort_shortest,
    name: m.my_server_sort_name,
  })[sort]();

const score = (it: MyServerItem) =>
  [it.score ? `★ ${it.score.toFixed(1)}` : "", minutesLabel(it.minutes)]
    .filter(Boolean)
    .join(" · ");

/** The tab's settings in the address, and how to change them. */
function useServerSearch() {
  const search = useSearch({ strict: false }) as DiscoverSearch;
  const navigate = useNavigate();
  const filters: ServerFilters = {
    type: search.kind === "movie" || search.kind === "tv" ? search.kind : "all",
    mood: search.mood as Mood | undefined,
    maxMinutes: search.max,
  };
  const address = (next: DiscoverSearch) => {
    const out: DiscoverSearch = { ...search, ...next, tab: "server" };
    for (const k of Object.keys(out) as (keyof DiscoverSearch)[]) {
      if (out[k] === undefined || out[k] === "all") delete out[k];
    }
    // `all: 1` is the list; "all" as a type means no type.
    return out;
  };
  return {
    /** Back from the grid to the rails, with the same choice. */
    back: address({ all: undefined, sort: undefined }),
    filters,
    all: search.all === 1,
    sort: (search.sort ?? "top") as ServerSort,
    /** Changing a filter adds no history step. */
    set: (next: DiscoverSearch) =>
      void navigate({ to: "/discover", search: address(next), replace: true, resetScroll: false }),
    show: (next: DiscoverSearch) => void navigate({ to: "/discover", search: address(next) }),
  };
}

export function MyServerTab() {
  const s = useServerSearch();
  return s.all ? <Everything /> : <Home />;
}

/** The type, Filters and what is on; the sheet behind it. Always there, whatever the answer is. */
function Controls({
  count,
  moods,
  sort,
  filtersRef,
}: {
  /** Unknown while the answer for this choice is on its way. */
  count: number | undefined;
  moods?: Mood[] | undefined;
  /** Only the list sorts. */
  sort?: boolean;
  filtersRef: RefObject<HTMLButtonElement | null>;
}) {
  const s = useServerSearch();
  const desktop = useMedia("(min-width: 768px)");
  const [open, setOpen] = useState(false);
  const { mood, maxMinutes, type } = s.filters;
  // The list does not say which moods have something in them; the rails' answer does.
  const home = useMyServerHome(s.filters, open && moods === undefined);
  const offered = [...(moods ?? home.data?.moods ?? [])];
  if (mood && !offered.includes(mood)) offered.push(mood);
  const clear = () => s.set({ mood: undefined, max: undefined });
  const chips = [
    ...(mood
      ? [{ id: "mood", label: moodLabel(mood), onRemove: () => s.set({ mood: undefined }) }]
      : []),
    ...(maxMinutes
      ? [{ id: "max", label: lengthLabel(maxMinutes), onRemove: () => s.set({ max: undefined }) }]
      : []),
  ];
  const sortSelect = (
    <PillSelect
      aria-label={m.my_server_sort()}
      value={s.sort}
      onChange={(e) =>
        s.set({ sort: e.target.value === "top" ? undefined : (e.target.value as ServerSort) })
      }
    >
      {SORTS.map((v) => (
        <option key={v} value={v}>
          {sortLabel(v)}
        </option>
      ))}
    </PillSelect>
  );

  return (
    <>
      <FilterRow
        filtersRef={filtersRef}
        start={<KindSwitch value={type} onChange={(v) => s.set({ kind: v })} />}
        chips={chips}
        onFilters={() => setOpen(true)}
        onClear={clear}
        end={sort && desktop ? sortSelect : null}
      />
      {open && (
        <FilterSheet
          onClose={() => setOpen(false)}
          onClear={chips.length ? clear : undefined}
          done={count === undefined ? m.my_server_show_unknown() : m.my_server_show({ count })}
          announce={count === undefined ? "" : m.my_server_show({ count })}
        >
          {sort && !desktop && <FilterLine label={m.my_server_sort()}>{sortSelect}</FilterLine>}
          <FilterLine label={m.my_server_mood()}>
            <PillSelect
              aria-label={m.my_server_mood()}
              value={mood ?? ""}
              active={mood !== undefined}
              onChange={(e) => s.set({ mood: (e.target.value || undefined) as Mood | undefined })}
            >
              <option value="">{m.my_server_any_mood()}</option>
              {offered.map((v) => (
                <option key={v} value={v}>
                  {moodLabel(v)}
                </option>
              ))}
            </PillSelect>
          </FilterLine>
          <FilterLine label={m.my_server_length()}>
            <PillSelect
              aria-label={m.my_server_length()}
              value={maxMinutes ?? ""}
              active={maxMinutes !== undefined}
              onChange={(e) => s.set({ max: Number(e.target.value) || undefined })}
            >
              <option value="">{m.my_server_any_length()}</option>
              {[...new Set([...LENGTHS, ...(maxMinutes ? [maxMinutes] : [])])].map((v) => (
                <option key={v} value={v}>
                  {lengthLabel(v)}
                </option>
              ))}
            </PillSelect>
          </FilterLine>
        </FilterSheet>
      )}
    </>
  );
}

interface Head {
  state: string;
  asOf: string | null;
  servers: string[];
}

/** What is wrong or still going on with the server, above what there is. */
function Notices({ head }: { head: Head }) {
  return (
    <>
      {head.state === "down" && (
        <div role="status" className="flex items-start gap-3 rounded-xl bg-surface-card p-4">
          <TriangleAlert size={20} aria-hidden="true" className="flex-none text-warning" />
          <div className="flex flex-col">
            <p className="t-label">{m.my_server_down()}</p>
            <p className="t-secondary text-ink-muted">
              {head.asOf
                ? m.my_server_down_since({ when: agoLabel(head.asOf) })
                : m.my_server_down_never()}
            </p>
          </div>
        </div>
      )}
      {head.state === "building" && (
        <p role="status" className="rounded-xl bg-surface-card p-4 t-body text-ink-muted">
          {m.my_server_building()}
        </p>
      )}
      {head.servers.length > 1 && (
        <p className="t-meta text-ink-muted">
          {m.my_server_from({
            servers: new Intl.ListFormat(getLocale()).format(head.servers),
          })}
        </p>
      )}
    </>
  );
}

/** Nothing to show: because of the filters, or because nothing is left. */
function Empty({
  head,
  filtersRef,
}: {
  head: Head & { count: number };
  filtersRef: RefObject<HTMLButtonElement | null>;
}) {
  const s = useServerSearch();
  if (head.count > 0 || head.state === "building") return null;
  const { type, mood, maxMinutes } = s.filters;
  const on = [type !== "all", mood, maxMinutes].filter(Boolean).length;
  if (on) {
    return (
      <div className="flex flex-col items-start gap-3">
        <h2 className="t-section-title">
          {on > 1 ? m.my_server_nothing_fits() : m.my_server_nothing_fits_one()}
        </h2>
        <p className="t-body text-ink-muted">{m.my_server_nothing_fits_body()}</p>
        <Button
          variant="secondary"
          onPress={() => {
            s.set({ kind: "all", mood: undefined, max: undefined });
            filtersRef.current?.focus();
          }}
        >
          {on > 1 ? m.my_server_clear_all() : m.my_server_clear_one()}
        </Button>
      </div>
    );
  }
  return (
    <EmptyState title={m.my_server_all_seen()} body={m.my_server_all_seen_body()} art="posters" />
  );
}

/** No linked account: offer linking only where there is a server to link to. */
function NotLinked() {
  const servers = useLinkable(true);
  if (servers.isPending && servers.fetchStatus !== "paused") return <Loading />;
  if (!servers.data?.servers.length) {
    return <p className="t-body text-ink-muted">{m.my_server_none()}</p>;
  }
  return (
    <EmptyState
      title={m.my_server_link_title()}
      body={m.my_server_link_body()}
      action={{
        to: "/settings/$page",
        params: { page: "my-servers" },
        label: m.my_server_link_action(),
      }}
    />
  );
}

/** Shaped like the suggestion and a rail, so nothing jumps when they arrive. */
function Loading() {
  return (
    <div role="status" aria-label={m.my_server_loading()} className="flex flex-col gap-8">
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-4 rounded-2xl bg-surface-card p-4 md:grid-cols-[12.5rem_minmax(0,1fr)] md:p-7">
        <Skeleton className="w-full" style={{ aspectRatio: "2 / 3" }} />
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-5 w-1/2" />
        </div>
      </div>
      <TitleRail title={m.my_server_top()} items={[]} pending />
    </div>
  );
}

/** Offline with nothing kept for this choice, or an answer that failed. */
function Unavailable({ onRetry }: { onRetry: () => void }) {
  const online = useOnline();
  const { type, mood, maxMinutes } = useServerSearch().filters;
  const chosen = type !== "all" || mood || maxMinutes;
  return online ? (
    <ErrorState body={m.my_server_failed()} onRetry={onRetry} />
  ) : (
    <p role="status" className="t-body text-ink-muted">
      {chosen ? m.my_server_offline_choice() : m.my_server_offline()}
    </p>
  );
}

/** Posters in the grid's shape while the list is on its way. */
function ListLoading() {
  return (
    <div
      role="status"
      aria-label={m.my_server_loading()}
      className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-5 lg:gap-x-6 min-[72rem]:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-9"
    >
      {Array.from({ length: 12 }, (_, i) => i).map((i) => (
        <div key={i} aria-hidden="true" className="flex flex-col gap-2">
          <Skeleton style={{ aspectRatio: "2 / 3" }} />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ))}
    </div>
  );
}

function Home() {
  const s = useServerSearch();
  const q = useMyServerHome(s.filters);
  const online = useOnline();
  const quick = useQuickAdd();
  const filtersRef = useRef<HTMLButtonElement>(null);
  const data = q.data;
  if (data?.state === "none") return <NotLinked />;
  // Offline, the answer for another choice does not fit this one.
  const stale = q.isPlaceholderData && !online;
  const retry = () => void q.refetch();
  const rail = (
    title: string,
    items: MyServerItem[],
    meta?: (it: MyServerItem) => string,
    more?: ServerSort,
  ) =>
    items.length > 0 && (
      <TitleRail
        key={title}
        title={title}
        items={items}
        card={(it) => {
          const item = it as MyServerItem;
          return {
            serverLabel: false,
            ...(meta ? { meta: meta(item) } : {}),
            ...(item.progress !== null ? { progress: item.progress } : {}),
          };
        }}
        action={
          more && (
            <Button
              variant="quiet"
              aria-label={m.my_server_see_all_of({ title })}
              onPress={() => s.show({ all: 1, sort: more === "top" ? undefined : more })}
            >
              {m.rail_see_all()}
            </Button>
          )
        }
      />
    );
  const top =
    s.filters.type === "tv"
      ? m.my_server_top_series()
      : s.filters.type === "movie"
        ? m.my_server_top_films()
        : m.my_server_top();

  const content = (data: MyServerHome) => {
    const { rails } = data;
    return (
      <>
        <Notices head={data} />
        <Empty head={data} filtersRef={filtersRef} />
        {data.count > 0 && <Suggestion suggestions={data.suggestions} quick={quick} />}
        {rail(top, rails.top, score, "top")}
        {rail(m.my_server_watchlist(), rails.watchlist)}
        {rail(m.my_server_started(), rails.started, (it) =>
          it.next
            ? it.next.onServer
              ? m.my_server_next({ code: episodeCode(it.next.season, it.next.number) })
              : m.my_server_next_missing({ code: episodeCode(it.next.season, it.next.number) })
            : "",
        )}
        {rail(
          m.my_server_new(),
          rails.new,
          (it) => (it.addedAt ? m.my_server_added({ when: agoLabel(it.addedAt) }) : ""),
          "new",
        )}
        {rails.because.map(
          ({ because, items }) =>
            because &&
            rail(m.my_server_because({ title: because.title, stars: because.stars }), items),
        )}
        {data.count > 0 && (
          <div>
            <Button variant="secondary" onPress={() => s.show({ all: 1 })}>
              <Server size={18} aria-hidden="true" />
              {m.my_server_everything({ count: data.count })}
            </Button>
          </div>
        )}
      </>
    );
  };

  return (
    <div className="flex flex-col gap-8">
      <Controls
        count={q.isPlaceholderData ? undefined : data?.count}
        moods={data?.moods}
        filtersRef={filtersRef}
      />
      {stale || (!data && (q.isError || !online)) ? (
        <Unavailable onRetry={retry} />
      ) : data ? (
        content(data)
      ) : (
        <Loading />
      )}
    </div>
  );
}

function Everything() {
  const s = useServerSearch();
  const q = useMyServerList(s.filters, s.sort);
  const online = useOnline();
  const head = q.data?.pages[0];
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const filtersRef = useRef<HTMLButtonElement>(null);
  const stale = q.isPlaceholderData && !online;
  const end = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  useEffect(() => {
    const el = end.current;
    if (!el || !hasNextPage || isFetchingNextPage) return;
    return whenNear(el, () => void fetchNextPage());
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-start gap-2">
        <BackLink search={s.back}>{m.my_server_title()}</BackLink>
        <h1 className="t-large-title">{m.my_server_everything_title()}</h1>
      </div>
      {head?.state === "none" ? (
        <NotLinked />
      ) : (
        <Controls
          count={q.isPlaceholderData ? undefined : head?.count}
          sort
          filtersRef={filtersRef}
        />
      )}
      {head?.state === "none" ? null : stale || (!head && (q.isError || !online)) ? (
        <Unavailable onRetry={() => void q.refetch()} />
      ) : !head ? (
        <ListLoading />
      ) : (
        <>
          <Notices head={head} />
          <Empty head={head} filtersRef={filtersRef} />
          {items.length > 0 && (
            <div
              aria-busy={q.isPlaceholderData}
              className={`transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${q.isPlaceholderData ? "opacity-60" : ""}`}
            >
              <TitleGrid
                items={items}
                card={(it) => ({ serverLabel: false, meta: score(it as MyServerItem) })}
              />
            </div>
          )}
          <div ref={end}>
            {hasNextPage && (
              <Button
                variant="secondary"
                onPress={() => void fetchNextPage()}
                isDisabled={isFetchingNextPage}
              >
                {isFetchingNextPage ? m.loading() : m.show_more()}
              </Button>
            )}
          </div>
          {items.length > 0 && <p className="t-meta text-ink-muted">{m.my_server_scores()}</p>}
        </>
      )}
    </div>
  );
}
