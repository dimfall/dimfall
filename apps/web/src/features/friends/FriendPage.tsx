import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ListVideo, Users } from "lucide-react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { FriendReviewCard } from "./FriendReviews.tsx";

const focus = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";

/**
 * A friend's page: who they are, how often we watched together, the lists they share with me and
 * what they wrote for friends. Nothing else of theirs is shown (their history stays theirs).
 */
export function FriendPage({ userId }: { userId: string }) {
  const q = useQuery({
    queryKey: ["friends", "profile", userId],
    queryFn: async () =>
      unwrap(await api.GET("/friends/{userId}", { params: { path: { userId } } })),
  });

  if (q.isPending) {
    return (
      <div role="status" aria-label={m.friends_loading()} className="flex flex-col gap-4">
        <Skeleton className="h-24 w-72" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <p role="alert" className="t-body text-ink-muted">
        {m.friend_not_found()}
      </p>
    );
  }
  const f = q.data;

  return (
    <div className="rise flex max-w-[960px] flex-col gap-10">
      <header className="flex flex-wrap items-center gap-5">
        <Avatar name={f.person.name} src={f.person.image} large />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="t-large-title truncate">{f.person.name}</h1>
          {f.person.username && <p className="t-secondary text-ink-muted">@{f.person.username}</p>}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="card-sheen flex flex-col gap-1 rounded-xl bg-surface-card p-4">
          <dd className="t-large-title">{f.watchedTogether}</dd>
          <dt className="flex items-center gap-1.5 t-secondary text-ink-muted">
            <Users size={16} aria-hidden="true" />
            {m.friend_watched_together()}
          </dt>
        </div>
        <div className="card-sheen flex flex-col gap-1 rounded-xl bg-surface-card p-4">
          <dd className="t-large-title">{f.lists.length}</dd>
          <dt className="flex items-center gap-1.5 t-secondary text-ink-muted">
            <ListVideo size={16} aria-hidden="true" />
            {m.friend_shared_lists()}
          </dt>
        </div>
        <div className="card-sheen flex flex-col gap-1 rounded-xl bg-surface-card p-4">
          <dd className="t-large-title">{f.reviews.length}</dd>
          <dt className="t-secondary text-ink-muted">{m.friend_reviews_count()}</dt>
        </div>
      </dl>

      {f.together.length > 0 && (
        <section aria-label={m.friend_together_titles()} className="flex flex-col gap-3">
          <h2 className="t-section-title">{m.friend_together_titles()}</h2>
          <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
            {f.together.map((x) => (
              <li key={x.titleKey} className="w-24 flex-none sm:w-28">
                <Link
                  to="/title/$key"
                  params={{ key: x.titleKey }}
                  className={`flex flex-col gap-1.5 rounded-md ${focus}`}
                >
                  <Poster path={x.posterPath} title={x.title} size="grid" />
                  <span className="t-meta line-clamp-1 text-ink">{x.title}</span>
                  <span className="t-micro text-ink-muted">{agoLabel(x.lastAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {f.lists.length > 0 && (
        <section aria-label={m.friend_shared_lists()} className="flex flex-col gap-3">
          <h2 className="t-section-title">{m.friend_shared_lists()}</h2>
          <ul className="flex flex-wrap gap-2">
            {f.lists.map((l) => (
              <li key={l.id}>
                <Link
                  to="/lists/$id"
                  params={{ id: l.id }}
                  className={`flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised px-4 t-label hover:bg-raised-2 ${focus}`}
                >
                  {l.name}
                  <span className="t-meta text-ink-muted">
                    {m.lists_count({ count: l.count })}
                    {l.role === "edit" ? ` · ${m.lists_share_edit()}` : ""}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label={m.friend_reviews()} className="flex flex-col gap-3">
        <h2 className="t-section-title">{m.friend_reviews()}</h2>
        {f.reviews.length === 0 ? (
          <p className="t-body max-w-[52ch] text-ink-muted">
            {m.friend_no_reviews({ name: f.person.name })}
          </p>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {f.reviews.map((r) => (
              <div key={`${r.titleKey}:${r.target}`} className="flex gap-3">
                <Link
                  to="/title/$key"
                  params={{ key: r.titleKey }}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="flex-none"
                >
                  <Poster path={r.posterPath} title="" size="row" />
                </Link>
                <div className="min-w-0 flex-1">
                  <FriendReviewCard
                    r={r}
                    showPerson={false}
                    heading={
                      <Link
                        to="/title/$key"
                        params={{ key: r.titleKey }}
                        className="t-label truncate outline-hidden hover:underline focus-visible:underline"
                      >
                        {r.title}
                      </Link>
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
