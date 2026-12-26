// A horizontal rail of title posters.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { m } from "../../i18n.ts";
import { prefersReducedMotion } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { useRailChange } from "../../ui/railChange.ts";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { type CardProps, type GridItem, TitleCard, useQuickAdd } from "./TitleGrid.tsx";

const SKELETONS = [0, 1, 2, 3, 4, 5, 6, 7];
/** A rail card is a little wider than the small poster of the lists. */
const CARD = "w-[calc(var(--size-poster-rail)*1.35)] flex-none snap-start";

/**
 * A titled row of posters that scrolls sideways, with the quick-add on every card (Discover, the
 * title page). Arrows page through it on desktop; touch and trackpads just scroll.
 */
export function TitleRail({
  title,
  items,
  pending = false,
  action,
  note,
  card,
}: {
  card?: (item: GridItem) => CardProps;
  title: string;
  items: GridItem[];
  pending?: boolean;
  /** Next to the arrows, e.g. "See all". */
  action?: ReactNode;
  /** A line under the heading, e.g. "3 of 8 seen". */
  note?: ReactNode;
}) {
  const quick = useQuickAdd();
  const scroller = useRef<HTMLUListElement>(null);
  const change = useRailChange(items, scroller);
  const page = (dir: 1 | -1) => {
    const el = scroller.current;
    if (el)
      el.scrollBy({
        left: dir * el.clientWidth * 0.8,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
  };

  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h2 className="t-section-title line-clamp-2" title={title}>
            {title}
          </h2>
          {note && <p className="t-meta text-ink-muted">{note}</p>}
        </div>
        {/* "See all" keeps to one line; the title truncates (full text in its tooltip). */}
        <div className="flex flex-none items-center gap-1 whitespace-nowrap">
          {action}
          <Button
            variant="quiet"
            aria-label={m.rail_previous({ title })}
            onPress={() => page(-1)}
            className="px-3 max-lg:hidden pointer-coarse:hidden"
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </Button>
          <Button
            variant="quiet"
            aria-label={m.rail_next({ title })}
            onPress={() => page(1)}
            className="px-3 max-lg:hidden pointer-coarse:hidden"
          >
            <ChevronRight size={20} aria-hidden="true" />
          </Button>
        </div>
      </div>
      <ul
        ref={scroller}
        {...change.hold}
        className="-mx-5 -mt-2 -mb-1 flex snap-x scroll-pl-5 gap-3 overflow-x-auto px-5 pt-2 pb-3 [scrollbar-width:none] lg:-mx-1 lg:scroll-pl-1 lg:px-1 [&::-webkit-scrollbar]:hidden"
      >
        {pending
          ? SKELETONS.map((i) => (
              <li key={i} aria-hidden="true" className={`flex flex-col gap-2 ${CARD}`}>
                <Skeleton style={{ aspectRatio: "2 / 3" }} />
                <Skeleton className="h-4 w-3/4" />
              </li>
            ))
          : change.shown.map((it) => (
              <TitleCard
                key={it.key}
                item={it}
                quick={quick}
                className={`${CARD} ${change.leaving(it.key) ? "pointer-events-none opacity-0 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-exit)]" : ""}`}
                {...card?.(it)}
              />
            ))}
      </ul>
    </section>
  );
}
