// The title page from a tablet up: the poster and the actions stay in view while the rest scrolls,
// and the seasons are tabs.
import { Check } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button as AriaButton, Tab, TabList, TabPanel, Tabs } from "react-aria-components";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { SHARED_BACKDROP } from "../../ui/sharedPoster.ts";
import type { TitleView } from "../tracking/types.ts";
import { seasonOrder } from "./layout.ts";
import { type EpisodeHandlers, FoldedEpisodes, summary } from "./Seasons.tsx";
import { useBleed } from "./useBleed.ts";

type Season = TitleView["seasons"][number];

/** The picture fades into the page where it ends; the words bring their own dark ground. */
const SCRIM =
  "linear-gradient(to bottom, color-mix(in srgb, var(--c-ground) 15%, transparent) 0, color-mix(in srgb, var(--c-ground) 45%, transparent) 65%, var(--c-ground) 100%)";

export function WideFrame({
  backdrop,
  column,
  words,
  children,
}: {
  backdrop: string | null;
  column: ReactNode;
  /** What is read over the picture: the title and the facts under it. */
  words: ReactNode;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const bleed = useBleed(frame, text, Boolean(backdrop));
  return (
    // --band is the strip of picture above the words: taller where the window has the height.
    <div
      ref={frame}
      className="relative [--band:--spacing(8)] [@media(min-height:880px)]:[--band:--spacing(20)]"
    >
      {backdrop && (
        <div
          data-shared-backdrop
          style={{ viewTransitionName: SHARED_BACKDROP, ...bleed }}
          className="pointer-events-none absolute -inset-x-5 top-0 -z-10 h-[calc(var(--spacing)*105)] overflow-hidden lg:-inset-x-10"
        >
          <FadeImg src={backdrop} alt="" fetchPriority="high" className="size-full object-cover" />
          <div aria-hidden="true" className="absolute inset-0" style={{ background: SCRIM }} />
        </div>
      )}
      <div className="grid grid-cols-[--spacing(55)_minmax(0,1fr)] gap-x-7 lg:gap-x-8 xl:grid-cols-[--spacing(66)_minmax(0,1fr)] 2xl:grid-cols-[--spacing(75)_minmax(0,1fr)] 2xl:gap-x-10">
        {/* Scrolls by itself when the window is lower than what it holds. */}
        <div className="sticky top-20 -m-1 flex max-h-[calc(100dvh-var(--spacing)*24-var(--tabbar-height,0px))] min-w-0 flex-col gap-3 self-start overflow-y-auto p-1 pt-4 lg:max-h-[calc(100dvh-var(--spacing)*24)]">
          {column}
        </div>
        <div className={`flex min-w-0 flex-col gap-4 ${backdrop ? "pt-(--band)" : "pt-4"}`}>
          {/* Narrower than the column on a very wide window, so the picture shows beside the words. */}
          <div ref={text} className="relative flex flex-col gap-4 2xl:max-w-[46rem]">
            {backdrop && <div aria-hidden="true" className="words-veil" />}
            {words}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * The seasons as tabs, one line that scrolls sideways when there are many, with everything else the
 * page has in the last one. It opens on the season the person is in and then stays put.
 */
export function SeasonTabs({
  seasons,
  opening,
  ready,
  more,
  ...panel
}: PanelProps & {
  seasons: Season[];
  /** The season to show before the person picks one. */
  opening: number | null;
  /** The watch state is there, so what is opening will not change for lack of it. */
  ready: boolean;
  /** What the "Cast and more" tab holds. */
  more: ReactNode;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  // Kept from the first time the state is known: marking must not move the tab under the finger.
  const [opened, setOpened] = useState<number | null>(null);
  if (ready && opened === null && opening !== null) setOpened(opening);
  const shown = opened ?? opening;
  const selected = picked ?? (shown === null ? "more" : `season-${shown}`);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = list.current;
    const tab = strip?.querySelector<HTMLElement>(`[data-key="${selected}"]`);
    // Only the strip moves; scrollIntoView would move the page too.
    if (strip && tab) strip.scrollLeft = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
  }, [selected]);
  const tabClass =
    "flex min-h-[var(--size-tap)] flex-none cursor-pointer items-center whitespace-nowrap border-b-2 border-transparent px-1 t-label text-ink-muted outline-hidden transition-[color] duration-[var(--duration-fast)] hover:text-ink data-[focus-visible]:outline-2 data-[focus-visible]:-outline-offset-2 data-[focus-visible]:outline-accent selected:border-accent selected:text-ink";
  const ordered = seasonOrder(seasons);

  return (
    <Tabs
      selectedKey={selected}
      onSelectionChange={(k) => setPicked(String(k))}
      className="title-part flex min-w-0 flex-col gap-2"
    >
      <TabList
        ref={list}
        aria-label={m.title_seasons()}
        className="relative flex gap-5 overflow-x-auto border-b border-hairline [scrollbar-width:thin]"
      >
        {ordered.map((s) => (
          <Tab key={s.number} id={`season-${s.number}`} className={`${tabClass} gap-1.5`}>
            {s.name}
            {s.episodes.length > 0 && s.episodes.every((e) => panel.watched.has(e.id)) && (
              <>
                <Check size={14} aria-hidden="true" className="flex-none" />
                <span className="sr-only">{m.season_finished()}</span>
              </>
            )}
          </Tab>
        ))}
        {/* Stays in sight at the end of the strip however many seasons there are. */}
        <Tab id="more" className={`${tabClass} sticky right-0 z-10 bg-ground pl-3`}>
          {m.title_cast_more()}
        </Tab>
      </TabList>
      {ordered.map((s) => (
        <TabPanel key={s.number} id={`season-${s.number}`} className="fade-in outline-accent">
          {/* Keyed on ready: what folds is decided once the state is known. */}
          <SeasonPanel key={String(ready)} season={s} {...panel} />
        </TabPanel>
      ))}
      <TabPanel id="more" className="fade-in flex flex-col gap-8 pt-2 outline-accent">
        {more}
      </TabPanel>
    </Tabs>
  );
}

interface PanelProps extends EpisodeHandlers {
  watched: Set<number>;
  today: string;
  shield: boolean;
  canMark: boolean;
  seriesId: string;
  onMarkSeason: (season: number) => void;
}

function SeasonPanel({ season, seriesId, onMarkSeason, ...rows }: PanelProps & { season: Season }) {
  const { watched, today, canMark, mine, onOpinion } = rows;
  const aired = season.episodes.filter((e) => e.airDate && e.airDate <= today);
  const seen = season.episodes.filter((e) => watched.has(e.id)).length;

  return (
    <div className="@container flex flex-col">
      <div className="flex min-h-[var(--size-tap)] flex-wrap items-center gap-x-2">
        <p className="t-meta flex-1 text-ink-muted">
          {m.season_watched_count({ seen, total: season.episodes.length })}
        </p>
        <Button
          variant="quiet"
          onPress={() => onOpinion(`season:${seriesId}:${season.number}`, season.name)}
          aria-label={m.season_rate_label({ season: season.name })}
        >
          {summary(mine(`season:${seriesId}:${season.number}`)) || m.opinion_rate()}
        </Button>
        {canMark && aired.length > seen && (
          <Button
            variant="quiet"
            onPress={() => onMarkSeason(season.number)}
            aria-label={m.season_mark_label({ season: season.name })}
          >
            {m.season_mark()}
          </Button>
        )}
      </div>
      <FoldedEpisodes {...rows} season={season} roomStill iconRate />
    </div>
  );
}

/** The overview on a few lines; a tap shows all of it. */
export function Overview({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  return (
    <AriaButton
      aria-expanded={all}
      onPress={() => setAll((a) => !a)}
      className={`t-body max-w-[68ch] rounded-md text-left outline-hidden focus-visible:outline-2 focus-visible:outline-accent ${all ? "" : "line-clamp-2 [@media(min-height:880px)]:line-clamp-3"}`}
    >
      {text}
    </AriaButton>
  );
}
