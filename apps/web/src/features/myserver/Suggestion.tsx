// One title to watch, with why it is suggested.
import { Link } from "@tanstack/react-router";
import { Dices } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { m } from "../../i18n.ts";
import { episodeCode, minutesLabel } from "../../lib.ts";
import { tick } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { backdropSrcSet, imageUrl, Poster } from "../../ui/Poster.tsx";
import { QuickChip, type useQuickAdd } from "../browse/TitleGrid.tsx";
import { OpenOnServer } from "../title/OpenOnServer.tsx";
import { usePlaces } from "../title/places.ts";
import type { MyServerHome } from "./queries.ts";

type Pick = MyServerHome["suggestions"][number];

/** How long it has waited, roughly: whole weeks, then whole months. Silent under two weeks. */
function watchlistText(since: string | null): string {
  const days = since ? (Date.now() - Date.parse(since)) / 86_400_000 : 0;
  if (days < 14) return m.my_server_why_watchlist();
  return days < 61
    ? m.my_server_why_watchlist_weeks({
        count: m.my_server_number({ count: Math.floor(days / 7) }),
      })
    : m.my_server_why_watchlist_months({
        count: m.my_server_number({ count: Math.floor(days / 30.4) }),
      });
}

export function reasonText({ item, reason }: Pick): string {
  if (reason.code === "liked" && reason.because) {
    return m.my_server_why_liked({ title: reason.because.title, stars: reason.because.stars });
  }
  if (reason.code === "watchlist") return watchlistText(reason.since);
  if (reason.code === "started") {
    return item.next
      ? m.my_server_why_started_next({ code: episodeCode(item.next.season, item.next.number) })
      : m.my_server_why_started();
  }
  if (reason.code === "new") return m.my_server_why_new();
  if (reason.code === "short") return m.my_server_why_short();
  return m.my_server_why_top();
}

/** "52 min an episode, 8.4 on TMDB." */
function facts(item: Pick["item"]): string {
  const length = item.minutes
    ? item.kind === "tv"
      ? m.my_server_per_episode({ length: minutesLabel(item.minutes) })
      : minutesLabel(item.minutes)
    : "";
  const score = item.score ? m.my_server_on_tmdb({ score: item.score.toFixed(1) }) : "";
  return [length, score].filter(Boolean).join(", ");
}

/** The suggestion last looked at, so it is still there after a visit to a title. */
let remembered: string | null = null;

export function Suggestion({
  suggestions,
  quick,
}: {
  suggestions: Pick[];
  quick: ReturnType<typeof useQuickAdd>;
}) {
  // Kept by title, so a refreshed answer does not swap the card under the finger.
  const [chosen, setChosen] = useState<string | null>(remembered);
  const [said, setSaid] = useState("");
  const view = useRef<HTMLAnchorElement>(null);
  const focusView = useRef(false);
  const found = suggestions.findIndex((s) => s.item.key === chosen);
  const at = Math.max(0, found);
  const pick = suggestions[at];
  const places = usePlaces(pick?.item.key ?? null);
  const opens = places.open.length > 0;
  if (found < 0 && pick) setChosen(pick.item.key);
  const tracked = pick
    ? pick.item.progress !== null || quick.statusOf(pick.item.key) !== null
    : false;
  useEffect(() => {
    if (chosen) remembered = chosen;
  }, [chosen]);
  // "Want to watch" turns into "View" in the same place; focus goes with it.
  useEffect(() => {
    if (!tracked || !focusView.current) return;
    focusView.current = false;
    view.current?.focus();
  }, [tracked]);
  if (!pick) return null;
  const { item } = pick;

  const another = () => {
    const next = suggestions[(at + 1) % suggestions.length];
    if (!next) return;
    setChosen(next.item.key);
    setSaid(`${next.item.title}. ${reasonText(next)}`);
  };
  const title = {
    to: "/title/$key" as const,
    params: { key: item.key },
  };
  const ring = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";

  return (
    <section
      aria-label={m.my_server_tonight()}
      // The sheen would show a seam beside a picture.
      className={`${pick.backdropPath ? "" : "card-sheen "}@container relative isolate grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-4 overflow-hidden rounded-2xl bg-surface-card p-4 md:grid-cols-[8.75rem_minmax(0,1fr)] md:items-center md:gap-x-6 md:p-6`}
    >
      {pick.backdropPath && (
        // Solid where the words are, so they read on any picture; the picture runs out to the right.
        <div
          key={pick.backdropPath}
          aria-hidden="true"
          className="fade-in absolute inset-y-0 right-0 -z-10 w-[55%] max-md:hidden"
        >
          <FadeImg
            src={imageUrl(pick.backdropPath, "w1280") ?? ""}
            srcSet={backdropSrcSet(pick.backdropPath)}
            sizes="60vw"
            alt=""
            data-backdrop
            className="size-full object-cover"
          />
          <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--c-surface-card),color-mix(in_srgb,var(--c-surface-card)_92%,transparent)_45%,transparent)]" />
        </div>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
      {/* The title below is the link for the keyboard; the poster is one for the pointer. */}
      <div key={`poster-${item.key}`} className="fade-in relative md:row-span-2">
        <Link {...title} tabIndex={-1} aria-hidden="true">
          <Poster path={item.posterPath} title={item.title} size="grid" lift={false} eager />
        </Link>
        {/* The main button opens it, so the watchlist sits where it does on every poster. */}
        {opens && item.progress === null && <QuickChip item={item} quick={quick} always />}
      </div>
      <div
        key={`words-${item.key}`}
        className="fade-in flex min-w-0 flex-col gap-1.5 md:max-w-[max(12rem,calc(69cqw-11.75rem))] md:self-end"
      >
        <p className="t-meta text-ink-muted">{m.my_server_tonight()}</p>
        <h2 className="t-section-title lg:t-large-title break-words">
          <Link {...title} className={`rounded-md ${ring}`}>
            {item.title}
          </Link>
        </h2>
        <p className="t-secondary max-w-[44ch] text-ink-muted">
          {reasonText(pick)} {facts(item) && `${facts(item)}.`}
        </p>
      </div>
      {/* One main action and Another one, each in a place that does not move. */}
      <div className="col-span-2 grid grid-cols-2 gap-2 md:col-span-1 md:col-start-2 md:flex md:self-start">
        {!places.settled ? (
          // For a moment: a button that would change is worse than one that comes.
          <span aria-hidden="true" className="min-h-[var(--size-tap)] md:w-40" />
        ) : opens ? (
          <OpenOnServer places={places.open} variant="primary" short />
        ) : tracked ? (
          <Link
            {...title}
            ref={view}
            className={`inline-flex min-h-[var(--size-tap)] items-center justify-center rounded-full bg-accent px-6 t-label text-on-accent transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] active:scale-[0.98] focus-visible:outline-offset-2 ${ring}`}
          >
            {m.my_server_view()}
          </Link>
        ) : (
          <Button
            onPress={() => {
              tick();
              focusView.current = true;
              quick.change(item, "want");
            }}
          >
            {m.status_want()}
          </Button>
        )}
        {suggestions.length > 1 && (
          <Button
            variant="secondary"
            onPress={another}
            className="whitespace-nowrap !px-4 md:ml-auto md:!px-6"
          >
            <Dices size={18} aria-hidden="true" />
            {m.my_server_another()}
          </Button>
        )}
      </div>
    </section>
  );
}
