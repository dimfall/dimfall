// A grid of title posters with the quick-add chip on each.

import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bookmark, Check, CheckCircle2, Eye, Hourglass, Plus, Server } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { m } from "../../i18n.ts";
import { tick } from "../../platform/index.ts";
import { Poster } from "../../ui/Poster.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useSeasonRequest } from "../requests/SeasonRequest.tsx";
import { askStatus, requestable, useRequest } from "../requests/useRequest.ts";
import { useLibrary } from "../tracking/queries.ts";
import { useStatusChange } from "../tracking/useStatus.ts";
import { askServerLabel, mayHaveServer, useServerLabel } from "./serverLabels.ts";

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
 * changed on its own page. A title added that is not on the server can be requested from the
 * same message, where Seerr is connected.
 */
export function useQuickAdd() {
  const library = useLibrary("all");
  const status = useStatusChange();
  const client = useQueryClient();
  const toast = useToast();
  const askSeasons = useSeasonRequest();
  const { send } = useRequest();
  // What the person just did here, shown before the server's list catches up.
  const [local, setLocal] = useState<Map<string, "want" | null>>(new Map());
  /** Counts the changes per title, so a late answer about an earlier one is dropped. */
  const turns = useRef(new Map<string, number>());
  const mine = new Map((library.data?.items ?? []).map((i) => [i.key, i.status]));
  const statusOf = (key: string) => (local.has(key) ? local.get(key) : (mine.get(key) ?? null));

  const change = (it: GridItem, next: "want" | null) => {
    const before = next === "want" ? null : "want";
    const turn = (turns.current.get(it.key) ?? 0) + 1;
    turns.current.set(it.key, turn);
    // The message leaves once something in it is pressed; focus goes back to where it began.
    const from = document.activeElement;
    const show = (to: "want" | null) => setLocal((cur) => new Map(cur).set(it.key, to));
    show(next);
    status.mutate({ key: it.key, status: next });
    const group = `quick-add:${it.key}`;
    toast.show({
      message:
        next === "want" ? m.grid_added({ title: it.title }) : m.grid_removed({ title: it.title }),
      group,
      actionLabel: m.undo(),
      onAction: () => {
        turns.current.set(it.key, turn + 1);
        show(before);
        status.mutate({ key: it.key, status: before });
      },
    });
    if (next !== "want" || !mayHaveServer(client)) return;
    // A label means it is there or asked for already, also where the poster does not show it.
    const asked = askServerLabel(client, it.key).then((l) =>
      l ? null : askStatus(client, it.key),
    );
    void asked.then((s) => {
      const what = s && requestable(s);
      if (!what || turns.current.get(it.key) !== turn || !toast.isOpen(group)) return;
      const seasons = s.seerr?.seasons;
      if (what === "seasons" && !(askSeasons && seasons)) return;
      toast.offer(group, {
        label: m.server_request(),
        onPress: () => {
          if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
          if (what === "seasons" && seasons) askSeasons?.(it, seasons);
          else void send(it.key);
        },
      });
    });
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
  if (!status || status === "want") return null;
  const watching = status === "watching" || status === "up_to_date";
  const done = status === "completed" || status === "watched";
  const label = done ? m.status_watched() : watching ? m.status_watching() : m.grid_in_my_titles();
  const Icon = watching ? Eye : done ? Check : Bookmark;
  return (
    <span
      title={label}
      className="absolute right-1 bottom-1 inline-flex size-5 items-center justify-center rounded-full bg-poster-scrim text-on-toast"
    >
      <Icon size={12} strokeWidth={2.5} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** The watchlist chip in a poster's corner: a plus, or a bookmark that takes it off again. */
export function QuickChip({
  item: it,
  quick,
  always = false,
}: {
  item: GridItem;
  quick: ReturnType<typeof useQuickAdd>;
  /** Shown without pointing at the poster too. */
  always?: boolean;
}) {
  const s = quick.statusOf(it.key);
  if (s === null) {
    // With a mouse the add appears on hover or focus; on touch it is always there.
    return (
      <span title={m.grid_add_hint()} className={`${spot} ${always ? "" : reveal}`}>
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
    );
  }
  if (s !== "want") return null;
  return (
    <span title={m.grid_remove_hint()} className={spot}>
      <Button
        aria-label={m.grid_remove_label({ title: it.title })}
        onPress={() => quick.change(it, null)}
        className={chip}
      >
        {/* Just added: the bookmark scales in where the plus was. */}
        <Bookmark
          size={20}
          strokeWidth={2.25}
          aria-hidden="true"
          className="icon-in fill-current"
        />
      </Button>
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
  progress,
  serverLabel = true,
}: {
  item: GridItem;
  /** A series I started: the share of episodes seen, on the poster's bottom edge. */
  progress?: number;
  /** Off where everything is on the server anyway. */
  serverLabel?: boolean;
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
    <li data-flip={it.key} className={`group relative flex min-w-0 flex-col gap-2 ${className}`}>
      <Link
        to="/title/$key"
        params={{ key: it.key }}
        onClick={() => onOpen?.(it)}
        className="flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="poster-lift relative block">
          <Poster
            path={it.posterPath}
            title={it.title}
            size="grid"
            lift={false}
            {...(progress === undefined ? {} : { progress })}
          />
          <StatusBadge status={s} />
          {serverLabel && <ServerBadge titleKey={it.key} />}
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
      <QuickChip item={it} quick={quick} />
    </li>
  );
}

/** What a card shows besides its title. */
export type CardProps = Pick<
  Parameters<typeof TitleCard>[0],
  "meta" | "badge" | "progress" | "serverLabel"
>;

/** Posters in a grid with the title below and a quick-add. */
export function TitleGrid({
  items,
  loadMore,
  groupByKind = false,
  onOpen,
  card,
}: {
  items: GridItem[];
  card?: (item: GridItem) => CardProps;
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
          <ul className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9">
            {g.items.map((it) => (
              <TitleCard onOpen={onOpen} key={it.key} item={it} quick={quick} {...card?.(it)} />
            ))}
          </ul>
        </section>
      ))}
      {loadMore}
    </div>
  );
}
