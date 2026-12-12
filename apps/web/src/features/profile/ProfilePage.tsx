// The profile: banner, counts and the way to showcase, account and settings.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Camera, ChevronRight, Settings, Share2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Button } from "../../ui/Button.tsx";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { useCountUp } from "../../ui/easing.ts";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import type { GridItem } from "../browse/TitleGrid.tsx";
import { TitleRail } from "../browse/TitleRail.tsx";
import { useFriends } from "../friends/queries.ts";
import { Cover } from "../lists/ListsPage.tsx";
import { useLists } from "../lists/queries.ts";
import { PublicLink } from "../public/PublicLink.tsx";
import { Donut, RankBars } from "../stats/charts.tsx";
import { Card, duration, Heatmap, useStats } from "../stats/StatsPage.tsx";
import { keys } from "../tracking/keys.ts";
import { useDiary, useGenres, usePreferences, useSession } from "../tracking/queries.ts";
import { AvatarEditor } from "./AvatarEditor.tsx";
import { Following, Showcase } from "./Showcase.tsx";

const focus = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";
const moreLink = `inline-flex min-h-[var(--size-tap)] items-center gap-1 rounded-full px-3 t-label text-ink-muted hover:text-ink ${focus}`;

function SectionHead({ title, to, more }: { title: string; to: string; more: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="t-section-title">{title}</h2>
      <Link to={to} className={moreLink}>
        {more}
        <ChevronRight size={18} aria-hidden="true" />
      </Link>
    </div>
  );
}

/** A number card that counts up on the first view of the profile. */
function CountCard({
  label,
  to,
  render,
  note,
  animate,
}: {
  label: string;
  to: number;
  render: (n: number) => string;
  note?: string;
  animate: boolean;
}) {
  const n = useCountUp(to, animate);
  return <Card label={label} value={render(n)} {...(note ? { note } : {})} />;
}

/**
 * The banner behind my name: the backdrop of my first favourite series (or film) from the
 * showcase, else of what I watched most this year.
 */
function useBanner(key: string | undefined) {
  return useQuery({
    queryKey: keys.title(key ?? ""),
    queryFn: async () =>
      unwrap(await api.GET("/titles/{key}", { params: { path: { key: key ?? "" } } })),
    enabled: Boolean(key),
    staleTime: 10 * 60_000,
    select: (t) => imageUrl(t.backdropPath, "w1280"),
  });
}

// The first view of the profile in this session counts up and draws in; later visits do not.
let seen = false;

/** What you watched lately, one card per title (a series shows once however many episodes). */
function useRecent(): { items: GridItem[]; pending: boolean } {
  const diary = useDiary("all", "all");
  const seen = new Set<string>();
  const items: GridItem[] = [];
  for (const r of diary.data?.pages[0]?.items ?? []) {
    if (seen.has(r.titleKey)) continue;
    seen.add(r.titleKey);
    items.push({
      key: r.titleKey,
      kind: r.kind,
      title: r.title,
      year: null,
      posterPath: r.posterPath,
    });
  }
  return { items: items.slice(0, 12), pending: diary.isPending };
}

/**
 * Your own page: who you are, this year in numbers and day by day, what you watch
 * most, lately, and your lists. Settings are a separate page behind the gear.
 */
export function ProfilePage() {
  const session = useSession();
  const user = session.data?.user as
    | { name?: string; username?: string | null; image?: string | null }
    | undefined;
  const name = user?.name ?? "";
  const year = new Date().getFullYear();
  const friendCount = useFriends().data?.friends.length;
  const [sharing, setSharing] = useState(false);
  const [editingPhoto, setEditingPhoto] = useState(false);
  const stats = useStats(year);
  const allTime = useStats("all");
  const recent = useRecent();
  const prefs = usePreferences();
  const animate = useRef(!seen).current;
  useEffect(() => {
    seen = true;
  }, []);
  const lists = useLists();
  const movieGenres = useGenres("movie");
  const tvGenres = useGenres("tv");
  const genreName = (id: number) =>
    [...(movieGenres.data ?? []), ...(tvGenres.data ?? [])].find((g) => g.id === id)?.name ?? "";

  const s = stats.data;
  const empty = s ? s.totals.episodes + s.totals.films === 0 : false;
  const top: GridItem[] = (s?.topTitles ?? []).map((t) => ({
    key: t.titleKey,
    kind: t.kind,
    title: t.title,
    year: null,
    posterPath: t.posterPath,
  }));
  const genres = (s?.topGenres ?? []).filter((g) => genreName(g.genreId)).slice(0, 6);
  const favourite =
    prefs.data?.showcase?.series[0] ?? prefs.data?.showcase?.movies[0] ?? s?.topTitles[0]?.titleKey;
  const banner = useBanner(favourite).data ?? null;
  const total = allTime.data?.totals;
  const seriesMinutes = s ? s.totals.minutes - s.totals.filmMinutes : 0;

  return (
    <div className="rise flex flex-col gap-10">
      <header className="relative flex flex-col">
        {/* A banner from a favourite's backdrop, fading into the page, behind the avatar. */}
        <div
          aria-hidden="true"
          className="relative -mx-5 -mt-6 h-36 overflow-hidden bg-surface-card lg:mx-0 lg:mt-0 lg:h-52 lg:rounded-xl"
        >
          {banner && (
            <FadeImg
              src={banner}
              alt=""
              shownClass="opacity-70"
              className="size-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-ground via-ground/40 to-transparent" />
        </div>
        <div className="relative -mt-12 flex flex-wrap items-end gap-5 lg:-mt-14 lg:px-6">
          <button
            type="button"
            onClick={() => setEditingPhoto(true)}
            aria-label={m.avatar_title()}
            className="group relative flex-none rounded-full outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span className="block rounded-full ring-4 ring-ground">
              <Avatar name={name} src={user?.image} large />
            </span>
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 flex size-8 items-center justify-center rounded-full bg-raised text-ink ring-2 ring-ground transition-transform duration-[var(--duration-fast)] group-hover:scale-110"
            >
              <Camera size={16} />
            </span>
          </button>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 className="t-large-title truncate">{name || m.nav_profile()}</h1>
            {user?.username && <p className="t-secondary text-ink-muted">@{user.username}</p>}
            {total && total.episodes + total.films > 0 && (
              <p className="t-meta text-ink-muted">
                {[
                  m.count_films({ count: total.films }),
                  m.count_episodes({ count: total.episodes }),
                  duration(total.minutes),
                ].join(" · ")}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/friends"
              className={`inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised px-4 t-label hover:bg-raised-2 ${focus}`}
            >
              <Users size={18} aria-hidden="true" />
              {friendCount === undefined
                ? m.friends_title()
                : m.profile_friends({ count: friendCount })}
            </Link>
            <Button variant="secondary" onPress={() => setSharing(true)}>
              <Share2 size={18} aria-hidden="true" />
              {m.public_share_profile()}
            </Button>
            <Link
              to="/settings"
              className={`inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised px-4 t-label hover:bg-raised-2 ${focus}`}
            >
              <Settings size={18} aria-hidden="true" />
              {m.settings_title()}
            </Link>
          </div>
        </div>
      </header>

      <Showcase />

      <section aria-label={m.profile_year({ year })} className="flex flex-col gap-4">
        <SectionHead title={m.profile_year({ year })} to="/stats" more={m.profile_all_stats()} />
        {stats.isPending ? (
          <div role="status" aria-label={m.stats_loading()} className="flex flex-col gap-3">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : !s ? (
          <ErrorState body={m.discover_unreachable()} onRetry={() => void stats.refetch()} />
        ) : empty ? (
          <EmptyState
            art="none"
            body={m.profile_year_empty()}
            action={{ to: "/discover", label: m.library_find() }}
          />
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <CountCard
                label={m.stats_time_watched()}
                to={s.totals.minutes}
                render={duration}
                animate={animate}
              />
              <CountCard
                label={m.stats_episodes()}
                to={s.totals.episodes}
                render={String}
                animate={animate}
              />
              <CountCard
                label={m.stats_films()}
                to={s.totals.films}
                render={String}
                animate={animate}
              />
              <CountCard
                label={m.stats_streak()}
                to={s.streaks.longest}
                render={(days) => m.stats_days({ days })}
                note={m.stats_streak_now({ days: s.streaks.current })}
                animate={animate}
              />
            </dl>
            <div className="rounded-xl bg-surface-card p-4">
              <Heatmap year={year} perDay={s.perDay} />
            </div>
            {(genres.length > 0 || (s.totals.filmMinutes > 0 && seriesMinutes > 0)) && (
              <div className="grid gap-4 lg:grid-cols-2">
                {genres.length > 0 && (
                  <div className="flex flex-col gap-3 rounded-xl bg-surface-card p-4">
                    <h3 className="t-label text-ink-muted">{m.stats_genres()}</h3>
                    <RankBars
                      items={genres.map((g) => ({
                        id: String(g.genreId),
                        label: genreName(g.genreId),
                        share: g.share,
                      }))}
                      animate={animate}
                    />
                  </div>
                )}
                {s.totals.filmMinutes > 0 && seriesMinutes > 0 && (
                  <div className="flex flex-col gap-3 rounded-xl bg-surface-card p-4">
                    <h3 className="t-label text-ink-muted">{m.stats_split()}</h3>
                    <Donut
                      parts={[
                        { id: "tv", label: m.kind_series(), value: seriesMinutes, tone: "chart" },
                        {
                          id: "movie",
                          label: m.kind_films(),
                          value: s.totals.filmMinutes,
                          tone: "heat-2",
                        },
                      ]}
                      caption={m.stats_split()}
                      total={{ label: m.stats_time_watched(), value: duration(s.totals.minutes) }}
                      format={duration}
                      animate={animate}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {top.length > 0 && <TitleRail title={m.stats_top_titles()} items={top} />}

      <Following />

      {(recent.pending || recent.items.length > 0) && (
        <TitleRail
          title={m.profile_recent()}
          items={recent.items}
          pending={recent.pending}
          action={
            <Link to="/library" className={moreLink}>
              {m.nav_library()}
            </Link>
          }
        />
      )}

      <section aria-label={m.lists_title()} className="flex flex-col gap-4">
        <SectionHead title={m.lists_title()} to="/lists" more={m.profile_all_lists()} />
        {lists.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : (lists.data ?? []).length === 0 ? (
          <EmptyState
            art="none"
            body={m.profile_lists_empty()}
            action={{ to: "/lists", label: m.lists_make() }}
          />
        ) : (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 xl:grid-cols-5">
            {(lists.data ?? []).slice(0, 5).map((l) => (
              <li key={l.id}>
                <Link
                  to="/lists/$id"
                  params={{ id: l.id }}
                  className={`flex flex-col gap-2 rounded-lg ${focus}`}
                >
                  <Cover posters={l.posters} />
                  <span className="t-row-title line-clamp-2">{l.name}</span>
                  <span className="t-meta -mt-1 text-ink-muted">
                    {m.lists_count({ count: l.count })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Sheet isOpen={sharing} onOpenChange={setSharing} title={m.public_share_profile()}>
        <PublicLink kind="profile" hint={m.public_link_profile_hint()} />
      </Sheet>
      <AvatarEditor
        isOpen={editingPhoto}
        onOpenChange={setEditingPhoto}
        current={user?.image ?? null}
      />
    </div>
  );
}
