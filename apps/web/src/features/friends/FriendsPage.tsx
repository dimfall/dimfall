// Friends: requests, invite links, finding people and the friend list.
import { PRODUCT_NAME } from "@dimfall/core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Share2 } from "lucide-react";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { canShareLinks, copyText, origin, shareLink } from "../../platform/index.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Button } from "../../ui/Button.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useDebounced } from "../browse/SearchBox.tsx";
import { type Person, useFriendActions, useFriends } from "./queries.ts";

function PersonRow({ p, children }: { p: Person; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <Avatar name={p.name} src={p.image} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="t-label truncate">{p.name}</span>
        {p.username && <span className="t-meta truncate text-ink-muted">@{p.username}</span>}
      </span>
      {children}
    </li>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="t-section-title">{title}</h2>
      <div className="card-sheen rounded-2xl bg-surface-card px-4 py-2">{children}</div>
    </section>
  );
}

/** Add a friend: exact username, or on a public instance an e-mail address too. */
function AddFriend({ byEmail }: { byEmail: boolean }) {
  const actions = useFriendActions();
  const toast = useToast();
  const [how, setHow] = useState<"username" | "email">("username");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function send() {
    const v = value.trim();
    if (!v) return;
    setBusy(true);
    setError(undefined);
    try {
      await actions.request(how === "email" ? { email: v } : { username: v.replace(/^@/, "") });
      setValue("");
      // For an address the answer is the same whether or not someone was found (privacy).
      toast.show({ message: how === "email" ? m.friends_sent_if_found() : m.friends_sent() });
    } catch (e) {
      const code = problemCode(e);
      setError(
        code === "no_such_user"
          ? m.friends_no_such_user()
          : code === "self"
            ? m.friends_self()
            : code === "already_friends"
              ? m.friends_already()
              : code === "too_many_requests"
                ? m.friends_too_many()
                : m.link_error(),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="flex flex-col gap-3 py-2"
    >
      {byEmail && (
        <Segmented
          label={m.friends_add_by()}
          value={how}
          onChange={(v) => {
            setHow(v as "username" | "email");
            setValue("");
            setError(undefined);
          }}
          options={[
            { value: "username", label: m.friends_by_username() },
            { value: "email", label: m.friends_by_email() },
          ]}
        />
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <TextField
          label={how === "email" ? m.friends_email_label() : m.friends_username_label()}
          hint={how === "email" ? m.friends_email_hint() : m.friends_username_hint()}
          error={error}
          value={value}
          onChange={setValue}
          type={how === "email" ? "email" : "text"}
          autoComplete="off"
          className="flex-1"
        />
        <Button type="submit" isDisabled={busy || !value.trim()} className="sm:mt-7">
          {m.friends_send()}
        </Button>
      </div>
    </Form>
  );
}

/** Public instance: a single-use link for a week, to share however you like. */
function InviteLink() {
  const actions = useFriendActions();
  const toast = useToast();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true);
    try {
      const inv = await actions.invite();
      const url = `${origin()}/friends/invite/${inv.token}`;
      setLink(url);
      toast.show({
        message: (await copyText(url)) ? m.friends_link_copied() : m.friends_link_made(),
      });
    } catch (e) {
      toast.show({
        message:
          problemCode(e) === "too_many_invites" ? m.friends_too_many_links() : m.link_error(),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 py-3">
      <p className="t-secondary text-ink-muted">{m.friends_invite_body()}</p>
      {link && (
        <input
          readOnly
          aria-label={m.friends_invite_link()}
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="min-h-12 w-full field px-4 t-secondary text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        />
      )}
      <div className="flex flex-wrap gap-2">
        {link && canShareLinks() && (
          <Button
            onPress={async () => {
              const r = await shareLink(
                link,
                m.friends_invite_share_title({ product: PRODUCT_NAME }),
              );
              if (r === "copied") toast.show({ message: m.friends_link_copied() });
            }}
          >
            <Share2 size={18} aria-hidden="true" />
            {m.share_link()}
          </Button>
        )}
        <Button variant="secondary" isDisabled={busy} onPress={() => void make()}>
          {link ? m.friends_invite_another() : m.friends_invite_make()}
        </Button>
      </div>
    </div>
  );
}

/** Self-hosted with everyone-connected off: find the people on this server by name. */
function SearchHere({ friendIds }: { friendIds: Set<string> }) {
  const actions = useFriendActions();
  const toast = useToast();
  const [q, setQ] = useState("");
  const term = useDebounced(q.trim(), 250);
  const found = useQuery({
    queryKey: ["friends", "search", term],
    enabled: term.length >= 2,
    queryFn: async () =>
      unwrap(await api.GET("/friends/search", { params: { query: { q: term } } })),
  });
  return (
    <div className="flex flex-col gap-2 py-2">
      <TextField
        label={m.friends_search_label()}
        hint={m.friends_search_hint()}
        value={q}
        onChange={setQ}
        autoComplete="off"
      />
      <ul className="flex flex-col divide-y divide-hairline">
        {(found.data?.items ?? [])
          .filter((p) => !friendIds.has(p.id))
          .map((p) => (
            <PersonRow key={p.id} p={p}>
              <Button
                variant="secondary"
                onPress={() =>
                  p.username &&
                  void actions
                    .request({ username: p.username })
                    .then(() => toast.show({ message: m.friends_sent() }))
                    .catch(() => toast.show({ message: m.link_error() }))
                }
              >
                {m.friends_add()}
              </Button>
            </PersonRow>
          ))}
      </ul>
    </div>
  );
}

/**
 * Friends: the people I watch with, requests both ways, and how to add someone. How
 * people are found is the server's to say (public instance: username, e-mail, invite link; self-hosted:
 * everyone is connected, or a search of the names here).
 */
/**
 * What friends watched lately: only friends who chose to share it. Nothing when nobody does, with
 * a line pointing to the switch in Settings so the feature can be found.
 */
function Feed() {
  const q = useQuery({
    queryKey: ["friends", "feed"],
    queryFn: async () => unwrap(await api.GET("/friends/feed")),
    staleTime: 60_000,
  });
  const items = q.data?.items ?? [];
  return (
    <Section title={m.feed_title()}>
      {items.length === 0 ? (
        <p className="py-3 t-secondary text-ink-muted">{m.feed_empty()}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {items.map((i) => (
            <li key={`${i.person.id}:${i.titleKey}`} className="flex items-center gap-3 py-3">
              <Avatar name={i.person.name} src={i.person.image} />
              <Link
                to="/title/$key"
                params={{ key: i.titleKey }}
                className="flex min-w-0 flex-1 flex-col rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="t-label truncate">{i.title}</span>
                <span className="t-meta truncate text-ink-muted">
                  {[
                    i.person.name,
                    i.titleKey.startsWith("tv:") ? m.count_episodes({ count: i.count }) : "",
                    agoLabel(i.at),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="pb-2 t-meta text-ink-muted">
        {m.feed_hint()}{" "}
        <Link
          to="/settings/$page"
          params={{ page: "friends" }}
          className="text-accent hover:underline"
        >
          {m.feed_settings()}
        </Link>
      </p>
    </Section>
  );
}

/** Friends: the list, requests and the ways to add people. */
export function FriendsPage() {
  const q = useFriends();
  const actions = useFriendActions();
  const toast = useToast();

  const act = (p: Promise<unknown>) => void p.catch(() => toast.show({ message: m.link_error() }));

  if (q.isPending) {
    return (
      <div role="status" aria-label={m.friends_loading()} className="flex flex-col gap-4">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <p role="alert" className="t-body text-ink-muted">
        {m.link_error()}
      </p>
    );
  }
  const d = q.data;
  const ids = new Set(d.friends.map((f) => f.id));

  return (
    <div className="rise flex flex-col gap-8">
      <div className="flex max-w-[720px] flex-col gap-2">
        <h1 className="t-large-title">{m.friends_title()}</h1>
        <p className="t-body text-ink-muted">
          {d.everyoneConnected ? m.friends_everyone_body() : m.friends_body()}
        </p>
      </div>

      {/* On a wide screen: what they watched, with the people beside it. */}
      <div
        className={`flex flex-col gap-8 ${d.friends.length > 0 ? "xl:grid xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start" : "max-w-[720px]"}`}
      >
        {(d.incoming.length > 0 || d.friends.length > 0) && (
          <div className="flex min-w-0 flex-col gap-8">
            {d.incoming.length > 0 && (
              <Section title={m.friends_incoming()}>
                <ul className="flex flex-col divide-y divide-hairline">
                  {d.incoming.map((p) => (
                    <PersonRow key={p.id} p={p}>
                      <div className="flex flex-none gap-2">
                        <Button onPress={() => act(actions.accept(p.id))}>
                          {m.friends_accept()}
                        </Button>
                        <Button variant="quiet" onPress={() => act(actions.remove(p.id))}>
                          {m.friends_decline()}
                        </Button>
                      </div>
                    </PersonRow>
                  ))}
                </ul>
              </Section>
            )}

            {d.friends.length > 0 && <Feed />}
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-8">
          <Section title={m.friends_list({ count: d.friends.length })}>
            {d.friends.length === 0 ? (
              <p className="py-3 t-secondary text-ink-muted">{m.friends_none()}</p>
            ) : (
              <ul className="grid grid-cols-1 gap-2 py-2 sm:grid-cols-2 xl:grid-cols-1">
                {d.friends.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-hover"
                  >
                    <Link
                      to="/friends/$userId"
                      params={{ userId: p.id }}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <Avatar name={p.name} src={p.image} />
                      <span className="flex min-w-0 flex-col">
                        <span className="t-label truncate">{p.name}</span>
                        {p.username && (
                          <span className="t-meta truncate text-ink-muted">@{p.username}</span>
                        )}
                      </span>
                    </Link>
                    {!d.everyoneConnected && (
                      <Button
                        variant="quiet"
                        aria-label={m.friends_remove_label({ name: p.name })}
                        onPress={() => act(actions.remove(p.id))}
                      >
                        {m.friends_remove()}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {!d.everyoneConnected && (
            <Section title={m.friends_add_title()}>
              <AddFriend byEmail={d.canAddByEmail} />
              {d.canSearch && <SearchHere friendIds={ids} />}
              {d.canInvite && <InviteLink />}
            </Section>
          )}

          {d.outgoing.length > 0 && (
            <Section title={m.friends_outgoing()}>
              <ul className="flex flex-col divide-y divide-hairline">
                {d.outgoing.map((p) => (
                  <PersonRow key={p.id} p={p}>
                    <Button variant="quiet" onPress={() => act(actions.remove(p.id))}>
                      {m.friends_cancel()}
                    </Button>
                  </PersonRow>
                ))}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
