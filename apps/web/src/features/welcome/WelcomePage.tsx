import { uuidv7 } from "@dimfall/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bookmark, Check, ChevronLeft, Film, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { deviceRegion, regionName } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Wordmark } from "../../ui/Logo.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { ToastProvider } from "../../ui/Toast.tsx";
import { KeyHint, useNeedsKey } from "../browse/KeyHint.tsx";
import { SearchInput, useSearchQuery } from "../browse/SearchBox.tsx";
import type { GridItem } from "../browse/TitleGrid.tsx";
import { MediaHint } from "../import/MediaHint.tsx";
import { turnOnPush } from "../notifications/turnOnPush.ts";
import { MyPlex } from "../settings/MyPlex.tsx";
import { COUNTRIES } from "../shell/countries.ts";
import { MyServices } from "../shell/MyServices.tsx";
import { keys } from "../tracking/keys.ts";
import {
  useDiscover,
  usePreferences,
  useSearch,
  useSetPreferences,
  useTitle,
} from "../tracking/queries.ts";
import type { AddEventsBody, NewEvent } from "../tracking/types.ts";

/** What a pick means. A tap moves to the next one; after the last it is off again. */
export type Pick = "watching" | "seen" | "want";
const CYCLE: Record<"movie" | "tv", Pick[]> = {
  tv: ["watching", "seen", "want"],
  movie: ["seen", "want"],
};
/** The next title to offer after one is picked, or undefined when none is left. */
export const nextPick = (kind: "movie" | "tv", current: Pick | undefined): Pick | undefined => {
  const order = CYCLE[kind];
  if (!current) return order[0];
  return order[order.indexOf(current) + 1];
};

/** One from each list in turn, each title once. */
export function interleave(a: GridItem[], b: GridItem[]): GridItem[] {
  const out: GridItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const it of [a[i], b[i]]) {
      if (it && !seen.has(it.key)) {
        seen.add(it.key);
        out.push(it);
      }
    }
  }
  return out;
}

/** Enough picks for Up Next, the profile and the recommendations to have something to work with. */
const ENOUGH = 5;

const pickLabel = (p: Pick) =>
  p === "watching"
    ? m.welcome_pick_watching()
    : p === "seen"
      ? m.welcome_pick_seen()
      : m.welcome_pick_want();
const PickIcon = ({ p }: { p: Pick }) =>
  p === "watching" ? (
    <Play size={14} strokeWidth={2.5} aria-hidden="true" />
  ) : p === "seen" ? (
    <Check size={14} strokeWidth={2.5} aria-hidden="true" />
  ) : (
    <Bookmark size={14} strokeWidth={2.5} aria-hidden="true" />
  );

function PickCard({
  item,
  pick,
  onTap,
}: {
  item: GridItem;
  pick: Pick | undefined;
  onTap: () => void;
}) {
  const poster = imageUrl(item.posterPath, "w342");
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onTap}
        aria-label={
          pick
            ? m.welcome_card_picked({ title: item.title, pick: pickLabel(pick) })
            : m.welcome_card({ title: item.title })
        }
        className="group flex w-full flex-col gap-2 rounded-lg text-left outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span
          className={`relative block aspect-[2/3] w-full overflow-hidden rounded-lg bg-raised-2 transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] active:scale-[0.97] ${pick ? "ring-[3px] ring-accent" : ""}`}
        >
          {poster && (
            <img
              src={poster}
              alt=""
              loading="lazy"
              className={`size-full object-cover transition-opacity duration-[var(--duration-fast)] ${pick ? "opacity-70" : "opacity-100"}`}
            />
          )}
          {!poster && (
            // No artwork: an icon, not the title again (the caption below names it once).
            <span
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center text-ink-muted"
            >
              <Film size={28} strokeWidth={1.5} />
            </span>
          )}
          {pick && (
            <span
              aria-hidden="true"
              className="pick-in absolute inset-x-2 bottom-2 flex items-center justify-center gap-1.5 rounded-full bg-accent px-2 py-1 t-micro text-on-accent"
            >
              <PickIcon p={pick} />
              {pickLabel(pick)}
            </span>
          )}
        </span>
        <span className="t-label line-clamp-1">{item.title}</span>
      </button>
    </li>
  );
}

/**
 * The welcome step for a new account: pick what you watch from a poster grid, as
 * Spotify asks for favourite artists. A tap cycles watching, seen and want to watch; a few picks
 * fill Up Next, the profile and the recommendations from the first minute. Skippable.
 * It is full screen, outside the app frame and so outside its toasts: it brings its own, for the
 * media server sign-in on the "where" step.
 */
export function WelcomePage() {
  return (
    <ToastProvider>
      <Welcome />
    </ToastProvider>
  );
}

function Welcome() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [kind, setKind] = useState<"tv" | "movie">("tv");
  const [text, setText] = useState("");
  const [picks, setPicks] = useState<Map<string, { item: GridItem; pick: Pick }>>(new Map());
  const [saving, setSaving] = useState(false);
  // After the picks: where I watch (country and services), then notifications. Each skippable.
  const [step, setStep] = useState<"pick" | "progress" | "where" | "notify">("pick");
  // The series picked as watching: the next step asks how far along each is.
  const [watching, setWatching] = useState<GridItem[]>([]);
  const query = useSearchQuery(text);
  // Signed in with Jellyfin, or linked already: that history comes in by itself, so picking by
  // hand is skipped. Until the answer is in, nothing is shown rather than a grid that then goes.
  const servers = useQuery({
    queryKey: ["me", "media-servers"],
    queryFn: async () => unwrap(await api.GET("/me/media-servers")),
    retry: false,
  });
  const linkedTo = (servers.data?.servers ?? []).filter((s) => s.link).map((s) => s.name);
  const shown = step === "pick" && linkedTo.length > 0 ? "linked" : step;
  // What is on now and the well-known best: TMDB's "popular" also holds talk shows and news.
  const trending = useDiscover({ list: "trending", kind });
  const best = useDiscover({ list: "top_rated", kind });
  const search = useSearch(query);
  const addEvents = useMutation<unknown, Error, AddEventsBody>({
    mutationKey: mutationKeys.addEvents,
  });
  const setStatus = useMutation<unknown, Error, { key: string; status: "watching" | "want" }>({
    mutationKey: mutationKeys.setStatus,
  });

  const searching = query !== "";
  const items: GridItem[] = searching
    ? (search.data?.pages ?? []).flatMap((p) => p.items).filter((i) => i.kind === kind)
    : interleave(
        (trending.data?.pages ?? []).flatMap((p) => p.items),
        (best.data?.pages ?? []).flatMap((p) => p.items),
      );
  const pending = searching ? search.isPending : trending.isPending && best.isPending;
  const failed = searching ? search.isError : trending.isError && best.isError;
  const failedWith = searching ? search.error : trending.error;
  const needsKey = useNeedsKey("welcome");
  const hasMore = searching ? search.hasNextPage : trending.hasNextPage || best.hasNextPage;
  const loadingMore = searching
    ? search.isFetchingNextPage
    : trending.isFetchingNextPage || best.isFetchingNextPage;
  const loadMore = () => {
    if (searching) void search.fetchNextPage();
    else {
      if (trending.hasNextPage) void trending.fetchNextPage();
      if (best.hasNextPage) void best.fetchNextPage();
    }
  };
  const count = picks.size;

  const tap = (item: GridItem) =>
    setPicks((cur) => {
      const next = new Map(cur);
      const p = nextPick(item.kind, cur.get(item.key)?.pick);
      if (p) next.set(item.key, { item, pick: p });
      else next.delete(item.key);
      return next;
    });

  /** Seen a whole series: every aired episode, on a day nobody remembers. */
  async function seenSeries(key: string): Promise<NewEvent[]> {
    const title = await client.fetchQuery({
      queryKey: keys.title(key),
      queryFn: async () => unwrap(await api.GET("/titles/{key}", { params: { path: { key } } })),
    });
    const today = new Date().toISOString().slice(0, 10);
    const now = Date.now();
    return (title.seasons ?? [])
      .filter((s) => s.number > 0)
      .flatMap((s) => s.episodes)
      .filter((e) => e.airDate && e.airDate <= today)
      .map((e, i) => ({
        id: uuidv7(now + i),
        titleKey: key as NewEvent["titleKey"],
        episodeId: e.id,
        watchedAt: null,
        precision: "unknown" as const,
      }));
  }

  async function finish(apply: boolean) {
    setSaving(true);
    try {
      if (apply) {
        let n = 0;
        for (const { item, pick } of picks.values()) {
          if (pick === "want" || pick === "watching") {
            setStatus.mutate({ key: item.key, status: pick });
          } else if (item.kind === "movie") {
            addEvents.mutate({
              events: [
                {
                  id: uuidv7(Date.now() + n++),
                  titleKey: item.key as NewEvent["titleKey"],
                  episodeId: null,
                  watchedAt: null,
                  precision: "unknown",
                },
              ],
            });
          } else {
            // A series that cannot be loaded now is still followed; its episodes can be marked later.
            const events = await seenSeries(item.key).catch(() => []);
            if (events.length) addEvents.mutate({ events });
            else setStatus.mutate({ key: item.key, status: "watching" });
          }
        }
      }
      const prefs = await api.PATCH("/me/preferences", { body: { onboarded: true } });
      if (prefs.data) client.setQueryData(keys.preferences, prefs.data);
    } finally {
      setSaving(false);
    }
    const series = apply
      ? [...picks.values()]
          .filter((p) => p.pick === "watching" && p.item.kind === "tv")
          .map((p) => p.item)
      : [];
    setWatching(series);
    // Applied picks are in the library now; clear them so going back and on does not add them twice.
    if (apply) setPicks(new Map());
    setStep(series.length ? "progress" : "where");
    window.scrollTo(0, 0);
  }

  const home = () => void navigate({ to: "/", replace: true });
  // Back to the step before. From "where" it goes to the picks, not to the progress step: that one
  // already added its episodes.
  const back =
    step === "notify" ? "where" : step === "where" || step === "progress" ? "pick" : null;

  /** Straight to the import: this step is done, the history fills Up Next instead. */
  async function toImport() {
    setSaving(true);
    try {
      const prefs = await api.PATCH("/me/preferences", { body: { onboarded: true } });
      if (prefs.data) client.setQueryData(keys.preferences, prefs.data);
    } finally {
      setSaving(false);
    }
    await navigate({ to: "/import", replace: true });
  }

  /** The admin connects a media server in Settings: this step is done too. */
  async function toManage() {
    setSaving(true);
    try {
      const prefs = await api.PATCH("/me/preferences", { body: { onboarded: true } });
      if (prefs.data) client.setQueryData(keys.preferences, prefs.data);
    } finally {
      setSaving(false);
    }
    await navigate({
      to: "/settings/$page",
      params: { page: "media-servers" },
      replace: true,
    });
  }

  if (step === "pick" && servers.isPending) {
    return <div className="app-glow min-h-dvh bg-ground" />;
  }

  if (shown !== "pick") {
    return (
      <div className="app-glow min-h-dvh bg-ground text-ink">
        <header className="sticky top-0 z-20 flex items-center gap-3 bg-ground/85 px-5 pb-3 pt-[calc(var(--space-4)+env(safe-area-inset-top))] backdrop-blur-md lg:px-10">
          <span className="flex-1">
            <Wordmark className="t-section-title" />
          </span>
          {back && shown !== "linked" && (
            <Button
              variant="quiet"
              isDisabled={saving}
              onPress={() => {
                setStep(back);
                window.scrollTo(0, 0);
              }}
            >
              <ChevronLeft size={18} aria-hidden="true" />
              {m.nav_back()}
            </Button>
          )}
          <Button
            variant="quiet"
            isDisabled={saving}
            onPress={() =>
              shown === "linked"
                ? void finish(false)
                : step === "progress"
                  ? setStep("where")
                  : step === "where"
                    ? setStep("notify")
                    : home()
            }
          >
            {m.welcome_skip()}
          </Button>
        </header>
        <main
          key={shown}
          className="rise mx-auto flex w-full max-w-[640px] flex-col gap-6 px-5 pb-16 pt-4 lg:px-10"
        >
          {shown === "linked" ? (
            <>
              <div className="flex flex-col gap-2">
                <h1 className="t-large-title">{m.welcome_linked_title()}</h1>
                <p className="t-body text-ink-muted">
                  {m.welcome_linked_body({ names: linkedTo.join(", ") })}
                </p>
              </div>
              <div>
                <Button isDisabled={saving} onPress={() => void finish(false)}>
                  {m.welcome_next()}
                </Button>
              </div>
            </>
          ) : step === "progress" ? (
            <ProgressStep
              series={watching}
              onNext={(events) => {
                if (events.length) addEvents.mutate({ events });
                setStep("where");
                window.scrollTo(0, 0);
              }}
            />
          ) : step === "where" ? (
            <WhereStep onNext={() => setStep("notify")} />
          ) : (
            <NotifyStep onDone={home} />
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="app-glow min-h-dvh bg-ground text-ink">
      <header className="sticky top-0 z-20 flex items-center gap-3 bg-ground/85 px-5 pb-3 pt-[calc(var(--space-4)+env(safe-area-inset-top))] backdrop-blur-md lg:px-10">
        <span className="flex-1">
          <Wordmark className="t-section-title" />
        </span>
        <Button variant="quiet" isDisabled={saving} onPress={() => void finish(false)}>
          {m.welcome_skip()}
        </Button>
      </header>

      <main className="rise mx-auto flex w-full max-w-[var(--size-content-max)] flex-col gap-6 px-5 pb-40 pt-4 lg:px-10">
        <div className="flex max-w-[60ch] flex-col gap-2">
          <h1 className="t-large-title">{m.welcome_title()}</h1>
          <p className="t-body text-ink-muted">{m.welcome_body()}</p>
          {/* Coming from another tracker: the whole history beats picking by hand (#26). */}
          <p className="flex flex-wrap items-center gap-x-1 t-secondary text-ink-muted">
            <span>{m.welcome_import_hint()}</span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void toImport()}
              className="inline-flex min-h-[var(--size-tap)] items-center rounded-md t-label text-accent underline underline-offset-4 outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              {m.welcome_import()}
            </button>
          </p>
          {/* Watching on a media server: its history comes along once linked, on the "where" step. */}
          <MediaHint
            disabled={saving}
            onLink={() => void finish(false)}
            onConnect={() => void toManage()}
          />
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
          <Segmented
            label={m.welcome_kind()}
            value={kind}
            onChange={(v) => setKind(v as "tv" | "movie")}
            options={[
              { value: "tv", label: m.kind_series() },
              { value: "movie", label: m.kind_films() },
            ]}
          />
          <div className="flex-1">
            <SearchInput value={text} onChange={setText} />
          </div>
        </div>

        {pending ? (
          <ul
            aria-label={m.welcome_loading()}
            className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8"
          >
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <li key={i} className="flex flex-col gap-2">
                <Skeleton style={{ aspectRatio: "2 / 3" }} />
                <Skeleton className="h-4 w-3/4" />
              </li>
            ))}
          </ul>
        ) : failed ? (
          <div role="alert" className="flex flex-col items-start gap-2">
            <p className="t-body text-ink-muted">
              {problemCode(failedWith) === "tmdb_key_unusable" ? needsKey : m.welcome_unreachable()}
            </p>
            <KeyHint error={failedWith} />
          </div>
        ) : items.length === 0 ? (
          <p className="t-body text-ink-muted">{m.search_no_results({ query })}</p>
        ) : (
          <ul className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {items.map((it) => (
              <PickCard
                key={it.key}
                item={it}
                pick={picks.get(it.key)?.pick}
                onTap={() => tap(it)}
              />
            ))}
          </ul>
        )}

        {hasMore && (
          <div>
            <Button variant="secondary" isDisabled={loadingMore} onPress={loadMore}>
              {m.welcome_more()}
            </Button>
          </div>
        )}
      </main>

      <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-bar/90 px-5 pb-[calc(var(--space-4)+env(safe-area-inset-bottom))] pt-4 backdrop-blur-md lg:px-10">
        <div className="mx-auto flex max-w-[var(--size-content-max)] items-center gap-4">
          <div className="flex min-w-0 flex-1 flex-col">
            <p role="status" className="t-label">
              {m.welcome_count({ count })}
            </p>
            <p className="t-meta text-ink-muted">
              {count >= ENOUGH ? m.welcome_enough() : m.welcome_hint()}
            </p>
          </div>
          {/* The primary step is picking; skipping is the link in the header. */}
          <Button isDisabled={saving || count === 0} onPress={() => void finish(true)}>
            {m.welcome_done()}
          </Button>
        </div>
      </footer>
    </div>
  );
}

/**
 * How far along each series picked as watching is (product review #2): one choice per series,
 * "From the start" by default. A choice marks every aired episode up to it, without dates, the
 * way a catch-up does; Up Next then starts at the right episode instead of S1E1.
 */
function ProgressStep({
  series,
  onNext,
}: {
  series: GridItem[];
  onNext: (events: NewEvent[]) => void;
}) {
  const [upTo, setUpTo] = useState<Map<string, NewEvent[]>>(new Map());
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="t-large-title">{m.welcome_progress_title()}</h1>
        <p className="t-body text-ink-muted">{m.welcome_progress_body()}</p>
      </div>
      <ul className="flex flex-col divide-y divide-hairline">
        {series.map((it) => (
          <SeriesProgress
            key={it.key}
            item={it}
            onChange={(events) =>
              setUpTo((cur) => {
                const next = new Map(cur);
                next.set(it.key, events);
                return next;
              })
            }
          />
        ))}
      </ul>
      <div>
        <Button onPress={() => onNext([...upTo.values()].flat())}>{m.welcome_next()}</Button>
      </div>
    </>
  );
}

function SeriesProgress({
  item,
  onChange,
}: {
  item: GridItem;
  onChange: (events: NewEvent[]) => void;
}) {
  const title = useTitle(item.key);
  const [value, setValue] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const seasons = (title.data?.seasons ?? [])
    .filter((s) => s.number > 0)
    .map((s) => ({ ...s, episodes: s.episodes.filter((e) => e.airDate && e.airDate <= today) }))
    .filter((s) => s.episodes.length > 0);
  const aired = seasons.flatMap((s) => s.episodes.map((e) => ({ season: s.number, e })));
  const poster = imageUrl(item.posterPath, "w185");
  return (
    <li className="flex items-center gap-4 py-3">
      {poster ? (
        <img src={poster} alt="" className="h-18 w-12 flex-none rounded-md object-cover" />
      ) : (
        <span className="h-18 w-12 flex-none rounded-md bg-raised" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="t-row-title line-clamp-2">{item.title}</span>
        {title.isPending ? (
          <Skeleton className="h-11 w-48" />
        ) : (
          <PillSelect
            aria-label={m.welcome_progress_label({ title: item.title })}
            value={value}
            active={value !== ""}
            onChange={(e) => {
              const id = e.target.value;
              setValue(id);
              const at = aired.findIndex((a) => String(a.e.id) === id);
              const now = Date.now();
              onChange(
                at < 0
                  ? []
                  : aired.slice(0, at + 1).map((a, i) => ({
                      id: uuidv7(now + i),
                      titleKey: item.key as NewEvent["titleKey"],
                      episodeId: a.e.id,
                      watchedAt: null,
                      precision: "unknown" as const,
                    })),
              );
            }}
            className="self-start"
          >
            <option value="">{m.welcome_progress_start()}</option>
            {seasons.map((s) => (
              <optgroup key={s.number} label={s.name}>
                {s.episodes.map((e) => (
                  <option key={e.id} value={String(e.id)}>
                    {m.welcome_progress_upto({ code: `S${s.number}E${e.number}` })}
                  </option>
                ))}
              </optgroup>
            ))}
          </PillSelect>
        )}
      </div>
    </li>
  );
}

/**
 * Where I watch: the country (guessed from the device) and my services, for Discover's filters,
 * and my account on a media server the admin connected.
 */
function WhereStep({ onNext }: { onNext: () => void }) {
  const prefs = usePreferences();
  const set = useSetPreferences();
  const country = prefs.data?.country ?? null;
  // A country the device suggests is filled in once, so the services can show straight away.
  const guessed = useRef(false);
  useEffect(() => {
    if (!prefs.data || country || guessed.current) return;
    guessed.current = true;
    const guess = deviceRegion();
    if (guess && COUNTRIES.includes(guess)) set.mutate({ country: guess });
  }, [prefs.data, country, set]);
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="t-large-title">{m.welcome_where_title()}</h1>
        <p className="t-body text-ink-muted">{m.welcome_where_body()}</p>
      </div>
      <PillSelect
        aria-label={m.profile_country()}
        value={country ?? ""}
        onChange={(e) => set.mutate({ country: e.target.value || null })}
        active={country !== null}
        className="self-start"
      >
        <option value="">{m.profile_country_not_set()}</option>
        {COUNTRIES.map((c) => (
          <option key={c} value={c}>
            {regionName(c)}
          </option>
        ))}
      </PillSelect>
      <MyServices />
      {/* Your own Jellyfin, Emby or Plex: absent when the admin connected none. */}
      <MyPlex />
      <div>
        <Button onPress={onNext}>{m.welcome_next()}</Button>
      </div>
    </>
  );
}

/** Notifications: what they are for, and the browser's question only when I say yes. */
function NotifyStep({ onDone }: { onDone: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "denied" | "unsupported" | "failed">("idle");
  const on = async () => {
    setState("busy");
    try {
      const r = await turnOnPush();
      if (r === "on") onDone();
      else setState(r);
    } catch {
      setState("failed");
    }
  };
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="t-large-title">{m.welcome_notify_title()}</h1>
        <p className="t-body text-ink-muted">{m.welcome_notify_body()}</p>
      </div>
      {state === "denied" && <p className="t-secondary text-ink-muted">{m.notif_denied()}</p>}
      {state === "unsupported" && (
        <p className="t-secondary text-ink-muted">{m.notif_unsupported()}</p>
      )}
      {state === "failed" && <p className="t-secondary text-danger">{m.notif_failed()}</p>}
      <div className="flex flex-wrap gap-3">
        {state === "idle" || state === "busy" ? (
          <Button isDisabled={state === "busy"} onPress={() => void on()}>
            {m.notif_push_on()}
          </Button>
        ) : null}
        <Button
          variant={state === "idle" || state === "busy" ? "quiet" : "primary"}
          onPress={onDone}
        >
          {state === "idle" || state === "busy" ? m.welcome_not_now() : m.welcome_finish()}
        </Button>
      </div>
    </>
  );
}
