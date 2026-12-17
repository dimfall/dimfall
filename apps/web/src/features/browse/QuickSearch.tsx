// The desktop top bar search with a results panel.
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, History, Search as SearchIcon, X } from "lucide-react";
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { Button as AriaButton, Input, SearchField } from "react-aria-components";
import { problemCode } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { modKeyLabel } from "../../platform/index.ts";
import { imageUrl, initials } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useSearch } from "../tracking/queries.ts";
import { KeyHint, useNeedsKey } from "./KeyHint.tsx";
import { forgetRecentTitles, type RecentTitle, recentTitles, rememberTitle } from "./recent.ts";
import { useSearchQuery } from "./SearchBox.tsx";

const row = `flex min-h-[var(--size-tap)] items-center gap-3 rounded-xl px-2 py-1.5 outline-hidden hover:bg-hover focus-visible:bg-hover focus-visible:outline-2 focus-visible:outline-accent`;

/**
 * The search field in the desktop top bar. Typing shows the first results in a panel under the
 * field, so you stay where you are; Enter or "All results" opens the Search page.
 */
export function QuickSearch({
  inputRef,
  className = "relative hidden w-full max-w-[560px] lg:block",
  autoFocus = false,
  onDone,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  className?: string;
  autoFocus?: boolean;
  /** Called when a result opens or the search is left (the phone's search closes then). */
  onDone?: () => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const query = useSearchQuery(text);
  const needsKey = useNeedsKey("search");
  const search = useSearch(query);
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();
  const first = search.data?.pages[0];
  const items = (first?.items ?? []).slice(0, 6);
  const people = (first?.people ?? []).slice(0, 3);
  // With nothing typed, the panel offers the titles last opened from search on this device.
  const [recent, setRecent] = useState<RecentTitle[]>(() => recentTitles());
  const show = open && (query !== "" || (text === "" && recent.length > 0));

  // A click anywhere else closes the panel; what was typed stays.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const done = () => {
    setOpen(false);
    setText("");
    setRecent(recentTitles());
    onDone?.();
  };
  const opened = (t: RecentTitle) => {
    rememberTitle(t);
    done();
  };
  const seeAll = () => {
    setOpen(false);
    onDone?.();
    void navigate({ to: "/search", search: query ? { q: query } : {} });
  };

  // Arrow keys move from the field through the results and back.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const stops = [
      inputRef.current,
      ...(panel.current?.querySelectorAll<HTMLElement>("a,button") ?? []),
    ].filter((x): x is HTMLElement => !!x);
    if (stops.length < 2) return;
    e.preventDefault();
    const at = stops.indexOf(document.activeElement as HTMLElement);
    const next = (at + (e.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length;
    stops[next]?.focus();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys between the field and its results
    <div
      ref={box}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
      className={className}
    >
      <SearchField
        aria-label={m.search_field_label()}
        value={text}
        onChange={(v) => {
          setText(v);
          setOpen(true);
        }}
        onSubmit={seeAll}
        onClear={() => setOpen(false)}
        className="relative flex items-center"
      >
        <SearchIcon
          size={18}
          aria-hidden="true"
          className="pointer-events-none absolute left-4 text-ink-muted"
        />
        <Input
          ref={inputRef}
          autoFocus={autoFocus}
          aria-expanded={show}
          aria-controls={show ? panelId : undefined}
          onFocus={() => setOpen(true)}
          placeholder={m.search_placeholder()}
          className="field h-12 w-full rounded-full pl-11 pr-20 t-secondary text-ink outline-hidden placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-search-cancel-button]:hidden"
        />
        {text ? (
          <AriaButton
            aria-label={m.search_clear()}
            className="absolute right-0 flex size-[var(--size-tap)] items-center justify-center rounded-full text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={18} aria-hidden="true" />
          </AriaButton>
        ) : (
          <kbd className="pointer-events-none absolute right-3 hidden rounded-md lg:block border border-hairline px-1.5 font-[inherit] t-micro text-ink-muted">
            {modKeyLabel()} K
          </kbd>
        )}
      </SearchField>

      {/* Always mounted, so the count is announced when it changes. */}
      <p role="status" className="sr-only">
        {show && query !== "" && search.data
          ? items.length + people.length === 1
            ? m.quick_search_count_one()
            : m.quick_search_count({ count: items.length + people.length })
          : ""}
      </p>
      {show && (
        <section
          ref={panel}
          id={panelId}
          aria-label={m.quick_search_results()}
          className="quick-search absolute inset-x-0 top-[calc(100%+8px)] z-40 flex max-h-[70dvh] flex-col gap-1 overflow-y-auto rounded-2xl border border-hairline bg-surface-card p-2 shadow-dialog"
        >
          {query === "" && (
            <>
              <div className="flex items-center justify-between px-2 pt-1">
                <h2 className="t-label flex items-center gap-2 text-ink-muted">
                  <History size={16} aria-hidden="true" />
                  {m.search_recent()}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    forgetRecentTitles();
                    setRecent([]);
                    inputRef.current?.focus();
                  }}
                  className="min-h-[var(--size-tap)] rounded-lg px-2 t-meta text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {m.search_recent_clear()}
                </button>
              </div>
              <ul className="flex flex-col">
                {recent.map((it) => {
                  const poster = imageUrl(it.posterPath, "w92");
                  return (
                    <li key={it.key}>
                      <Link
                        to="/title/$key"
                        params={{ key: it.key }}
                        onClick={() => opened(it)}
                        className={row}
                      >
                        {poster ? (
                          <img
                            src={poster}
                            alt=""
                            className="h-[54px] w-9 flex-none rounded-md object-cover"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="flex h-[54px] w-9 flex-none items-center justify-center rounded-md bg-gradient-to-br from-raised-2 to-raised t-micro text-ink"
                          >
                            {initials(it.title)}
                          </span>
                        )}
                        <span className="flex min-w-0 flex-col">
                          <span className="t-label truncate">{it.title}</span>
                          <span className="t-meta text-ink-muted">
                            {[it.year, it.kind === "tv" ? m.kind_series() : m.kind_film()]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {query !== "" && search.isPending && (
            <ul aria-label={m.search_loading()} className="flex flex-col gap-1">
              {[0, 1, 2].map((i) => (
                <li key={i} className="flex items-center gap-3 px-2 py-1.5">
                  <Skeleton className="h-[54px] w-9 rounded-md" />
                  <Skeleton className="h-4 w-1/2" />
                </li>
              ))}
            </ul>
          )}
          {query !== "" && search.isError && (
            <p role="alert" className="px-2 py-3 t-secondary text-ink-muted">
              {problemCode(search.error) === "tmdb_key_unusable"
                ? needsKey
                : m.search_unreachable()}
            </p>
          )}
          {query !== "" && search.isError && (
            <div className="px-2">
              <KeyHint error={search.error} />
            </div>
          )}
          {query !== "" && search.data && items.length === 0 && people.length === 0 && (
            <p className="px-2 py-3 t-secondary text-ink-muted">{m.search_no_results({ query })}</p>
          )}

          {query !== "" && items.length > 0 && (
            <ul className="flex flex-col">
              {items.map((it) => {
                const poster = imageUrl(it.posterPath, "w92");
                return (
                  <li key={it.key}>
                    <Link
                      to="/title/$key"
                      params={{ key: it.key }}
                      onClick={() =>
                        opened({
                          key: it.key,
                          title: it.title,
                          posterPath: it.posterPath ?? null,
                          year: it.year ?? null,
                          kind: it.kind,
                        })
                      }
                      className={row}
                    >
                      {poster ? (
                        <img
                          src={poster}
                          alt=""
                          data-poster
                          data-poster-path={it.posterPath ?? undefined}
                          className="h-[54px] w-9 flex-none rounded-md object-cover"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex h-[54px] w-9 flex-none items-center justify-center rounded-md bg-gradient-to-br from-raised-2 to-raised t-micro text-ink"
                        >
                          {initials(it.title)}
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="t-label truncate">{it.title}</span>
                        <span className="t-meta text-ink-muted">
                          {[it.year, it.kind === "tv" ? m.kind_series() : m.kind_film()]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          {query !== "" && people.length > 0 && (
            <ul
              aria-label={m.search_people()}
              className="flex flex-col border-t border-hairline pt-1"
            >
              {people.map((p) => {
                const photo = imageUrl(p.profilePath, "w92");
                return (
                  <li key={p.id}>
                    <Link
                      to="/person/$id"
                      params={{ id: String(p.id) }}
                      onClick={done}
                      className={row}
                    >
                      {photo ? (
                        <img
                          src={photo}
                          alt=""
                          className="size-9 flex-none rounded-full object-cover"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex size-9 flex-none items-center justify-center rounded-full bg-raised-2 t-label"
                        >
                          {p.name.charAt(0)}
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="t-label truncate">{p.name}</span>
                        {p.knownFor && (
                          <span className="t-meta truncate text-ink-muted">{p.knownFor}</span>
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          {query !== "" && (
            <button
              type="button"
              onClick={seeAll}
              className={`${row} justify-between border-t border-hairline t-label text-accent`}
            >
              {m.quick_search_all({ query })}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          )}
        </section>
      )}
    </div>
  );
}
