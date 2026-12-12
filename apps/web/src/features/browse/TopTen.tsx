// Discover's top ten of the week, with ranks in large numerals.
import { Link } from "@tanstack/react-router";
import { m } from "../../i18n.ts";
import { Poster } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useDiscover } from "../tracking/queries.ts";

const SKELETONS = [0, 1, 2, 3, 4];

/**
 * The ten series trending this week, each poster leaning on its rank in large outlined numerals
 * (the Netflix and Apple TV pattern): a change of rhythm between the rails.
 */
export function TopTen() {
  const q = useDiscover({ list: "trending", kind: "tv" });
  const items = (q.data?.pages[0]?.items ?? []).slice(0, 10);
  if (q.isError || (q.data && items.length === 0)) return null;
  return (
    <section aria-label={m.rail_top_ten()} className="flex flex-col gap-3">
      <h2 className="t-section-title">{m.rail_top_ten()}</h2>
      <ol className="-mx-5 -mt-1 -mb-1 flex gap-1 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
        {q.isPending
          ? SKELETONS.map((i) => (
              <li key={i} className="flex flex-none items-end gap-1">
                <span className="w-16" />
                <Skeleton className="aspect-[2/3] w-[var(--size-poster-rail)] rounded-md" />
              </li>
            ))
          : items.map((it, i) => (
              <li key={it.key} className="flex-none">
                <Link
                  to="/title/$key"
                  params={{ key: it.key }}
                  aria-label={m.rail_top_ten_item({ rank: i + 1, title: it.title })}
                  className="group flex items-end rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {/* The rank: an outlined numeral, drawn as SVG so it scales with its box. */}
                  <svg
                    viewBox={i === 9 ? "0 0 120 100" : "0 0 64 100"}
                    aria-hidden="true"
                    className={`-mr-3 h-28 flex-none ${i === 9 ? "w-[6.5rem]" : "w-16"}`}
                  >
                    <text
                      x="100%"
                      y={96}
                      textAnchor="end"
                      fontSize={112}
                      strokeWidth={2.5}
                      className="fill-ground stroke-ink-muted font-[family-name:var(--font-display)] font-extrabold"
                      style={{ paintOrder: "stroke" }}
                    >
                      {i + 1}
                    </text>
                  </svg>
                  <span className="poster-lift relative block">
                    <Poster path={it.posterPath} title={it.title} lift={false} />
                  </span>
                </Link>
              </li>
            ))}
      </ol>
    </section>
  );
}
