// The year in review and month recap as story cards.
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Film, Link2, Pause, Play, Share2, User, X } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { m } from "../../i18n.ts";
import { prefersReducedMotion, shareImage } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { useCountUp } from "../../ui/easing.ts";
import { spring } from "../../ui/motion-tokens.ts";
import { imageUrl } from "../../ui/Poster.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { runSpring } from "../../ui/spring.ts";
import { useToast } from "../../ui/Toast.tsx";
import { PublicLink } from "../public/PublicLink.tsx";
import { useGenres } from "../tracking/queries.ts";
import { BarChart, RankBars } from "./charts.tsx";
import { useStats } from "./StatsPage.tsx";
import { isMonth, periodLabel, type StoryCard, storyCards } from "./story.ts";

const focus = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";
/** As wide as fits: the whole 9:16 card and its controls stay on screen, at most 420px. */
const FIT = "min(100%, 420px, calc((100dvh - 220px) * 9 / 16))";
/** How long a card stays before the next one comes (reading time, not a motion duration). */
const DWELL_MS = 6000;
/** A pointer held longer than this pauses the cards instead of tapping. */
const HOLD_MS = 300;
/** A horizontal move this far is a swipe. */
const SWIPE_PX = 48;
const STARS = ["½", "1", "1½", "2", "2½", "3", "3½", "4", "4½", "5"];

/** The headline; a number in it counts up as the card arrives (the final text is what is read). */
/** A `still` headline (the card that is leaving) shows its final number and does not move. */
function Headline({ card, still = false }: { card: StoryCard; still?: boolean }) {
  const n = useCountUp(card.count?.to ?? 0, card.count !== undefined && !still);
  const el = useRef<HTMLHeadingElement>(null);
  const big = card.count !== undefined;
  // The big number springs up into place (spring.gentle); with reduced motion it just fades in.
  useEffect(() => {
    const node = el.current;
    if (!big || still || !node || prefersReducedMotion()) return;
    const sp = runSpring({
      from: 24,
      to: 0,
      config: spring.gentle,
      onUpdate: (y) => {
        node.style.transform = y ? `translateY(${y}px)` : "";
      },
    });
    return () => sp.stop();
  }, [big, still]);
  if (!card.count) return <h2 className="t-large-title text-balance">{card.headline}</h2>;
  return (
    <h2 ref={el} className="t-display-hero text-balance">
      <span aria-hidden="true">{card.count.render(n)}</span>
      <span className="sr-only">{card.headline}</span>
    </h2>
  );
}

/** Where artwork comes from: our image cache, or through a public link on a public page. */
export type ImageSource = (path: string | null, size: "w185" | "w342") => string | null;

function Art({ src, title }: { src: string | null; title: string }) {
  return (
    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-md bg-raised-2 shadow-poster">
      {src ? (
        <img src={src} alt={title} className="size-full object-cover" />
      ) : (
        <div
          className="flex size-full items-center justify-center text-ink-muted"
          role="img"
          aria-label={title}
        >
          <Film size={28} strokeWidth={1.5} aria-hidden="true" />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 rounded-md shadow-[inset_0_0_0_1px_var(--c-poster-edge)]" />
    </div>
  );
}

/** One card on screen: the words, then the artwork, then the lines (the same model as the image). */
function CardView({
  card,
  img,
  roomy = false,
  still = false,
}: {
  card: StoryCard;
  img: ImageSource;
  /** Full screen: room for the buttons above and below. */
  roomy?: boolean;
  /** The copy that is leaving: final values, no entrance of its own. */
  still?: boolean;
}) {
  const backdrop = card.backdrop ? img(card.backdrop, "w342") : null;
  return (
    <div
      className={`relative isolate flex h-full flex-col gap-5 px-6 ${roomy ? "pb-28 pt-16" : "pb-10 pt-12"}`}
    >
      {backdrop && (
        <>
          <img
            src={backdrop}
            alt=""
            aria-hidden="true"
            className={`${still ? "" : "story-backdrop "}absolute inset-0 -z-20 size-full scale-125 object-cover opacity-45 blur-2xl`}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-gradient-to-b from-surface-card/85 via-surface-card/70 to-surface-card"
          />
        </>
      )}
      <div className="flex flex-col gap-2">
        <p className="t-label uppercase tracking-wide text-accent">{card.eyebrow}</p>
        <Headline card={card} still={still} />
      </div>
      <div
        className={`${still ? "" : "story-art "}flex min-h-0 flex-1 items-center justify-center`}
      >
        {card.posters.length === 1 && card.posters[0] && (
          // Sized by the room left, so a short screen shrinks the poster instead of cutting it.
          <div className="aspect-[2/3] h-full max-h-full max-w-[62%]">
            <Art src={img(card.posters[0].path, "w342")} title={card.posters[0].title} />
          </div>
        )}
        {card.posters.length > 1 && (
          <div className="flex w-full items-end justify-center gap-3">
            {card.posters.map((p, i) => (
              <div key={p.title} className={`w-[30%] ${i === 1 ? "-translate-y-4" : ""}`}>
                <Art src={img(p.path, "w342")} title={p.title} />
              </div>
            ))}
          </div>
        )}
        {card.faces.length > 0 && (
          <ul className="flex flex-wrap justify-center gap-3">
            {card.faces.map((f) => {
              const src = img(f.path, "w185");
              return (
                <li
                  key={f.name}
                  className="flex size-20 items-center justify-center overflow-hidden rounded-full bg-raised text-ink-muted"
                >
                  {src ? (
                    <img src={src} alt={f.name} className="size-full object-cover" />
                  ) : (
                    <User size={28} aria-label={f.name} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {card.bars.length > 0 && (
          <div className="w-full">
            <BarChart
              data={card.bars.map((value, i) => ({
                id: `r${i}`,
                label: STARS[i] ?? "",
                value,
              }))}
              caption={m.stats_ratings_alt()}
              format={(count) => m.stats_ratings_count({ count })}
              animate={!still}
              height={150}
            />
          </div>
        )}
        {card.ranks && card.ranks.length > 0 && (
          <div className="w-full">
            <RankBars items={card.ranks} animate={!still} />
          </div>
        )}
      </div>
      {card.lines.length > 0 && !card.ranks && (
        <ul className="flex flex-col gap-1 t-body text-ink-muted">
          {card.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const focusables = "a[href], button:not([disabled]):not([tabindex='-1'])";

/**
 * Story cards with progress bars on top: tap the sides or use the arrow keys to move.
 * Used by my own year in review and by its public page; `start` and `actions` hold their buttons.
 *
 * With `onClose` it is the full-screen story (motion pass): an overlay above the app frame with no
 * tab bar, segments at the top, a tap on the right for next and on the left for back, a hold to
 * pause, and one Share. Previous, Pause and Next are real buttons for keyboards and screen
 * readers (they show while one has focus), the cards are a polite live region, focus is trapped
 * while it is open, Escape closes, and focus goes back to what opened it. Cards slide 12px and
 * cross-fade; with reduced motion they only cross-fade and never move on by themselves.
 */
export function StoryViewer({
  cards,
  label,
  img = imageUrl,
  start,
  actions,
  onClose,
}: {
  cards: StoryCard[];
  label: string;
  img?: ImageSource;
  start?: ReactNode;
  actions?: (card: StoryCard) => ReactNode;
  /** Makes the story a full-screen overlay; called by Escape and by the last card's right tap. */
  onClose?: () => void;
}) {
  const overlay = onClose !== undefined;
  const [index, setIndex] = useState(0);
  const at = useRef(0);
  const last = cards.length - 1;
  const current = cards[Math.min(index, Math.max(0, last))];
  // The card that just left stays for its exit, then goes.
  const [leaving, setLeaving] = useState<{ card: StoryCard; dx: number; n: number } | null>(null);
  const dx = useRef(12);
  const left = useRef(0);
  // Cards move on by themselves (stories elsewhere do too): holding the card pauses, the pause
  // button stops it (WCAG 2.2.2). With reduced motion nothing moves on its own.
  const [still] = useState(prefersReducedMotion);
  const [stopped, setStopped] = useState(false);
  const [held, setHeld] = useState(false);
  const auto = !still && !stopped;
  const press = useRef<{ x: number; at: number } | null>(null);
  // A hold or a swipe ends with a click on a side; that click must not also move.
  const swallow = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;

  const go = (to: number, d: 1 | -1) => {
    const k = Math.min(Math.max(to, 0), last);
    if (k === at.current) return;
    const old = cards[at.current];
    dx.current = 12 * d;
    if (old) setLeaving({ card: old, dx: dx.current, n: ++left.current });
    at.current = k;
    setIndex(k);
  };
  const goRef = useRef(go);
  goRef.current = go;
  const next = () => go(at.current + 1, 1);
  const prev = () => go(at.current - 1, -1);
  const side = (move: () => void) => () => {
    if (swallow.current) {
      swallow.current = false;
      return;
    }
    move();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A sheet over the cards (the link to share) keeps its own keys.
      if (document.querySelector("[role=dialog]:not([data-story])")) return;
      if (e.key === "ArrowRight") goRef.current(at.current + 1, 1);
      if (e.key === "ArrowLeft") goRef.current(at.current - 1, -1);
      if (e.key === "Escape") closing.current?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The overlay takes focus when it opens and gives it back to the opener when it closes.
  useEffect(() => {
    if (!overlay) return;
    const opener = document.activeElement as HTMLElement | null;
    // Focus starts on Close (or the first control), never on the link to share publicly.
    (
      box.current?.querySelector<HTMLElement>("[data-autofocus]") ??
      box.current?.querySelector<HTMLElement>(focusables)
    )?.focus({ preventScroll: true });
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [overlay]);

  // Focus stays inside while it is open.
  const trap = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!overlay || e.key !== "Tab" || !box.current?.contains(e.target as Node)) return;
    const items = [...box.current.querySelectorAll<HTMLElement>(focusables)];
    const first = items[0];
    const end = items[items.length - 1];
    if (!first || !end) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      end.focus();
    } else if (!e.shiftKey && document.activeElement === end) {
      e.preventDefault();
      first.focus();
    }
  };

  if (!current) return null;

  const controls = (
    <>
      {!still && (
        <Button
          variant="quiet"
          aria-label={stopped ? m.review_play() : m.review_pause()}
          aria-pressed={stopped}
          onPress={() => setStopped((s) => !s)}
        >
          {stopped ? (
            <Play key="play" size={20} aria-hidden="true" className="icon-in" />
          ) : (
            <Pause key="pause" size={20} aria-hidden="true" className="icon-in" />
          )}
        </Button>
      )}
      <Button variant="quiet" aria-label={m.review_prev()} isDisabled={index === 0} onPress={prev}>
        <ChevronLeft size={20} aria-hidden="true" />
      </Button>
      <Button
        variant="quiet"
        aria-label={m.review_next()}
        isDisabled={index >= last}
        onPress={next}
      >
        <ChevronRight size={20} aria-hidden="true" />
      </Button>
    </>
  );

  const card = (
    <section
      aria-label={label}
      aria-roledescription="carousel"
      className={`app-glow relative touch-pan-y select-none overflow-hidden bg-surface-card ${overlay ? "size-full" : "rounded-2xl"}`}
      style={overlay ? undefined : { aspectRatio: "9 / 16" }}
      onPointerDown={(e) => {
        press.current = { x: e.clientX, at: Date.now() };
        setHeld(true);
      }}
      onPointerUp={(e) => {
        setHeld(false);
        const p = press.current;
        press.current = null;
        if (!p) return;
        const d = e.clientX - p.x;
        if (Math.abs(d) > SWIPE_PX) {
          swallow.current = true;
          if (d < 0) next();
          else prev();
        } else if (Date.now() - p.at > HOLD_MS) swallow.current = true;
      }}
      onPointerCancel={() => {
        press.current = null;
        setHeld(false);
      }}
    >
      {/* On the overlay the segments and the buttons share one row, so they never overlap. */}
      <div
        className={`absolute inset-x-3 z-10 flex items-center gap-2 ${overlay ? "top-[calc(env(safe-area-inset-top)+4px)]" : "top-3"}`}
      >
        <div className="flex min-w-0 flex-1 gap-1" aria-hidden="true">
          {cards.map((c, i) =>
            i === index && auto ? (
              <span key={c.id} className="h-1 flex-1 overflow-hidden rounded-full bg-track">
                {/* The current card's bar fills over its time; at the end the next card comes. */}
                <span
                  key={index}
                  className="story-fill block h-full bg-ink"
                  style={{
                    animationDuration: `${DWELL_MS}ms`,
                    animationPlayState: held ? "paused" : "running",
                  }}
                  onAnimationEnd={next}
                />
              </span>
            ) : (
              <span key={c.id} className="h-1 flex-1 overflow-hidden rounded-full bg-track">
                <span
                  className="block h-full origin-left bg-ink transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
                  style={{ transform: `scaleX(${i <= index ? 1 : 0})` }}
                />
              </span>
            ),
          )}
        </div>
        {overlay && <div className="relative z-[3] flex flex-none">{start}</div>}
      </div>
      <article
        aria-roledescription="slide"
        aria-label={m.review_card_of({ n: index + 1, total: cards.length })}
        aria-live={auto ? "off" : "polite"}
        className="relative h-full"
      >
        <div
          key={current.id}
          className="story-slide-in h-full"
          style={{ "--dx": `${dx.current}px` } as CSSProperties}
        >
          <CardView card={current} img={img} roomy={overlay} />
        </div>
        {leaving && (
          <div
            key={leaving.n}
            aria-hidden="true"
            className="story-slide-out"
            style={{ "--dx": `${leaving.dx}px` } as CSSProperties}
            onAnimationEnd={() => setLeaving((l) => (l?.n === leaving.n ? null : l))}
          >
            <CardView card={leaving.card} img={img} roomy={overlay} still />
          </div>
        )}
      </article>
      {/* The sides of the card move back and forth, like stories elsewhere. */}
      <button
        type="button"
        aria-label={m.review_prev()}
        tabIndex={-1}
        disabled={index === 0}
        onClick={side(prev)}
        className={`absolute z-[2] ${overlay ? "top-12 bottom-28 left-0 w-1/3" : "inset-y-0 left-0 w-1/3"} ${focus}`}
      />
      <button
        type="button"
        aria-label={m.review_next()}
        tabIndex={-1}
        disabled={index >= last && !overlay}
        onClick={side(index >= last ? () => closing.current?.() : next)}
        className={`absolute z-[2] ${overlay ? "top-12 bottom-28 right-0 w-2/3" : "inset-y-0 right-0 w-1/3"} ${focus}`}
      />
      {overlay && (
        <>
          <div className="story-keys absolute inset-x-3 bottom-24 z-[3] flex items-center justify-center gap-2">
            {controls}
          </div>
          <div className="absolute inset-x-6 bottom-[calc(env(safe-area-inset-bottom)+20px)] z-[3] flex justify-center">
            {actions?.(current)}
          </div>
        </>
      )}
    </section>
  );

  if (overlay) {
    return createPortal(
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-story=""
        onKeyDown={trap}
        className="story-overlay fixed inset-0 z-[45] flex items-center justify-center bg-ground"
      >
        <div className="story-frame">{card}</div>
      </div>,
      document.body,
    );
  }

  return (
    <div className="mx-auto flex flex-col gap-4" style={{ width: FIT }}>
      {card}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">{start}</div>
        <div className="flex items-center gap-2">
          {controls}
          {actions?.(current)}
        </div>
      </div>
    </div>
  );
}

/**
 * My year in review or month recap: the story cards of the period, full screen. Each
 * card can be shared as a 9:16 image for Instagram and WhatsApp stories, and the whole recap as a
 * public link.
 */
export function Review({ period }: { period: string }) {
  const month = isMonth(period);
  const year = Number(period.slice(0, 4));
  const q = useStats(year, month ? period : undefined);
  const movieGenres = useGenres("movie");
  const tvGenres = useGenres("tv");
  const navigate = useNavigate();
  const genreName = (id: number) =>
    [...(movieGenres.data ?? []), ...(tvGenres.data ?? [])].find((g) => g.id === id)?.name ?? "";
  const cards = q.data ? storyCards(q.data, period, genreName) : [];
  const [sharing, setSharing] = useState(false);
  const [linking, setLinking] = useState(false);
  const toast = useToast();

  async function share(card: StoryCard) {
    setSharing(true);
    try {
      const { storyImage } = await import("./storyImage.ts");
      const blob = await storyImage(card, periodLabel(period));
      const outcome = await shareImage(`${period}-${card.id}.png`, blob, card.headline);
      if (outcome === "saved") toast.show({ message: m.review_saved() });
    } catch {
      toast.show({ message: m.review_share_failed() });
    } finally {
      setSharing(false);
    }
  }

  // Back to Statistics, with focus on the link that opened the story.
  const close = () => {
    void navigate({ to: "/stats" }).then(() =>
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`a[href$="/review/${period}"]`)?.focus(),
      ),
    );
  };
  const closeButton = (
    <Button variant="quiet" aria-label={m.review_close()} data-autofocus="" onPress={close}>
      <X size={20} aria-hidden="true" />
    </Button>
  );

  if (q.isPending) {
    return (
      <div className="mx-auto" style={{ width: FIT }}>
        <Skeleton className="w-full rounded-2xl" style={{ aspectRatio: "9 / 16" }} />
      </div>
    );
  }
  if (cards.length === 0) {
    return (
      <div className="mx-auto flex flex-col gap-4" style={{ width: FIT }}>
        <div className="self-end">{closeButton}</div>
        {q.isError ? (
          <ErrorState body={m.discover_unreachable()} onRetry={() => void q.refetch()} />
        ) : (
          <p className="t-body text-ink-muted">{m.review_empty()}</p>
        )}
      </div>
    );
  }

  return (
    <>
      <StoryViewer
        cards={cards}
        label={periodLabel(period)}
        onClose={close}
        start={
          <>
            <Button variant="quiet" aria-label={m.review_link()} onPress={() => setLinking(true)}>
              <Link2 size={20} aria-hidden="true" />
            </Button>
            {closeButton}
          </>
        }
        actions={(card) => (
          <Button
            variant="secondary"
            aria-label={m.review_share()}
            isDisabled={sharing}
            onPress={() => void share(card)}
          >
            <Share2 size={18} aria-hidden="true" />
            {m.review_share_short()}
          </Button>
        )}
      />
      <Sheet isOpen={linking} onOpenChange={setLinking} title={m.review_link()}>
        <PublicLink kind="recap" target={period} hint={m.review_link_hint()} />
      </Sheet>
    </>
  );
}
