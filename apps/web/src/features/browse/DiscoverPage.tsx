// The Discover screen: rails, filters, genre and network tiles, and the grid behind "See all".
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { Button as AriaButton, ToggleButton } from "react-aria-components";
import { problemCode } from "../../app/api.ts";
import type { DiscoverSearch } from "../../app/router.tsx";
import { getLocale, m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import {
  useDiscover,
  useGenres,
  useLibrary,
  usePreferences,
  useProviders,
} from "../tracking/queries.ts";
import { DiscoverHero } from "./DiscoverHero.tsx";
import { DiscoverRails, type RailView } from "./DiscoverRails.tsx";
import { KeyHint, useNeedsKey } from "./KeyHint.tsx";
import { SearchInput, SearchResults, useSearchQuery } from "./SearchBox.tsx";
import { TitleGrid } from "./TitleGrid.tsx";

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

/** Discover: a search field on top, and below it trending, popular and upcoming with filters. */
export function DiscoverPage() {
  const [text, setText] = useState("");
  const query = useSearchQuery(text);
  const navigate = useNavigate();
  // "See all" on a rail opens the grid with that rail's settings; Back returns to the rails. The
  // grid's settings are in the address, so a title opened from it comes back to the same grid.
  const view = viewOf(useSearch({ strict: false }) as DiscoverSearch);
  const show = (v: RailView | null, replace = false) =>
    void navigate({ to: "/discover", search: v ? searchOf(v) : {}, replace });

  return (
    <div className="rise flex flex-col gap-8">
      <h1 className="t-large-title">{m.discover_title()}</h1>
      <div className="lg:hidden">
        <SearchInput value={text} onChange={setText} />
      </div>

      {query !== "" ? (
        <SearchResults query={query} />
      ) : view ? (
        <Browse view={view} onChange={(v) => show(v, true)} onBack={() => show(null)} />
      ) : (
        <>
          <DiscoverHero />
          <DiscoverRails onSeeAll={(v) => show(v)} />
        </>
      )}
    </div>
  );
}

/** The lists under the search field: trending, popular and upcoming with their filters. */
function Browse({
  view,
  onChange,
  onBack,
}: {
  view: RailView;
  onChange: (v: RailView) => void;
  onBack: () => void;
}) {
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

  return (
    <>
      <div>
        <Button variant="quiet" onPress={onBack} className="-ml-4">
          {m.rail_back()}
        </Button>
      </div>
      <div className="flex flex-col gap-3">
        <Segmented
          label={m.discover_list()}
          value={shownList}
          onChange={setList}
          options={[
            { value: "trending", label: m.discover_trending() },
            { value: "popular", label: m.discover_popular() },
            { value: "upcoming", label: m.discover_upcoming() },
            { value: "anticipated", label: m.rail_anticipated() },
            { value: "top_rated", label: m.rail_top_rated() },
          ]}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label={m.kind_type()}
            value={kind}
            onChange={(v) => {
              setKind(v);
              setGenre(undefined);
              setNetwork(undefined);
            }}
            options={[
              { value: "all", label: m.kind_all() },
              { value: "tv", label: m.kind_series() },
              { value: "movie", label: m.kind_films() },
            ]}
          />
          {network && (
            // The network or studio from its tile; a tap shows everything again.
            <AriaButton
              aria-label={m.discover_clear_network({ name: network.name })}
              onPress={() => setNetwork(undefined)}
              className="inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full border border-accent bg-raised px-4 t-label text-accent outline-hidden transition-transform duration-[var(--duration-instant)] pressed:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {network.name}
              <X size={16} aria-hidden="true" />
            </AriaButton>
          )}
          {filtersApply && genres.data && (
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
          )}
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
          <ToggleButton
            isSelected={hideSeen}
            onChange={(v) => set({ hideSeen: v || undefined })}
            className="flex min-h-[var(--size-tap)] items-center gap-1.5 rounded-full border border-transparent bg-raised px-4 t-label text-ink outline-hidden hover:border-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent selected:border-ink-muted selected:bg-raised-2 selected:text-ink"
          >
            {({ isSelected }) => (
              <>
                {isSelected && <Check size={16} strokeWidth={2.5} aria-hidden="true" />}
                {m.discover_hide_seen()}
              </>
            )}
          </ToggleButton>
          {country && mine.length > 0 ? (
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
        </div>
      </div>

      {q.isPending && (
        <ul
          aria-label={m.discover_loading()}
          className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6 lg:gap-6 xl:grid-cols-7 2xl:grid-cols-9"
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
