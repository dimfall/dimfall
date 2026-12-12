// Discover's rotating banner of trending titles.
import { Link } from "@tanstack/react-router";
import { Check, ChevronLeft, ChevronRight, Pause, Play, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { m } from "../../i18n.ts";
import { prefersReducedMotion } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { backdropSrcSet, imageUrl } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { filmStatusLabels, seriesStatusLabels, useDiscover } from "../tracking/queries.ts";
import { useQuickAdd } from "./TitleGrid.tsx";

const SLIDES = 6;
const EVERY_MS = 7000;
const focus = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";
/** The current slide's dot is a short bar; the others are the same bar squeezed (transform only). */
const dot = (current: boolean) =>
  `block h-1.5 w-4 rounded-full transition-[opacity,transform,scale] duration-[var(--duration-base)] ease-[var(--ease-standard)] ${current ? "bg-accent" : "scale-x-[0.375] bg-ink opacity-40"}`;

/**
 * Discover's banner: what is trending now, one at a time over its wide image, moving on by itself
 * every few seconds. Hovering or focusing it pauses it, the pause button stops it (WCAG 2.2.2), and
 * with reduced motion it never moves on its own; the arrows and dots always work. Slides cross-fade
 * (opacity only). On a phone the words get a smaller title, no overview, and the controls their own
 * row below them, so nothing overlaps.
 */
export function DiscoverHero() {
  const q = useDiscover({ list: "trending", kind: "all" });
  const quick = useQuickAdd();
  const slides = (q.data?.pages[0]?.items ?? []).filter((i) => i.backdropPath).slice(0, SLIDES);
  const [at, setAt] = useState(0);
  // Only the slides shown so far, and the next one, have their image: the rest wait their turn,
  // so the banner costs one wide image at start instead of six.
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([0]));
  useEffect(() => setSeen((s) => (s.has(at) ? s : new Set(s).add(at))), [at]);
  const [paused, setPaused] = useState(false);
  const [stopped, setStopped] = useState(false);
  const still = prefersReducedMotion();
  const count = slides.length;

  useEffect(() => {
    if (count < 2 || paused || stopped || still) return;
    const t = setInterval(() => setAt((i) => (i + 1) % count), EVERY_MS);
    return () => clearInterval(t);
  }, [count, paused, stopped, still]);

  if (q.isPending) return <Skeleton className="min-h-[360px] w-full rounded-2xl lg:h-[380px]" />;
  if (count === 0) return null;
  const go = (n: number) => setAt((n + count) % count);
  const current = slides[at % count];

  return (
    <section
      aria-roledescription="carousel"
      aria-label={m.discover_hero()}
      // While it does not move on by itself, a slide changed by hand is read out.
      aria-live={stopped || still ? "polite" : "off"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="relative isolate flex min-h-[360px] flex-col justify-end overflow-hidden rounded-2xl bg-surface-card lg:h-[380px] lg:min-h-0"
    >
      {slides.map((s, i) =>
        seen.has(i) || i === (at + 1) % count ? (
          <img
            key={s.key}
            src={imageUrl(s.backdropPath, "w1280") ?? ""}
            srcSet={backdropSrcSet(s.backdropPath)}
            sizes="100vw"
            fetchPriority={i === at ? "high" : "low"}
            alt=""
            aria-hidden="true"
            data-backdrop={i === at ? "" : undefined}
            data-backdrop-path={i === at ? (s.backdropPath ?? undefined) : undefined}
            className={`absolute inset-0 -z-10 size-full object-cover transition-opacity duration-[var(--duration-slow)] ease-[var(--ease-standard)] ${i === at ? "opacity-70" : "opacity-0"}`}
          />
        ) : null,
      )}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-gradient-to-t from-ground via-ground/85 to-ground/20 lg:bg-gradient-to-r lg:from-ground lg:via-ground/75 lg:to-transparent"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 -z-10 h-1/2 bg-gradient-to-t from-ground/90 to-transparent"
      />

      {current && (
        <div
          key={current.key}
          className="hero-in flex flex-col gap-3 p-6 pb-3 lg:max-w-[60%] lg:p-10"
        >
          <p className="t-micro uppercase tracking-[0.12em] text-accent">
            {m.discover_hero_eyebrow()}
          </p>
          <Link
            to="/title/$key"
            params={{ key: current.key }}
            className={`t-large-title md:t-display-hero line-clamp-2 rounded-md ${focus}`}
          >
            {current.title}
          </Link>
          <p className="t-meta text-ink-muted">
            {[current.year, current.kind === "tv" ? m.kind_series() : m.kind_film()]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {current.overview && (
            <p className="t-secondary line-clamp-2 hidden max-w-[60ch] text-ink-muted sm:block">
              {current.overview}
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <Link
              to="/title/$key"
              params={{ key: current.key }}
              className={`inline-flex min-h-[var(--size-tap)] items-center rounded-full bg-accent px-6 t-label text-on-accent ${focus} focus-visible:outline-offset-2`}
            >
              {m.discover_hero_open()}
            </Link>
            {quick.statusOf(current.key) === null ? (
              <Button variant="secondary" onPress={() => quick.change(current, "want")}>
                <Plus size={18} aria-hidden="true" />
                {m.discover_hero_want()}
              </Button>
            ) : quick.statusOf(current.key) === "want" ? (
              <Button variant="secondary" onPress={() => quick.change(current, null)}>
                <Check size={18} aria-hidden="true" />
                {m.discover_hero_wanted()}
              </Button>
            ) : (
              // Watched or watching follows from my viewings: nothing to undo here, only to say.
              <span className="inline-flex min-h-[var(--size-tap)] items-center gap-2 px-2 t-label text-ink">
                <Check size={18} aria-hidden="true" />
                {{ ...seriesStatusLabels(), ...filmStatusLabels() }[
                  quick.statusOf(current.key) ?? ""
                ] ?? ""}
              </span>
            )}
          </div>
        </div>
      )}

      {count > 1 && (
        <div className="flex items-center gap-1 px-4 pb-4 lg:absolute lg:bottom-6 lg:right-6 lg:p-0">
          {!still && (
            <button
              type="button"
              aria-label={stopped ? m.discover_hero_play() : m.discover_hero_pause()}
              onClick={() => setStopped((s) => !s)}
              className={`flex size-[var(--size-tap)] items-center justify-center rounded-full bg-ground/60 text-ink backdrop-blur-sm hover:bg-ground/80 ${focus}`}
            >
              {stopped ? (
                <Play key="play" size={16} aria-hidden="true" className="icon-in" />
              ) : (
                <Pause key="pause" size={16} aria-hidden="true" className="icon-in" />
              )}
            </button>
          )}
          <button
            type="button"
            aria-label={m.discover_hero_previous()}
            onClick={() => go(at - 1)}
            className={`flex size-[var(--size-tap)] items-center justify-center rounded-full bg-ground/60 text-ink backdrop-blur-sm hover:bg-ground/80 ${focus}`}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          {/* On a phone the dots only show where you are; the arrows are the targets. */}
          <span aria-hidden="true" className="flex items-center gap-1.5 px-2 sm:hidden">
            {slides.map((s, i) => (
              <span key={s.key} className={dot(i === at)} />
            ))}
          </span>
          {slides.map((s, i) => (
            <button
              key={s.key}
              type="button"
              aria-label={m.discover_hero_go({ n: i + 1, title: s.title })}
              aria-current={i === at}
              onClick={() => go(i)}
              className={`hidden size-[var(--size-tap)] items-center justify-center rounded-full sm:flex ${focus}`}
            >
              <span className={dot(i === at)} />
            </button>
          ))}
          <button
            type="button"
            aria-label={m.discover_hero_next()}
            onClick={() => go(at + 1)}
            className={`flex size-[var(--size-tap)] items-center justify-center rounded-full bg-ground/60 text-ink backdrop-blur-sm hover:bg-ground/80 ${focus}`}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}
