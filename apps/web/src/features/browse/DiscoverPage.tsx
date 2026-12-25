// The Discover screen: rails, filters, genre and network tiles, and the grid behind "See all".
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { problemCode } from "../../app/api.ts";
import { getLocale, m } from "../../i18n.ts";
import { BackLink } from "../../ui/BackLink.tsx";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { FilterLine, FilterRow, FilterSheet } from "../../ui/FilterRow.tsx";
import { KindSwitch } from "../../ui/KindSwitch.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TabSwitch } from "../../ui/TabSwitch.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { useMedia } from "../../ui/useMedia.ts";
import { useMyServerState } from "../myserver/queries.ts";
import { useMyRequests, useWaitingRequests } from "../requests/queries.ts";
import { RequestsTab } from "../requests/RequestsTab.tsx";
import {
  useDiscover,
  useGenres,
  useLibrary,
  usePreferences,
  useProviders,
} from "../tracking/queries.ts";
import { DiscoverHero } from "./DiscoverHero.tsx";
import { DiscoverRails, type RailView } from "./DiscoverRails.tsx";
import type { DiscoverSearch } from "./discoverSearch.ts";
import { KeyHint, useNeedsKey } from "./KeyHint.tsx";
import { SearchInput, SearchResults, useSearchQuery } from "./SearchBox.tsx";
import { TitleGrid } from "./TitleGrid.tsx";

const MyServerTab = lazy(() =>
  import("../myserver/MyServerTab.tsx").then((x) => ({ default: x.MyServerTab })),
);

const THIS_YEAR = new Date().getFullYear();
/** Next year (announced titles) back to 1990. */
const YEARS = Array.from({ length: THIS_YEAR + 1 - 1990 + 1 }, (_, i) => THIS_YEAR + 1 - i);

/** Original languages to filter on: the ones most films and series are made in. */
const LANGUAGES = [
  "en",
  "fr",
  "de",
  "es",
  "it",
  "nl",
  "sv",
  "da",
  "no",
  "ja",
  "ko",
  "zh",
  "hi",
  "tr",
  "pt",
];

/** A language's name in the app's language, e.g. "Korean". */
function languageName(code: string) {
  try {
    return new Intl.DisplayNames([getLocale()], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const SKELETONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

type List = "trending" | "popular" | "upcoming" | "anticipated" | "top_rated";
type Kind = "all" | "movie" | "tv";

/** The grid's settings from the address, or null for the rails. */
function viewOf(s: DiscoverSearch): RailView | null {
  if (!s.list && !s.genre && !s.nid) return null;
  return {
    list: s.list ?? "popular",
    kind: s.kind ?? (s.genre || s.nid ? "movie" : "all"),
    ...(s.where ? { where: s.where } : {}),
    ...(s.genre ? { genre: s.genre } : {}),
    ...(s.nid && s.nname ? { network: { id: s.nid, name: s.nname } } : {}),
    ...(s.year ? { year: s.year } : {}),
    ...(s.rating ? { minRating: s.rating } : {}),
    ...(s.lang ? { lang: s.lang } : {}),
    ...(s.hide ? { hideSeen: true } : {}),
  };
}

function searchOf(v: RailView): DiscoverSearch {
  return {
    list: v.list,
    kind: v.kind,
    ...(v.where ? { where: v.where } : {}),
    ...(v.genre ? { genre: v.genre } : {}),
    ...(v.network ? { nid: v.network.id, nname: v.network.name } : {}),
    ...(v.year ? { year: v.year } : {}),
    ...(v.minRating ? { rating: v.minRating } : {}),
    ...(v.lang ? { lang: v.lang } : {}),
    ...(v.hideSeen ? { hide: 1 as const } : {}),
  };
}

/** What was last chosen on "On my server", until the app is closed. */
let serverChoice: DiscoverSearch = {};

/** Discover: a search field on top, and below it trending, popular and upcoming with filters. */
export function DiscoverPage() {
  const [text, setText] = useState("");
  const query = useSearchQuery(text);
  const navigate = useNavigate();
  // "See all" on a rail opens the grid with that rail's settings; Back returns to the rails. The
  // grid's settings are in the address, so a title opened from it comes back to the same grid.
  const search = useSearch({ strict: false }) as DiscoverSearch;
  const view = viewOf(search);
  const show = (v: RailView, replace = false) =>
    void navigate({ to: "/discover", search: searchOf(v), replace });

  // A tab only shows once there is something in it, so nothing flashes while that is asked.
  const requests = useMyRequests();
  const connected = requests.data?.connected === true;
  // A link to the tab holds while the answer is unknown (the tab has its own loading, offline and
  // error states); without Seerr it is Discover itself.
  const onRequests = search.tab === "requests" && requests.data?.connected !== false;
  const waiting = useWaitingRequests(connected).data?.items.length ?? 0;
  const server = useMyServerState().data;
  const linked = server !== undefined && server !== "none";
  // A link to the tab holds whatever the answer: the tab says what is the matter itself.
  const onServer = search.tab === "server";
  const tab = onRequests ? "requests" : onServer ? "server" : "all";
  const { kind, mood, max } = search;
  useEffect(() => {
    if (!onServer) return;
    serverChoice = {
      ...(kind ? { kind } : {}),
      ...(mood ? { mood } : {}),
      ...(max ? { max } : {}),
    };
  }, [onServer, kind, mood, max]);
  const tabs = [
    { value: "all", label: m.discover_everything(), shown: true },
    { value: "server", label: m.my_server_title(), shown: linked || onServer },
    {
      value: "requests",
      label: m.requests_title(),
      shown: connected || onRequests,
      count: waiting,
      countLabel: m.requests_waiting_count({ count: waiting }),
    },
  ].filter((t) => t.shown);

  const serverTab = (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <MyServerTab />
    </Suspense>
  );
  // All of the server is a screen of its own, with its way back instead of the tabs.
  if (onServer && search.all === 1) return <div className="rise">{serverTab}</div>;

  return (
    <div className="rise flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <h1 className="t-large-title">{m.discover_title()}</h1>
        {tabs.length > 1 && (
          <TabSwitch
            label={m.discover_tabs()}
            value={tab}
            onChange={(next) =>
              void navigate({
                to: "/discover",
                search:
                  next === "server"
                    ? { ...serverChoice, tab: next }
                    : next === "requests"
                      ? { tab: next }
                      : {},
              })
            }
            options={tabs}
          />
        )}
      </div>

      {onRequests ? (
        <RequestsTab />
      ) : onServer ? (
        serverTab
      ) : (
        <>
          <div className="md:hidden">
            <SearchInput value={text} onChange={setText} />
          </div>
          {query !== "" ? (
            <SearchResults query={query} />
          ) : view ? (
            <Browse view={view} onChange={(v) => show(v, true)} />
          ) : (
            <>
              <DiscoverHero />
              <DiscoverRails onSeeAll={(v) => show(v)} />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The lists under the search field: trending, popular and upcoming with their filters. */
function Browse({ view, onChange }: { view: RailView; onChange: (v: RailView) => void }) {
  const { list, kind, genre, network } = view;
  const where = view.where ?? "";
  const year = view.year;
  const minRating = view.minRating;
  // Each change replaces the address (no history step per filter).
  const set = (patch: Partial<RailView>) => {
    const next: RailView = { ...view, ...patch };
    for (const k of Object.keys(patch) as (keyof RailView)[]) {
      if (patch[k] === undefined || patch[k] === "") delete next[k];
    }
    onChange(next);
  };
  const setList = (v: List) => set({ list: v });
  const setKind = (v: Kind) => set({ kind: v });
  const setGenre = (v: number | undefined) => set({ genre: v });
  const setNetwork = (v: RailView["network"]) => set({ network: v });
  const setWhere = (v: string) => set({ where: v });
  const setYear = (v: number | undefined) => set({ year: v });
  const setMinRating = (v: number | undefined) => set({ minRating: v });
  const lang = view.lang;
  const setLang = (v: string | undefined) => set({ lang: v });
  const hideSeen = view.hideSeen === true;
  const library = useLibrary("all");
  const seen = new Set(
    hideSeen
      ? (library.data?.items ?? []).filter((i) => i.status === "watched").map((i) => i.key)
      : [],
  );
  const prefs = usePreferences();
  const country = prefs.data?.country ?? undefined;
  const mine = prefs.data?.services ?? [];
  const providers = useProviders(country);
  const genres = useGenres(kind === "tv" ? "tv" : "movie");

  // "Where to watch": any of my services, or one of them. TMDB's trending list cannot be
  // filtered, so choosing a service moves to Popular.
  const provider = where === "mine" ? mine.join("|") : where;
  const shownList: List =
    (provider || year || minRating || network || lang) && list === "trending" ? "popular" : list;
  const filtersApply = shownList !== "trending" && kind !== "all";
  const needsKey = useNeedsKey("discover");
  const q = useDiscover({
    list: shownList,
    kind,
    ...(filtersApply && genre ? { genre } : {}),
    ...(filtersApply && network ? { network: network.id } : {}),
    ...(provider && country ? { provider, country } : {}),
    ...(year ? { year } : {}),
    ...(minRating ? { minRating } : {}),
    ...(lang ? { language: lang } : {}),
  });
  const items = (q.data?.pages ?? []).flatMap((p) => p.items).filter((i) => !seen.has(i.key));
  const chosen = providers.data?.filter((p) => mine.includes(p.id)) ?? [];

  const desktop = useMedia("(min-width: 768px)");
  const [filtering, setFiltering] = useState(false);
  const listLabels: Record<List, string> = {
    trending: m.discover_trending(),
    popular: m.discover_popular(),
    upcoming: m.discover_upcoming(),
    anticipated: m.rail_anticipated(),
    top_rated: m.rail_top_rated(),
  };
  const listSelect = (
    <PillSelect
      aria-label={m.discover_list()}
      value={shownList}
      onChange={(e) => setList(e.target.value as List)}
    >
      {(Object.keys(listLabels) as List[]).map((l) => (
        <option key={l} value={l}>
          {listLabels[l]}
        </option>
      ))}
    </PillSelect>
  );
  // What narrows the grid, each with a tap to take it off; the network comes from its tile.
  const chips = [
    ...(network
      ? [{ id: "network", label: network.name, onRemove: () => setNetwork(undefined) }]
      : []),
    ...(filtersApply && genre
      ? [
          {
            id: "genre",
            label: genres.data?.find((g) => g.id === genre)?.name ?? m.discover_genre(),
            onRemove: () => setGenre(undefined),
          },
        ]
      : []),
    ...(year ? [{ id: "year", label: String(year), onRemove: () => setYear(undefined) }] : []),
    ...(minRating
      ? [
          {
            id: "rating",
            label: m.discover_rating_from({ rating: minRating }),
            onRemove: () => setMinRating(undefined),
          },
        ]
      : []),
    ...(lang
      ? [{ id: "lang", label: languageName(lang), onRemove: () => setLang(undefined) }]
      : []),
    ...(hideSeen
      ? [
          {
            id: "hide",
            label: m.discover_hide_seen(),
            onRemove: () => set({ hideSeen: undefined }),
          },
        ]
      : []),
    ...(where
      ? [
          {
            id: "where",
            label:
              where === "mine"
                ? m.discover_my_services()
                : (chosen.find((p) => String(p.id) === where)?.name ?? m.discover_where()),
            onRemove: () => setWhere(""),
          },
        ]
      : []),
  ];
  const clearAll = () => onChange({ list: view.list, kind });

  return (
    <>
      <div className="flex flex-col items-start gap-2">
        <BackLink search={{}} label={m.rail_back()}>
          {m.discover_title()}
        </BackLink>
        {/* The menu in the row names the list where there is room for it. */}
        <h2 className={desktop ? "sr-only" : "t-section-title"}>{listLabels[shownList]}</h2>
      </div>
      <FilterRow
        start={
          <KindSwitch
            value={kind}
            onChange={(v) => {
              setKind(v);
              setGenre(undefined);
              setNetwork(undefined);
            }}
          />
        }
        chips={chips}
        onFilters={() => setFiltering(true)}
        onClear={clearAll}
        end={desktop ? listSelect : null}
      />
      {filtering && (
        <FilterSheet
          onClose={() => setFiltering(false)}
          onClear={chips.length ? clearAll : undefined}
          done={m.filters_done()}
        >
          {!desktop && <FilterLine label={m.discover_list()}>{listSelect}</FilterLine>}
          {filtersApply && genres.data && (
            <FilterLine label={m.discover_genre()}>
              <PillSelect
                aria-label={m.discover_genre()}
                value={genre ?? ""}
                onChange={(e) => setGenre(e.target.value ? Number(e.target.value) : undefined)}
                active={genre !== undefined}
              >
                <option value="">{m.discover_any_genre()}</option>
                {genres.data.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </PillSelect>
            </FilterLine>
          )}
          <FilterLine label={m.discover_year()}>
            <PillSelect
              aria-label={m.discover_year()}
              value={year ?? ""}
              onChange={(e) => setYear(e.target.value ? Number(e.target.value) : undefined)}
              active={year !== undefined}
            >
              <option value="">{m.discover_any_year()}</option>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </PillSelect>
          </FilterLine>
          <FilterLine label={m.discover_rating()}>
            <PillSelect
              aria-label={m.discover_rating()}
              value={minRating ?? ""}
              onChange={(e) => setMinRating(e.target.value ? Number(e.target.value) : undefined)}
              active={minRating !== undefined}
            >
              <option value="">{m.discover_any_rating()}</option>
              {[6, 7, 8].map((r) => (
                <option key={r} value={r}>
                  {m.discover_rating_from({ rating: r })}
                </option>
              ))}
            </PillSelect>
          </FilterLine>
          <FilterLine label={m.discover_language()}>
            <PillSelect
              aria-label={m.discover_language()}
              value={lang ?? ""}
              onChange={(e) => setLang(e.target.value || undefined)}
              active={lang !== undefined}
            >
              <option value="">{m.discover_any_language()}</option>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {languageName(l)}
                </option>
              ))}
            </PillSelect>
          </FilterLine>
          <FilterLine label={m.discover_hide_seen()}>
            <Toggle
              label={m.discover_hide_seen()}
              isSelected={hideSeen}
              onChange={(v) => set({ hideSeen: v || undefined })}
            />
          </FilterLine>
          {country && mine.length > 0 ? (
            <FilterLine label={m.discover_where()}>
              <PillSelect
                aria-label={m.discover_where()}
                value={where}
                onChange={(e) => setWhere(e.target.value)}
                active={where !== ""}
              >
                <option value="">{m.discover_anywhere()}</option>
                <option value="mine">{m.discover_my_services()}</option>
                {chosen.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </PillSelect>
            </FilterLine>
          ) : (
            prefs.data && (
              <Link
                to="/profile"
                className="t-label text-accent outline-hidden focus-visible:underline"
              >
                {m.discover_choose_services()}
              </Link>
            )
          )}
        </FilterSheet>
      )}

      {q.isPending && (
        <ul
          aria-label={m.discover_loading()}
          className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-6 xl:grid-cols-7 2xl:grid-cols-9"
        >
          {SKELETONS.map((i) => (
            <li key={i} className="flex flex-col gap-2">
              <Skeleton style={{ aspectRatio: "2 / 3" }} />
              <Skeleton className="h-4 w-3/4" />
            </li>
          ))}
        </ul>
      )}

      {q.isError && (
        <ErrorState
          body={problemCode(q.error) === "tmdb_key_unusable" ? needsKey : m.discover_unreachable()}
          onRetry={() => void q.refetch()}
        />
      )}
      {q.isError && <KeyHint error={q.error} />}

      {q.data && items.length === 0 && (
        <p className="t-body text-ink-muted">{m.discover_empty()}</p>
      )}

      {items.length > 0 && (
        // While another filter loads, the current results stay, dimmed.
        <div
          aria-busy={q.isPlaceholderData}
          className={`transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${q.isPlaceholderData ? "opacity-60" : ""}`}
        >
          <TitleGrid
            items={items}
            loadMore={
              q.hasNextPage ? (
                <div>
                  <Button
                    variant="secondary"
                    onPress={() => void q.fetchNextPage()}
                    isDisabled={q.isFetchingNextPage}
                  >
                    {q.isFetchingNextPage ? m.loading() : m.show_more()}
                  </Button>
                </div>
              ) : null
            }
          />
        </div>
      )}
    </>
  );
}
