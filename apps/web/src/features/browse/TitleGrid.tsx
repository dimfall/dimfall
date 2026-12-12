// A grid of title posters with the quick-add chip on each.
import { Link } from "@tanstack/react-router";
import { Check, CheckCircle2, Eye, Hourglass, Plus, Server } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "react-aria-components";
import { m } from "../../i18n.ts";
import { tick } from "../../platform/index.ts";
import { Poster } from "../../ui/Poster.tsx";
import { useLibrary } from "../tracking/queries.ts";
import { useStatusChange } from "../tracking/useStatus.ts";
import { useServerLabel } from "./serverLabels.ts";

/** One poster in a grid. */
export interface GridItem {
  key: string;
  kind: "movie" | "tv";
  title: string;
  year: number | null;
  posterPath: string | null;
}

/** Where the chip sits; its wrapper carries the tooltip, which React Aria buttons do not pass on. */
const spot = "absolute right-1 top-1";
const chip =
  "flex size-[var(--size-tap)] items-center justify-center rounded-full bg-toast text-on-toast outline-hidden transition-transform duration-[var(--duration-instant)] pressed:scale-90 focus-visible:outline-2 focus-visible:outline-accent";

const reveal =
  "transition-opacity duration-[var(--duration-fast)] [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";

/**
 * The quick-add shared by the grid and the rails. One tap puts a title on "want to watch"; one tap
 * more takes it off again, with Undo. A title you are already watching shows a check and is
 * changed on its own page.
 */
export function useQuickAdd() {
  const library = useLibrary("all");
  const status = useStatusChange();
  // What the person just did here, shown before the server's list catches up.
  const [local, setLocal] = useState<Map<string, "want" | null>>(new Map());
  const mine = new Map((library.data?.items ?? []).map((i) => [i.key, i.status]));
  const statusOf = (key: string) => (local.has(key) ? local.get(key) : (mine.get(key) ?? null));

  const change = (it: GridItem, next: "want" | null) => {
    setLocal((cur) => new Map(cur).set(it.key, next));
    status.set(
      { key: it.key, status: next },
      next === "want" ? null : "want",
      next === "want" ? m.grid_added({ title: it.title }) : m.grid_removed({ title: it.title }),
    );
  };
  return { statusOf, change };
}

const LABELS = {
  available: {
    icon: CheckCircle2,
    text: () => m.label_on_server(),
    tone: "bg-accent text-on-accent",
  },
  partial: { icon: Server, text: () => m.label_partly(), tone: "bg-toast text-on-toast" },
  requested: { icon: Hourglass, text: () => m.label_requested(), tone: "bg-toast text-on-toast" },
} as const;

/** "On server", "Partly" or "Requested" on the poster's bottom edge, when a server knows it. */
function ServerBadge({ titleKey }: { titleKey: string }) {
  const label = useServerLabel(titleKey);
  if (!label) return null;
  const l = LABELS[label];
  return (
    <span
      className={`absolute bottom-1 left-1 inline-flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded-full px-2 py-0.5 t-meta motion-safe:animate-[scrim-in_var(--duration-fast)_var(--ease-enter)] ${l.tone}`}
    >
      <l.icon size={12} strokeWidth={2.25} aria-hidden="true" className="flex-none" />
      <span className="truncate">{l.text()}</span>
    </span>
  );
}

/**
 * Watching (an eye) or watched (a check) in the poster's corner, for what is already in my titles.
 * An icon, not a word: a word is cut off on a small poster.
 */
function StatusBadge({ status }: { status: string | null | undefined }) {
  const watching = status === "watching" || status === "up_to_date";
  const done = status === "completed" || status === "watched";
  if (!watching && !done) return null;
  const label = done ? m.status_watched() : m.status_watching();
  const Icon = done ? Check : Eye;
  return (
    <span
      title={label}
      className={`absolute top-1.5 left-1.5 inline-flex size-6 items-center justify-center rounded-full shadow-sm ${done ? "bg-accent text-on-accent" : "bg-toast text-on-toast"}`}
    >
      <Icon size={14} strokeWidth={2.5} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** A poster with its title, year and the quick-add chip. */
export function TitleCard({
  item: it,
  quick,
  className = "",
  meta,
  badge,
  onOpen,
}: {
  item: GridItem;
  quick: ReturnType<typeof useQuickAdd>;
  className?: string;
  /** The line under the title; the year and kind when not given. */
  meta?: string;
  /** Something extra on the poster's bottom edge, e.g. "Seen" on a filmography. */
  badge?: ReactNode;
  /** Called when the card is opened (search remembers it). */
  onOpen?: (item: GridItem) => void;
}) {
  const s = quick.statusOf(it.key);
  return (
    <li className={`group relative flex min-w-0 flex-col gap-2 ${className}`}>
      <Link
        to="/title/$key"
        params={{ key: it.key }}
        onClick={() => onOpen?.(it)}
        className="flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="poster-lift relative block">
          <Poster path={it.posterPath} title={it.title} size="grid" lift={false} />
          <StatusBadge status={s} />
          <ServerBadge titleKey={it.key} />
          {badge}
        </span>
        <span className="t-row-title line-clamp-2">{it.title}</span>
        <span className="t-meta -mt-1 line-clamp-2 text-ink-muted">
          {meta ??
            [it.year, it.kind === "tv" ? m.kind_series() : m.kind_film()]
              .filter(Boolean)
              .join(" · ")}
        </span>
      </Link>
      {s === null ? (
        // With a mouse the add appears on hover or focus; on touch it is always there.
        <span title={m.grid_add_hint()} className={`${spot} ${reveal}`}>
          <Button
            aria-label={m.grid_add_label({ title: it.title })}
            onPress={() => {
              tick();
              quick.change(it, "want");
            }}
            className={chip}
          >
            <Plus size={20} strokeWidth={2.25} aria-hidden="true" />
          </Button>
        </span>
      ) : s === "want" ? (
        <span title={m.grid_remove_hint()} className={spot}>
          <Button
            aria-label={m.grid_remove_label({ title: it.title })}
            onPress={() => quick.change(it, null)}
            className={chip}
          >
            {/* Just added: the check scales in where the plus was. */}
            <Check size={20} strokeWidth={2.5} aria-hidden="true" className="icon-in" />
          </Button>
        </span>
      ) : (
        <span title={m.grid_in_my_titles()} className={spot}>
          <span role="img" aria-label={m.grid_in_my_titles()} className={chip}>
            <Check size={20} strokeWidth={2.5} aria-hidden="true" />
          </span>
        </span>
      )}
    </li>
  );
}

/** Posters in a grid with the title below and a quick-add. */
export function TitleGrid({
  items,
  loadMore,
  groupByKind = false,
  onOpen,
}: {
  items: GridItem[];
  loadMore?: React.ReactNode;
  /** Series and films under their own headings (search results). */
  groupByKind?: boolean;
  onOpen?: (item: GridItem) => void;
}) {
  const quick = useQuickAdd();

  const groups = groupByKind
    ? [
        { id: "tv", label: m.kind_series(), items: items.filter((i) => i.kind === "tv") },
        { id: "movie", label: m.kind_films(), items: items.filter((i) => i.kind === "movie") },
      ].filter((g) => g.items.length)
    : [{ id: "all", label: "", items }];

  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => (
        <section key={g.id} aria-label={g.label || undefined} className="flex flex-col gap-3">
          {g.label && <h2 className="t-section-title">{g.label}</h2>}
          <ul className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9">
            {g.items.map((it) => (
              <TitleCard onOpen={onOpen} key={it.key} item={it} quick={quick} />
            ))}
          </ul>
        </section>
      ))}
      {loadMore}
    </div>
  );
}
