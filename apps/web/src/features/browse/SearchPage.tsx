import { Link, useNavigate } from "@tanstack/react-router";
import { History } from "lucide-react";
import { useEffect, useState } from "react";
import { m } from "../../i18n.ts";
import { Poster } from "../../ui/Poster.tsx";
import { forgetRecentTitles, type RecentTitle, recentTitles } from "./recent.ts";
import { SearchInput, SearchResults, useSearchQuery } from "./SearchBox.tsx";

/**
 * Search: type a name, or paste a link (a TMDB link opens the title at once). What was typed is
 * in the address, so back from a result lands on the same results; with nothing typed, the titles
 * last opened from search come first.
 */
export function SearchPage({ initialQuery = "" }: { initialQuery?: string }) {
  const [text, setText] = useState(initialQuery);
  const query = useSearchQuery(text);
  const navigate = useNavigate();
  const [recent, setRecent] = useState<RecentTitle[]>(() => recentTitles());

  useEffect(() => {
    if (query === initialQuery) return;
    void navigate({ to: "/search", search: query ? { q: query } : {}, replace: true });
  }, [query, initialQuery, navigate]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="t-large-title">{m.search_title()}</h1>
      <SearchInput value={text} onChange={setText} autoFocus />
      {query === "" && recent.length > 0 && (
        <section aria-label={m.search_recent()} className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="t-section-title flex items-center gap-2">
              <History size={18} aria-hidden="true" className="text-ink-muted" />
              {m.search_recent()}
            </h2>
            <button
              type="button"
              onClick={() => {
                forgetRecentTitles();
                setRecent([]);
              }}
              className="min-h-[var(--size-tap)] rounded-lg px-2 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              {m.search_recent_clear()}
            </button>
          </div>
          <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
            {recent.map((r) => (
              <li key={r.key} className="w-24 flex-none sm:w-28">
                <Link
                  to="/title/$key"
                  params={{ key: r.key }}
                  className="flex flex-col gap-1.5 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <Poster path={r.posterPath} title={r.title} size="grid" />
                  <span className="t-meta line-clamp-2 text-ink">{r.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {query === "" && <p className="t-body max-w-[52ch] text-ink-muted">{m.search_intro()}</p>}
      <SearchResults query={query} />
    </div>
  );
}
