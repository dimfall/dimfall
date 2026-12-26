// The notifications list, grouped by when they arrived.
import { PRODUCT_NAME } from "@dimfall/core";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useState } from "react";
import { api } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { agoLabel, episodeCode } from "../../lib.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Logo } from "../../ui/Logo.tsx";
import { MarkButton } from "../../ui/MarkButton.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { reasonLabel } from "../comments/reasons.ts";
import { useFriendActions } from "../friends/queries.ts";
import { keys } from "../tracking/keys.ts";
import { useMark } from "../tracking/useMark.tsx";
import { useMarkAllRead, useNotifications } from "./queries.ts";

type Item = NonNullable<
  ReturnType<typeof useNotifications>["data"]
>["pages"][number]["items"][number];

const SOCIAL = new Set([
  "friend_request",
  "friend_accepted",
  "together_request",
  "list_shared",
  "comment_moderated",
  "update_available",
]);

/** The words for a notification; the server stores data, the app says it (engineering §6). */
const sentence = (n: Item) => {
  const name = n.actor?.name ?? "";
  if (n.kind === "friend_request") return m.notif_friend_request({ name });
  if (n.kind === "friend_accepted") return m.notif_friend_accepted({ name });
  if (n.kind === "together_request") {
    const count = n.together?.count ?? 1;
    return count > 1
      ? m.notif_together_many({ name, title: n.title ?? "", count })
      : m.notif_together({ name, title: n.title ?? "" });
  }
  if (n.kind === "comment_moderated") {
    const reason = reasonLabel(n.moderation?.reason ?? "other");
    const title = n.title ?? "";
    if (n.moderation?.action === "ban") {
      return n.moderation.days
        ? m.notif_moderated_ban_days({ days: n.moderation.days, reason })
        : m.notif_moderated_ban({ reason });
    }
    return n.moderation?.action === "remove"
      ? m.notif_moderated_remove({ title, reason })
      : n.moderation?.action === "warn"
        ? m.notif_moderated_warn({ title, reason })
        : m.notif_moderated_hide({ title, reason });
  }
  if (n.kind === "list_shared") return m.notif_list_shared({ name, list: n.list?.name ?? "" });
  if (n.kind === "on_server") {
    return n.fromWatchlist ? m.notif_from_watchlist() : m.notif_on_server();
  }
  if (n.kind === "on_server_many" && n.server) {
    const [first = "", second = ""] = n.server.titles;
    const more = n.server.films + n.server.series - n.server.titles.length;
    return more > 0
      ? m.notif_many_more({ first, second, count: more })
      : m.notif_many_two({ first, second });
  }
  if (n.kind === "server_week" && n.server) {
    const { films, series } = n.server;
    const first = n.server.titles[0] ?? "";
    if (films && series) return m.notif_week_both({ films, series, first });
    return films ? m.notif_week_films({ films, first }) : m.notif_week_series({ series, first });
  }
  if (n.kind === "person_new") return m.notif_person_new({ name: n.person?.name ?? "" });
  if (n.kind === "update_available")
    return m.notif_update_available({ product: PRODUCT_NAME, version: n.update?.version ?? "" });
  if (n.kind === "year_review") return m.notif_year_review({ year: n.period ?? "" });
  const code = episodeCode(n.season ?? 0, n.number ?? 0);
  if (n.kind === "new_season") return m.notif_new_season({ season: n.season ?? 0 });
  if (n.kind === "returning") return m.notif_returning({ code });
  return m.notif_new_episode({ code });
};

/** What the row is about: a title, or several of them on my server. */
const heading = (n: Item) => {
  if (n.kind === "on_server_many" && n.server) {
    return m.notif_many_title({ count: n.server.films + n.server.series });
  }
  return n.kind === "server_week" ? m.notif_week_title() : n.title;
};
const goesTo = (n: Item, titleKey: string) =>
  n.kind === "on_server_many" || n.kind === "server_week"
    ? ({ to: "/discover", search: { tab: "server" } } as const)
    : ({ to: "/title/$key", params: { key: titleKey } } as const);

/** The list in three parts: today, the last seven days, and earlier (only those with items). */
function when(items: Item[]) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const week = today - 6 * 86_400_000;
  const at = (n: Item) => Date.parse(n.createdAt);
  return [
    { id: "today", label: m.notif_group_today(), items: items.filter((n) => at(n) >= today) },
    {
      id: "week",
      label: m.notif_group_week(),
      items: items.filter((n) => at(n) < today && at(n) >= week),
    },
    { id: "earlier", label: m.notif_group_earlier(), items: items.filter((n) => at(n) < week) },
  ].filter((g) => g.items.length > 0);
}

function Unread({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="flex flex-none items-center">
      <span aria-hidden="true" className="size-2.5 rounded-full bg-accent" />
      <span className="sr-only">{m.notif_unread()}</span>
    </span>
  );
}

/**
 * A friend event: who, what, and the answer right here (accept a request, approve a viewing).
 * Answered ones say how they were answered.
 */
function SocialItem({ n, onDone }: { n: Item; onDone: () => void }) {
  const actions = useFriendActions();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
      onDone();
    } catch {
      toast.show({ message: m.link_error() });
    } finally {
      setBusy(false);
    }
  };
  const actor = n.actor;
  const pendingFriend = n.kind === "friend_request";
  const together = n.kind === "together_request" ? n.together : null;
  return (
    <div className="-mx-2 flex items-start gap-4 rounded-lg px-2 py-2">
      {n.kind === "together_request" || n.kind === "comment_moderated" ? (
        <Poster path={n.posterPath} title="" size="row" />
      ) : actor ? (
        <Avatar name={actor.name} src={actor.image} />
      ) : (
        // From the app itself (a new version, say): its own mark, not an empty face.
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-raised">
          <Logo size={20} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="t-secondary">{sentence(n)}</span>
        <span className="t-meta text-ink-muted">{agoLabel(n.createdAt)}</span>
        {pendingFriend && actor && (
          <div className="flex flex-wrap gap-2">
            <Button isDisabled={busy} onPress={() => void run(() => actions.accept(actor.id))}>
              {m.friends_accept()}
            </Button>
            <Button
              variant="quiet"
              isDisabled={busy}
              onPress={() => void run(() => actions.remove(actor.id))}
            >
              {m.friends_decline()}
            </Button>
          </div>
        )}
        {together?.status === "pending" && (
          <div className="flex flex-wrap gap-2">
            <Button
              isDisabled={busy}
              onPress={() => void run(() => actions.answerTogether(together.ids, true))}
            >
              {m.together_approve()}
            </Button>
            <Button
              variant="quiet"
              isDisabled={busy}
              onPress={() => void run(() => actions.answerTogether(together.ids, false))}
            >
              {m.together_decline()}
            </Button>
          </div>
        )}
        {together && together.status !== "pending" && (
          <span className="t-meta text-ink-muted">
            {together.status === "approved" ? m.together_approved() : m.together_declined()}
          </span>
        )}
        {n.kind === "friend_accepted" && (
          <Link
            to="/friends"
            className="t-label text-accent outline-hidden focus-visible:underline"
          >
            {m.friends_title()}
          </Link>
        )}
        {n.kind === "update_available" && (
          <Link
            to="/settings/$page"
            params={{ page: "updates" }}
            className="t-label text-accent outline-hidden focus-visible:underline"
          >
            {m.notif_open_updates()}
          </Link>
        )}
        {n.kind === "year_review" && n.period && (
          <Link
            to="/review/$period"
            params={{ period: n.period }}
            className="t-label text-accent outline-hidden focus-visible:underline"
          >
            {m.notif_open_review()}
          </Link>
        )}
        {n.kind === "comment_moderated" && (
          <span className="t-meta text-ink-muted">
            {m.notif_moderated_object()}{" "}
            <Link
              to="/rules"
              className="text-accent outline-hidden hover:underline focus-visible:underline"
            >
              {m.comments_rules_link()}
            </Link>
          </span>
        )}
        {n.kind === "comment_moderated" && n.titleKey && (
          <Link
            to="/title/$key"
            params={{ key: n.titleKey }}
            className="t-label text-accent outline-hidden focus-visible:underline"
          >
            {m.notif_open_title()}
          </Link>
        )}
        {n.kind === "list_shared" && n.list && (
          <Link
            to="/lists/$id"
            params={{ id: n.list.id }}
            className="t-label text-accent outline-hidden focus-visible:underline"
          >
            {m.notif_open_list()}
          </Link>
        )}
      </div>
      <Unread show={!n.readAt} />
    </div>
  );
}

/** "Mark all read", where the list is shown (the panel's header or the page). */
/**
 * The notification list: newest first, unread ones marked. Opening one marks it
 * read and goes to the title. Episode names are never here: the list is outside the shield.
 * It lives in the bell's panel; the page exists for links from a push message.
 */
export function NotificationList({ onOpen }: { onOpen?: () => void }) {
  const client = useQueryClient();
  const { data, isPending, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useNotifications();
  const items = (data?.pages ?? []).flatMap((p) => p.items);
  const { mark } = useMark();
  // Notifications whose episode was marked here.
  const [marked, setMarked] = useState<Set<string>>(new Set());

  const read = async (body: { ids?: string[]; all?: boolean }) => {
    await api.POST("/notifications/read", { body }).catch(() => undefined);
    void client.invalidateQueries({ queryKey: keys.notifications });
  };

  return (
    <div className="flex flex-col gap-4">
      {isPending && (
        <ul aria-label={m.notif_loading()} className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-4 py-2">
              <Skeleton style={{ width: "var(--size-poster-row)", aspectRatio: "2 / 3" }} />
              <Skeleton className="h-5 w-2/3" />
            </li>
          ))}
        </ul>
      )}

      {isError && <ErrorState body={m.notif_error()} onRetry={() => void refetch()} />}

      {data && items.length === 0 && (
        <div className="flex max-w-[480px] flex-col gap-3">
          <h3 className="t-row-title">{m.notif_empty_title()}</h3>
          <p className="t-body text-ink-muted">{m.notif_empty_body()}</p>
        </div>
      )}

      {when(items).map((g) => (
        <section key={g.id} aria-label={g.label} className="flex flex-col gap-1">
          <h3 className="t-label text-ink-muted">{g.label}</h3>
          <ul className="flex flex-col gap-1">
            {g.items.map((n) => (
              <li key={n.id}>
                {SOCIAL.has(n.kind) || !n.titleKey ? (
                  <SocialItem
                    n={n}
                    onDone={() => {
                      if (!n.readAt) void read({ ids: [n.id] });
                    }}
                  />
                ) : (
                  <div className="-mx-2 flex items-center gap-2 rounded-lg px-2 hover:bg-hover">
                    <Link
                      {...goesTo(n, n.titleKey)}
                      onClick={() => {
                        if (!n.readAt) void read({ ids: [n.id] });
                        onOpen?.();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-4 rounded-lg py-2 outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span className={n.watched ? "opacity-60" : undefined}>
                        <Poster path={n.posterPath} title="" size="row" />
                      </span>
                      <span
                        className={`flex min-w-0 flex-1 flex-col gap-1 ${n.watched ? "text-ink-muted" : ""}`}
                      >
                        <span className="t-row-title line-clamp-2">{heading(n)}</span>
                        <span className="t-secondary">{sentence(n)}</span>
                        <span className="t-meta text-ink-muted">
                          {n.watched
                            ? `${m.status_watched()} · ${agoLabel(n.createdAt)}`
                            : agoLabel(n.createdAt)}
                        </span>
                      </span>
                      <Unread show={!n.readAt} />
                    </Link>
                    {/* Watched already, here or anywhere else: said, not offered a second time. */}
                    {n.watched && !marked.has(n.id) && (
                      <span
                        aria-hidden="true"
                        className="flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full bg-accent text-on-accent"
                      >
                        <Check size={22} strokeWidth={2.5} />
                      </span>
                    )}
                    {/* A new episode can be marked right here, as from Up Next. */}
                    {(!n.watched || marked.has(n.id)) &&
                      n.episodeId !== null &&
                      (n.kind === "new_episode" || n.kind === "returning") && (
                        <MarkButton
                          size="md"
                          done={marked.has(n.id)}
                          label={m.upnext_mark_label({
                            code: episodeCode(n.season ?? 0, n.number ?? 0),
                            title: n.title ?? "",
                          })}
                          onPress={() => {
                            if (marked.has(n.id) || !n.titleKey) return;
                            setMarked((cur) => new Set(cur).add(n.id));
                            if (!n.readAt) void read({ ids: [n.id] });
                            mark({
                              titleKey: n.titleKey,
                              items: [
                                {
                                  episodeId: n.episodeId,
                                  watchedAt: new Date().toISOString(),
                                  precision: "exact",
                                },
                              ],
                              message: m.upnext_marked_message({
                                code: episodeCode(n.season ?? 0, n.number ?? 0),
                                title: n.title ?? "",
                              }),
                              onUndo: () =>
                                setMarked((cur) => {
                                  const next = new Set(cur);
                                  next.delete(n.id);
                                  return next;
                                }),
                            });
                          }}
                        />
                      )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {hasNextPage && (
        <div>
          <Button
            variant="secondary"
            onPress={() => void fetchNextPage()}
            isDisabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? m.loading() : m.show_more()}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The page behind a push message's link; everywhere else the bell's panel shows the list. */
export function NotificationsPage() {
  const { unread, markAll } = useMarkAllRead();
  return (
    <div className="flex max-w-[640px] flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="t-large-title">{m.notif_title()}</h1>
        {unread > 0 && (
          <Button variant="secondary" onPress={() => void markAll()}>
            {m.notif_mark_all()}
          </Button>
        )}
      </div>
      <NotificationList />
    </div>
  );
}
