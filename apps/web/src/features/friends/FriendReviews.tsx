// Reviews a friend wrote for friends, and how they are labelled.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Star } from "lucide-react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { episodeCode, formatDate } from "../../lib.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { EMOJI } from "../tracking/ReactionPrompt.tsx";

/** One review a friend wrote for friends. */
export type FriendReview = NonNullable<
  ReturnType<typeof useFriendReviews>["data"]
>["items"][number];

/** The friends' reviews of a title. */
export const useFriendReviews = (key: string) =>
  useQuery({
    queryKey: ["friends", "reviews", key],
    queryFn: async () =>
      unwrap(await api.GET("/titles/{key}/friends", { params: { path: { key } } })),
    staleTime: 60_000,
  });

/** What a review is about: the whole title, a season, or one episode. */
export function aboutLabel(r: {
  target: string;
  season: number | null;
  episodeNumber: number | null;
}) {
  if (r.target.startsWith("episode:")) return episodeCode(r.season ?? 0, r.episodeNumber ?? 0);
  if (r.target.startsWith("season:")) return m.friends_review_season({ season: r.season ?? 0 });
  return "";
}

/** One friend's review: who, the stars and reaction, and the text behind the veil if it spoils. */
export function FriendReviewCard({
  r,
  showPerson = true,
  heading,
}: {
  r: FriendReview;
  showPerson?: boolean;
  /** Above the text instead of the person, e.g. the title on a friend's page. */
  heading?: React.ReactNode;
}) {
  const about = aboutLabel(r);
  return (
    <article className="card-sheen flex flex-col gap-3 rounded-2xl bg-surface-card p-4">
      <header className="flex items-center gap-3">
        {showPerson && <Avatar name={r.person.name} src={r.person.image} />}
        <div className="flex min-w-0 flex-1 flex-col">
          {heading ?? (
            <Link
              to="/friends/$userId"
              params={{ userId: r.person.id }}
              className="t-label truncate outline-hidden hover:underline focus-visible:underline"
            >
              {r.person.name}
            </Link>
          )}
          <span className="t-meta text-ink-muted">
            {[about, formatDate(r.updatedAt)].filter(Boolean).join(" · ")}
          </span>
        </div>
        <span className="flex flex-none items-center gap-2">
          {r.rating !== null && (
            <span className="flex items-center gap-1 t-label text-accent">
              <Star size={16} fill="currentColor" aria-hidden="true" />
              <span className="sr-only">{m.friends_review_rating()}</span>
              {r.rating}
            </span>
          )}
          {r.reaction && (
            <span aria-hidden="true" className="text-xl">
              {EMOJI[r.reaction as keyof typeof EMOJI]}
            </span>
          )}
        </span>
      </header>
      <Spoiler
        gated={r.review.containsSpoilers}
        label={m.friends_review_reveal({ name: r.person.name })}
      >
        <p className="t-body whitespace-pre-line">{r.review.text}</p>
      </Spoiler>
    </article>
  );
}

/**
 * On a title page: the friends I watched it with (approved "watched together"), as faces and one
 * line. Only what I was part of; a friend's own history is not shown. Nothing when there are none.
 */
export function WatchedTogether({ titleKey }: { titleKey: string }) {
  const q = useQuery({
    queryKey: ["friends", "together", titleKey],
    queryFn: async () =>
      unwrap(await api.GET("/titles/{key}/together", { params: { path: { key: titleKey } } })),
    staleTime: 60_000,
  });
  const items = q.data?.items ?? [];
  const [first, second] = items;
  if (!first) return null;
  const line =
    items.length === 1
      ? m.together_with_one({ name: first.person.name })
      : items.length === 2 && second
        ? m.together_with_two({ name: first.person.name, other: second.person.name })
        : m.together_with_more({ name: first.person.name, count: items.length - 1 });
  return (
    <section aria-label={m.together_title()} className="flex items-center gap-3">
      <ul className="flex flex-none -space-x-2">
        {items.slice(0, 4).map((i) => (
          <li key={i.person.id} className="rounded-full ring-2 ring-ground">
            <Link
              to="/friends/$userId"
              params={{ userId: i.person.id }}
              aria-label={m.together_open({ name: i.person.name, count: i.count })}
              className="block rounded-full outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Avatar name={i.person.name} src={i.person.image} />
            </Link>
          </li>
        ))}
      </ul>
      <p className="t-secondary text-ink-muted">{line}</p>
    </section>
  );
}

/** On a title page: what friends wrote about it. Not shown when nobody did. */
export function FriendReviews({ titleKey }: { titleKey: string }) {
  const q = useFriendReviews(titleKey);
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-label={m.friends_reviews_title()} className="flex flex-col gap-3">
      <h2 className="t-section-title">{m.friends_reviews_title()}</h2>
      <div className="grid gap-3 lg:grid-cols-2">
        {items.slice(0, 6).map((r) => (
          <FriendReviewCard key={`${r.person.id}:${r.target}`} r={r} />
        ))}
      </div>
    </section>
  );
}
