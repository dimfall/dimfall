// The page a public link opens, readable without an account.
import { PRODUCT_NAME } from "@dimfall/core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Film, Star } from "lucide-react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Wordmark } from "../../ui/Logo.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { aboutLabel } from "../friends/FriendReviews.tsx";
import { StoryViewer } from "../stats/Review.tsx";
import { periodLabel, storyCards } from "../stats/story.ts";
import { EMOJI } from "../tracking/ReactionPrompt.tsx";

type View = Awaited<ReturnType<typeof load>>;
const load = async (id: string) =>
  unwrap(await api.GET("/public/{id}", { params: { path: { id } } }));

/** Images for a visitor without an account come through with the link (the server checks it). */
const imageOf = (link: string) => (path: string | null, size: "w342" | "w780" | "w1280") => {
  const url = imageUrl(path, size);
  return url ? `${url}?link=${encodeURIComponent(link)}` : null;
};

/** A year in review or a month recap, as its story cards; nothing to do but look. */
function RecapView({ v, img }: { v: View; img: ReturnType<typeof imageOf> }) {
  const r = v.recap;
  if (!r) return null;
  const genres = new Map(r.topGenres.map((g) => [g.genreId, g.name]));
  const cards = storyCards(r, r.period, (id) => genres.get(id) ?? "");
  return (
    <div className="flex flex-col gap-6">
      <h1 className="t-large-title text-center">
        {m.public_recap({ name: v.by.name, period: periodLabel(r.period) })}
      </h1>
      <StoryViewer
        cards={cards}
        label={periodLabel(r.period)}
        img={(path, size) => img(path, size === "w185" ? "w342" : size)}
      />
    </div>
  );
}

function PosterImage({ src, title }: { src: string | null; title: string }) {
  return (
    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-md bg-raised-2">
      {src ? (
        <img src={src} alt={title} loading="lazy" className="size-full object-cover" />
      ) : (
        <div className="flex size-full items-center justify-center text-ink-muted">
          <Film size={28} strokeWidth={1.5} aria-hidden="true" />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 rounded-md shadow-[inset_0_0_0_1px_var(--c-poster-edge)]" />
    </div>
  );
}

function Stars({ value }: { value: number }) {
  return (
    <span className="flex items-center gap-1 t-label text-accent">
      <Star size={18} fill="currentColor" aria-hidden="true" />
      <span className="sr-only">{m.public_rating()}</span>
      {value}
    </span>
  );
}

type Review = NonNullable<View["review"]>;

function ReviewBlock({ r, img, by }: { r: Review; img: ReturnType<typeof imageOf>; by: string }) {
  const about = aboutLabel(r);
  return (
    <article className="card-sheen flex gap-4 rounded-2xl bg-surface-card p-4 lg:p-5">
      <div className="w-20 flex-none lg:w-28">
        <PosterImage src={img(r.posterPath, "w342")} title={r.title} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="t-section-title">{r.title}</h2>
          <span className="t-meta text-ink-muted">
            {[r.year, about, formatDate(r.updatedAt)].filter(Boolean).join(" · ")}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {r.rating !== null && <Stars value={r.rating} />}
          {r.reaction && (
            <span aria-hidden="true" className="text-xl">
              {EMOJI[r.reaction as keyof typeof EMOJI]}
            </span>
          )}
        </div>
        <Spoiler gated={r.containsSpoilers} label={m.public_review_reveal({ name: by })}>
          <p className="t-body whitespace-pre-line">{r.text}</p>
        </Spoiler>
      </div>
    </article>
  );
}

function ListView({ v, img }: { v: View; img: ReturnType<typeof imageOf> }) {
  const list = v.list;
  if (!list) return null;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <p className="t-micro uppercase tracking-[0.12em] text-accent">
          {m.public_list_by({ name: v.by.name })}
        </p>
        <h1 className="t-large-title lg:t-display-hero">{list.name}</h1>
        {list.description && (
          <p className="t-body max-w-[60ch] text-ink-muted">{list.description}</p>
        )}
        <p className="t-meta text-ink-muted">{m.lists_count({ count: list.items.length })}</p>
      </div>
      <ol className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
        {list.items.map((it) => (
          <li key={it.key} className="flex min-w-0 flex-col gap-2">
            <PosterImage src={img(it.posterPath, "w342")} title={it.title} />
            <span className="t-label line-clamp-2">{it.title}</span>
            <span className="t-meta -mt-1 text-ink-muted">
              {[it.year, it.kind === "tv" ? m.kind_series() : m.kind_film()]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ReviewView({ v, img }: { v: View; img: ReturnType<typeof imageOf> }) {
  const r = v.review;
  if (!r) return null;
  const backdrop = img(r.backdropPath, "w1280");
  return (
    <div className="flex flex-col gap-6">
      {backdrop && (
        <div className="relative -mx-5 h-56 overflow-hidden lg:mx-0 lg:h-80 lg:rounded-2xl">
          <img src={backdrop} alt="" className="size-full object-cover opacity-70" />
          <div className="absolute inset-0 bg-gradient-to-t from-ground to-transparent" />
        </div>
      )}
      <p className="t-micro uppercase tracking-[0.12em] text-accent">
        {m.public_review_by({ name: v.by.name })}
      </p>
      <ReviewBlock r={r} img={img} by={v.by.name} />
    </div>
  );
}

function ProfileView({ v, img }: { v: View; img: ReturnType<typeof imageOf> }) {
  const p = v.profile;
  if (!p) return null;
  const hours = Math.round(p.totals.minutes / 60);
  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-center gap-5">
        <Avatar name={v.by.name} large />
        <div className="flex flex-col gap-1">
          <h1 className="t-large-title">{v.by.name}</h1>
          <p className="t-secondary text-ink-muted">{m.public_since({ year: p.memberSince })}</p>
        </div>
      </header>

      <section aria-label={m.public_year({ year: p.year })} className="flex flex-col gap-3">
        <h2 className="t-section-title">{m.public_year({ year: p.year })}</h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            [m.stats_hours({ hours }), m.stats_time_watched()],
            [String(p.totals.episodes), m.stats_episodes()],
            [String(p.totals.films), m.stats_films()],
            [String(p.totals.titles), m.stats_titles()],
          ].map(([value, label]) => (
            <div
              key={label}
              className="card-sheen flex flex-col gap-1 rounded-xl bg-surface-card p-4"
            >
              <dd className="t-large-title">{value}</dd>
              <dt className="t-secondary text-ink-muted">{label}</dt>
            </div>
          ))}
        </dl>
      </section>

      {p.showcase.length > 0 && (
        <section aria-label={m.public_showcase()} className="flex flex-col gap-3">
          <h2 className="t-section-title">{m.public_showcase()}</h2>
          <ol className="grid grid-cols-4 gap-3 lg:grid-cols-8">
            {p.showcase.map((t) => (
              <li key={t.key} className="flex min-w-0 flex-col gap-2">
                <PosterImage src={img(t.posterPath, "w342")} title={t.title} />
                <span className="t-label line-clamp-2">{t.title}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {p.topTitles.length > 0 && (
        <section aria-label={m.stats_top_titles()} className="flex flex-col gap-3">
          <h2 className="t-section-title">{m.stats_top_titles()}</h2>
          <ol className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {p.topTitles.map((t) => (
              <li key={t.key} className="flex min-w-0 flex-col gap-2">
                <PosterImage src={img(t.posterPath, "w342")} title={t.title} />
                <span className="t-label line-clamp-2">{t.title}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {p.lists.length > 0 && (
        <section aria-label={m.lists_title()} className="flex flex-col gap-3">
          <h2 className="t-section-title">{m.lists_title()}</h2>
          <ul className="flex flex-wrap gap-2">
            {p.lists.map((l) => (
              <li key={l.link}>
                <Link
                  to="/p/$id"
                  params={{ id: l.link }}
                  className="flex min-h-[var(--size-tap)] items-center rounded-full bg-raised px-4 t-label outline-hidden hover:bg-raised-2 focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {l.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {p.reviews.length > 0 && (
        <section aria-label={m.friend_reviews()} className="flex flex-col gap-3">
          <h2 className="t-section-title">{m.friend_reviews()}</h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {p.reviews.map((r) => (
              <ReviewBlock key={`${r.titleKey}:${r.target}`} r={r} img={img} by={v.by.name} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * A public link: a list, a review or a profile someone shared, readable without an
 * account. Only what was shared is here; titles are not links, since the rest needs an account.
 */
export function PublicPage({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["public", id], queryFn: () => load(id), retry: false });
  const img = imageOf(id);

  return (
    <div className="app-glow flex min-h-dvh flex-col bg-ground text-ink">
      <header className="flex items-center gap-3 px-5 pb-3 pt-[calc(var(--space-4)+env(safe-area-inset-top))] lg:px-10">
        <Wordmark className="t-section-title" />
      </header>
      <main className="rise mx-auto w-full max-w-[1280px] flex-1 px-5 pb-16 pt-4 lg:px-10">
        {q.isPending ? (
          <div role="status" aria-label={m.public_loading()} className="flex flex-col gap-4">
            <Skeleton className="h-10 w-72" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : q.isError || !q.data ? (
          <div className="flex max-w-[480px] flex-col gap-3 py-10">
            <h1 className="t-large-title">{m.public_gone_title()}</h1>
            <p className="t-body text-ink-muted">{m.public_gone_body()}</p>
          </div>
        ) : q.data.kind === "list" ? (
          <ListView v={q.data} img={img} />
        ) : q.data.kind === "review" ? (
          <ReviewView v={q.data} img={img} />
        ) : q.data.kind === "recap" ? (
          <RecapView v={q.data} img={img} />
        ) : (
          <ProfileView v={q.data} img={img} />
        )}
      </main>
      <footer className="border-t border-hairline px-5 py-8 lg:px-10">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4">
          <p className="t-secondary text-ink-muted">{m.public_cta_body({ name: PRODUCT_NAME })}</p>
          <Link
            to="/"
            className="inline-flex min-h-[var(--size-tap)] items-center rounded-full bg-accent px-6 t-label text-on-accent outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {m.public_cta({ name: PRODUCT_NAME })}
          </Link>
        </div>
      </footer>
    </div>
  );
}
