import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { m } from "../../i18n.ts";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { MarkButton } from "../../ui/MarkButton.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useCollection, useLibrary } from "../tracking/queries.ts";
import { useMark } from "../tracking/useMark.tsx";

/**
 * A film series: its films in release order, how many I have seen as a bar, and each
 * one marked watched in one tap. Reached from the franchise row on a film's page.
 */
export function CollectionPage({ id }: { id: number }) {
  const q = useCollection(id);
  const library = useLibrary("all");
  const { mark } = useMark();
  // Films marked here, until the library knows.
  const [marked, setMarked] = useState<Set<string>>(new Set());

  if (q.isPending) {
    return (
      <div role="status" aria-label={m.collection_loading()} className="flex flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (q.isError) {
    return <ErrorState body={m.discover_unreachable()} onRetry={() => void q.refetch()} />;
  }
  if (!q.data || q.data.parts.length === 0) {
    return (
      <EmptyState
        title={m.collection_empty()}
        body={m.not_found_body()}
        action={{ to: "/discover", label: m.library_find() }}
      />
    );
  }
  const c = q.data;
  const seen = new Set(
    (library.data?.items ?? []).filter((i) => i.status === "watched").map((i) => i.key),
  );
  const isSeen = (key: string) => seen.has(key) || marked.has(key);
  const count = c.parts.filter((p) => isSeen(p.key)).length;
  const progress = count / c.parts.length;

  return (
    <article className="rise flex flex-col gap-8">
      <header className="flex max-w-[68ch] flex-col gap-3">
        <h1 className="t-large-title">{c.name}</h1>
        {c.overview && <p className="t-body text-ink-muted">{c.overview}</p>}
        <div className="flex max-w-sm items-center gap-3">
          <span
            role="img"
            aria-label={m.franchise_seen({ seen: count, total: c.parts.length })}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-track"
          >
            <span
              className="block h-full origin-left bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
              style={{ transform: `scaleX(${progress})` }}
            />
          </span>
          <span aria-hidden="true" className="t-meta flex-none text-ink-muted">
            {m.franchise_seen({ seen: count, total: c.parts.length })}
          </span>
        </div>
      </header>

      <ol className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
        {c.parts.map((p, i) => (
          <li key={p.key} className="relative flex min-w-0 flex-col gap-2">
            <Link
              to="/title/$key"
              params={{ key: p.key }}
              className="flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Poster path={p.posterPath} title={p.title} size="grid" />
              <span className="flex flex-col">
                <span className="t-row-title line-clamp-2">{p.title}</span>
                <span className="t-meta text-ink-muted">
                  {[m.collection_part({ n: i + 1 }), p.year].filter(Boolean).join(" · ")}
                </span>
              </span>
            </Link>
            <span className="absolute top-1 right-1">
              <MarkButton
                size="md"
                done={isSeen(p.key)}
                isDisabled={isSeen(p.key)}
                label={m.title_mark_film_label({ title: p.title })}
                onPress={() => {
                  setMarked((cur) => new Set(cur).add(p.key));
                  mark({
                    titleKey: p.key,
                    items: [
                      { episodeId: null, watchedAt: new Date().toISOString(), precision: "exact" },
                    ],
                    message: m.title_marked_film({ title: p.title }),
                    onUndo: () =>
                      setMarked((cur) => {
                        const next = new Set(cur);
                        next.delete(p.key);
                        return next;
                      }),
                  });
                }}
              />
            </span>
          </li>
        ))}
      </ol>
    </article>
  );
}
