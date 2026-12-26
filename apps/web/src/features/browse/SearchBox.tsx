// The search field and the debounced query it feeds.
import { parseShare } from "@dimfall/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { Search as SearchIcon, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button as AriaButton, Input, SearchField } from "react-aria-components";
import { problemCode } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useSearch } from "../tracking/queries.ts";
import { KeyHint, useNeedsKey } from "./KeyHint.tsx";
import { rememberTitle } from "./recent.ts";
import { TitleGrid } from "./TitleGrid.tsx";

/** The value, updated only after it has stayed the same for `ms`. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * What to search for, from what the person typed: a TMDB link opens the title at once, other links
 * become a search for the title they name (an IMDb link has no name to search for).
 */
export function useSearchQuery(text: string) {
  const typed = useDebounced(text.trim());
  const navigate = useNavigate();
  const shared = /^https?:\/\//i.test(text.trim()) ? parseShare({ url: text.trim() }) : null;
  useEffect(() => {
    if (shared?.type === "title") {
      void navigate({ to: "/title/$key", params: { key: shared.key } });
    }
  }, [shared, navigate]);
  return shared ? (shared.type === "search" ? shared.query : "") : typed;
}

/** The search field: used on the Search page and at the top of Discover. */
export function SearchInput({
  value,
  onChange,
  autoFocus = false,
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <SearchField
      aria-label={m.search_field_label()}
      value={value}
      onChange={onChange}
      autoFocus={autoFocus}
      className="relative flex max-w-[640px] items-center"
    >
      <SearchIcon
        size={20}
        aria-hidden="true"
        className="pointer-events-none absolute left-4 text-ink-muted"
      />
      <Input
        placeholder={m.search_placeholder()}
        className="field min-h-12 w-full rounded-full pl-12 pr-12 t-body outline-hidden placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <AriaButton
          aria-label={m.search_clear()}
          className="absolute right-1 flex size-[var(--size-tap)] items-center justify-center rounded-full text-ink-muted outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={20} aria-hidden="true" />
        </AriaButton>
      )}
    </SearchField>
  );
}

/** Results for a query: loading, error, empty and the grouped grid. */
export function SearchResults({ query }: { query: string }) {
  const needsKey = useNeedsKey("search");
  const search = useSearch(query);
  const items = (search.data?.pages ?? []).flatMap((p) => p.items);
  // People come with the first page only.
  const people = (search.data?.pages[0]?.people ?? []).slice(0, 8);
  return (
    <>
      {search.isPending && query !== "" && (
        <ul
          aria-label={m.search_loading()}
          className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-6 xl:grid-cols-7 2xl:grid-cols-9"
        >
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <li key={i} className="flex flex-col gap-2">
              <Skeleton style={{ aspectRatio: "2 / 3" }} />
              <Skeleton className="h-4 w-3/4" />
            </li>
          ))}
        </ul>
      )}

      {search.isError && (
        <div role="alert" className="flex flex-col items-start gap-3">
          <p className="t-body text-ink-muted">
            {problemCode(search.error) === "tmdb_key_unusable" ? needsKey : m.search_unreachable()}
          </p>
          <Button variant="secondary" onPress={() => void search.refetch()}>
            {m.try_again()}
          </Button>
          <KeyHint error={search.error} />
        </div>
      )}

      {search.data && items.length === 0 && people.length === 0 && (
        <p className="t-body text-ink-muted">{m.search_no_results({ query })}</p>
      )}

      {people.length > 0 && (
        <section aria-label={m.search_people()} className="flex flex-col gap-3">
          <h2 className="t-section-title">{m.search_people()}</h2>
          <ul className="flex flex-wrap gap-3">
            {people.map((p) => {
              const photo = imageUrl(p.profilePath, "w185");
              return (
                <li key={p.id}>
                  <Link
                    to="/person/$id"
                    params={{ id: String(p.id) }}
                    className="flex min-h-[var(--size-tap)] items-center gap-3 rounded-full bg-raised py-1 pl-1 pr-4 outline-hidden hover:bg-raised-2 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {photo ? (
                      <img src={photo} alt="" className="size-10 rounded-full object-cover" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="flex size-10 items-center justify-center rounded-full bg-raised-2 t-label"
                      >
                        {p.name.charAt(0)}
                      </span>
                    )}
                    <span className="flex flex-col">
                      <span className="t-label">{p.name}</span>
                      {p.knownFor && <span className="t-micro text-ink-muted">{p.knownFor}</span>}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {items.length > 0 && (
        <TitleGrid
          groupByKind
          items={items}
          onOpen={(it) =>
            rememberTitle({
              key: it.key,
              title: it.title,
              posterPath: it.posterPath,
              year: it.year,
              kind: it.kind,
            })
          }
          loadMore={
            search.hasNextPage ? (
              <div>
                <Button
                  variant="secondary"
                  onPress={() => void search.fetchNextPage()}
                  isDisabled={search.isFetchingNextPage}
                >
                  {search.isFetchingNextPage ? m.loading() : m.show_more()}
                </Button>
              </div>
            ) : null
          }
        />
      )}
    </>
  );
}
