// One list: its titles, ordering by drag, sharing and a public link.
import { useNavigate } from "@tanstack/react-router";
import { Check, GripVertical, Users, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button as AriaButton,
  DropIndicator,
  Form,
  GridList,
  GridListItem,
  useDragAndDrop,
} from "react-aria-components";
import { problemStatus } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { storage } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useFriends } from "../friends/queries.ts";
import { PublicLink } from "../public/PublicLink.tsx";
import { useSession } from "../tracking/queries.ts";
import { useList, useListMutations } from "./queries.ts";

type Layout = "list" | "grid";
const LAYOUT = "list-layout";

/**
 * The order after dragging `moving` to just before or after `target` (React Aria's drop target).
 * Pure, so the rule is tested without a pointer.
 */
export function reordered(
  keys: string[],
  moving: string[],
  target: string,
  position: "before" | "after" | "on",
): string[] {
  if (moving.includes(target)) return keys;
  const rest = keys.filter((k) => !moving.includes(k));
  let at = rest.indexOf(target);
  if (at === -1) return keys;
  if (position === "after") at += 1;
  rest.splice(at, 0, ...keys.filter((k) => moving.includes(k)));
  return rest;
}

/** Share with friends: per friend not shared, view, or edit. */
function ShareSheet({
  listId,
  isOpen,
  onOpenChange,
  members,
  onChange,
}: {
  listId: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  members: { id: string; role: "view" | "edit" }[];
  onChange: (userId: string, role: "view" | "edit" | null) => void;
}) {
  const friends = useFriends().data?.friends ?? [];
  const roleOf = new Map(members.map((x) => [x.id, x.role]));
  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.lists_share()}>
      {friends.length === 0 ? (
        <p className="t-body text-ink-muted">{m.lists_share_no_friends()}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {friends.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 py-3">
              <span className="t-label min-w-0 flex-1 truncate">{f.name}</span>
              <Segmented
                label={m.lists_share_role({ name: f.name })}
                value={roleOf.get(f.id) ?? "none"}
                onChange={(v) => onChange(f.id, v === "none" ? null : (v as "view" | "edit"))}
                options={[
                  { value: "none", label: m.lists_share_none() },
                  { value: "view", label: m.lists_share_view() },
                  { value: "edit", label: m.lists_share_edit() },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      <PublicLink kind="list" target={listId} hint={m.public_link_list_hint()} />
      <div>
        <Button variant="secondary" onPress={() => onOpenChange(false)}>
          {m.lists_share_done()}
        </Button>
      </div>
    </Sheet>
  );
}

/**
 * One list: a header over the first title's backdrop with how much of it I have seen, then its
 * titles in my order as a list or a poster grid. Editors drag a title to move it (React Aria's
 * drag and drop: a pointer, touch, or the grip with Enter and the arrow keys, announced to screen
 * readers) and take titles off; the owner renames, shares or deletes the list.
 */
export function ListPage({ id }: { id: string }) {
  const q = useList(id);
  const { update, remove, add, removeItem, reorder, share } = useListMutations();
  const toast = useToast();
  const me = useSession().data?.user.id;
  const [sharing, setSharing] = useState(false);
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [layout, setLayout] = useState<Layout>(() =>
    storage.get(LAYOUT) === "grid" ? "grid" : "list",
  );
  // The order shown while a move is on its way to the server.
  const [order, setOrder] = useState<string[] | null>(null);
  const shown = useRef<string[]>([]);
  const editable = q.data !== undefined && q.data.role !== "view";
  const { dragAndDropHooks } = useDragAndDrop({
    isDisabled: !editable,
    getItems: (keys) => [...keys].map((k) => ({ "text/plain": String(k) })),
    onReorder(e) {
      if (e.target.dropPosition === "on") return;
      const next = reordered(
        shown.current,
        [...e.keys].map(String),
        String(e.target.key),
        e.target.dropPosition,
      );
      setOrder(next);
      reorder.mutate({ id, keys: next }, { onSettled: () => setOrder(null) });
    },
    renderDropIndicator: (target) => (
      <DropIndicator
        target={target}
        className="rounded-full outline-hidden data-[drop-target]:h-0.5 data-[drop-target]:bg-accent"
      />
    ),
  });

  if (q.isPending) return <Skeleton className="h-48 w-full" />;
  if (q.isError || !q.data) {
    // Gone (or never shared with me) is said plainly; anything else can be tried again.
    return problemStatus(q.error) === 404 ? (
      <EmptyState
        title={m.lists_not_found()}
        body={m.lists_not_found_body()}
        action={{ to: "/lists", label: m.lists_title() }}
      />
    ) : (
      <ErrorState body={m.lists_unreachable()} onRetry={() => void q.refetch()} />
    );
  }
  const list = q.data;
  const byKey = new Map(list.items.map((i) => [i.key, i]));
  const items = order
    ? order.flatMap((k) => {
        const it = byKey.get(k);
        return it ? [it] : [];
      })
    : list.items;
  shown.current = items.map((i) => i.key);
  const owner = list.role === "owner";
  const editor = list.role !== "view";
  // Taking a title off can be undone: it goes back on, in its old place.
  const takeOff = (it: { key: string; title: string }) => {
    const order = list.items.map((x) => x.key);
    removeItem.mutate({ id, titleKey: it.key });
    toast.show({
      message: m.lists_removed({ title: it.title }),
      actionLabel: m.undo(),
      onAction: () =>
        void add
          .mutateAsync({ id, titleKey: it.key })
          .then(() => reorder.mutateAsync({ id, keys: order }))
          .catch(() => toast.show({ message: m.lists_undo_failed() })),
    });
  };
  const hero = list.items.find((i) => i.backdropPath);
  const seen = list.items.filter((i) => i.watched).length;
  const seenShare = list.count ? seen / list.count : 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="relative -mx-5 -mt-6 lg:mx-0 lg:mt-0">
        {hero && (
          <div className="relative h-44 overflow-hidden lg:h-64 lg:rounded-xl">
            <FadeImg
              src={imageUrl(hero.backdropPath, "w1280") ?? ""}
              alt=""
              shownClass="opacity-70"
              className="size-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[var(--c-ground)] via-[var(--c-ground)]/40 to-transparent" />
          </div>
        )}
        <div
          className={`relative z-10 flex flex-col gap-2 px-5 lg:px-6 ${hero ? "-mt-16 lg:-mt-20" : "pt-6"}`}
        >
          <h1 className="t-large-title lg:t-display-hero break-words">{list.name}</h1>
          {list.description && (
            <p className="t-body max-w-[68ch] text-ink-muted">{list.description}</p>
          )}
          <p className="t-meta text-ink-muted">
            {[
              m.lists_count({ count: list.count }),
              list.owner
                ? list.role === "edit"
                  ? m.lists_shared_edit({ name: list.owner.name })
                  : m.lists_shared_view({ name: list.owner.name })
                : list.members.length
                  ? m.lists_shared_with({ count: list.members.length })
                  : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {list.count > 0 && (
            <div className="flex max-w-md flex-col gap-1.5">
              <p className="t-secondary">{m.lists_seen({ seen, count: list.count })}</p>
              <div
                role="img"
                aria-label={m.lists_seen_percent({ percent: Math.round(seenShare * 100) })}
                className="h-1.5 overflow-hidden rounded-full bg-track"
              >
                <div
                  className="h-full w-full rounded-full bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
                  style={{ transform: `translateX(${(seenShare - 1) * 100}%)` }}
                />
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {owner ? (
              <>
                <Button onPress={() => setSharing(true)}>
                  <Users size={18} aria-hidden="true" />
                  {m.lists_share()}
                </Button>
                <Button
                  variant="secondary"
                  onPress={() => {
                    setName(list.name);
                    setDescription(list.description);
                    setEditing(true);
                  }}
                >
                  {m.lists_edit()}
                </Button>
                <Button variant="quiet" onPress={() => setConfirming(true)}>
                  {m.lists_delete()}
                </Button>
              </>
            ) : (
              me && (
                <Button
                  variant="quiet"
                  onPress={() =>
                    share.mutate(
                      { id, userId: me, role: null },
                      { onSuccess: () => void navigate({ to: "/lists" }) },
                    )
                  }
                >
                  {m.lists_leave()}
                </Button>
              )
            )}
          </div>
        </div>
      </header>

      {list.items.length === 0 ? (
        <EmptyState
          art="none"
          body={m.lists_list_empty()}
          action={{ to: "/discover", label: m.library_find() }}
        />
      ) : (
        <section aria-label={m.lists_titles()} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label={m.diary_layout()}
              value={layout}
              onChange={(v) => {
                setLayout(v);
                storage.set(LAYOUT, v);
              }}
              options={[
                { value: "list", label: m.diary_list() },
                { value: "grid", label: m.diary_grid() },
              ]}
            />
            {editor && <p className="t-meta text-ink-muted">{m.lists_drag_hint()}</p>}
          </div>
          <GridList
            aria-label={m.lists_titles()}
            items={items}
            layout={layout === "grid" ? "grid" : "stack"}
            dragAndDropHooks={dragAndDropHooks}
            onAction={(key) => void navigate({ to: "/title/$key", params: { key: String(key) } })}
            className={
              layout === "grid"
                ? "grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-x-6 xl:grid-cols-7"
                : "flex flex-col divide-y divide-hairline"
            }
          >
            {(it) => {
              const i = items.indexOf(it);
              const badge = it.watched && (
                <span className="flex size-6 items-center justify-center rounded-full bg-accent text-on-accent shadow-float">
                  <Check size={14} strokeWidth={3} aria-hidden="true" />
                </span>
              );
              const grip = editor && (
                <AriaButton
                  slot="drag"
                  aria-label={m.lists_drag({ title: it.title })}
                  className="flex size-[var(--size-tap)] flex-none cursor-grab items-center justify-center rounded-full text-ink-muted outline-hidden hover:text-ink data-[focus-visible]:outline-2 data-[focus-visible]:outline-accent"
                >
                  <GripVertical size={18} aria-hidden="true" />
                </AriaButton>
              );
              return (
                <GridListItem
                  id={it.key}
                  textValue={it.title}
                  className="group cursor-pointer rounded-lg outline-hidden transition-opacity duration-[var(--duration-fast)] data-[dragging]:opacity-40 data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-accent"
                >
                  {layout === "grid" ? (
                    <div className="flex flex-col gap-2">
                      <span className="relative block">
                        <Poster
                          path={it.posterPath}
                          title={it.title}
                          size="grid"
                          {...(it.progress !== null && it.progress > 0 && !it.watched
                            ? { progress: it.progress }
                            : {})}
                        />
                        {badge && <span className="absolute top-1.5 right-1.5">{badge}</span>}
                        {editor && (
                          <AriaButton
                            aria-label={m.lists_remove_title({ title: it.title })}
                            onPress={() => takeOff(it)}
                            className="absolute top-1 left-1 flex size-[var(--size-tap)] items-center justify-center rounded-full bg-ground/70 text-ink outline-hidden hover:bg-ground/90 data-[focus-visible]:outline-2 data-[focus-visible]:outline-accent"
                          >
                            <X size={18} aria-hidden="true" />
                          </AriaButton>
                        )}
                        {grip && (
                          <span className="absolute bottom-1 left-1 rounded-full bg-ground/70">
                            {grip}
                          </span>
                        )}
                      </span>
                      <span className="t-row-title line-clamp-2">{it.title}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 py-3 group-hover:bg-hover lg:px-2">
                      {grip}
                      <span className="w-6 flex-none text-right t-secondary text-ink-muted">
                        {i + 1}
                      </span>
                      <span className="relative flex-none">
                        <Poster
                          path={it.posterPath}
                          title={it.title}
                          size="row"
                          {...(it.progress !== null && it.progress > 0 && !it.watched
                            ? { progress: it.progress }
                            : {})}
                        />
                        {badge && <span className="absolute -top-1.5 -right-1.5">{badge}</span>}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="t-row-title line-clamp-2">{it.title}</span>
                        <span className="t-meta text-ink-muted">
                          {[
                            it.year,
                            it.kind === "tv" ? m.kind_series() : m.kind_film(),
                            it.watched ? m.lists_seen_one() : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      {editor && (
                        <AriaButton
                          aria-label={m.lists_remove_title({ title: it.title })}
                          onPress={() => takeOff(it)}
                          className="flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:text-ink data-[focus-visible]:outline-2 data-[focus-visible]:outline-accent"
                        >
                          <X size={18} aria-hidden="true" />
                        </AriaButton>
                      )}
                    </div>
                  )}
                </GridListItem>
              );
            }}
          </GridList>
        </section>
      )}

      {owner && (
        <ShareSheet
          listId={id}
          isOpen={sharing}
          onOpenChange={setSharing}
          members={list.members}
          onChange={(userId, role) => share.mutate({ id, userId, role })}
        />
      )}

      <Sheet isOpen={editing} onOpenChange={setEditing} title={m.lists_edit()}>
        <Form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate({ id, name, description }, { onSuccess: () => setEditing(false) });
          }}
        >
          <TextField label={m.lists_new_name()} value={name} onChange={setName} isRequired />
          <TextField label={m.lists_description()} value={description} onChange={setDescription} />
          <div className="flex gap-3">
            <Button type="submit" isDisabled={update.isPending || name.trim() === ""}>
              {m.lists_save()}
            </Button>
            <Button variant="quiet" onPress={() => setEditing(false)}>
              {m.cancel()}
            </Button>
          </div>
        </Form>
      </Sheet>

      <Sheet isOpen={confirming} onOpenChange={setConfirming} title={m.lists_delete_title()}>
        <p className="t-body text-ink-muted">{m.lists_delete_body({ name: list.name })}</p>
        <div className="flex gap-3">
          <Button
            variant="danger"
            onPress={() => remove.mutate(id, { onSuccess: () => void navigate({ to: "/lists" }) })}
            isDisabled={remove.isPending}
          >
            {m.lists_delete_confirm()}
          </Button>
          <Button variant="quiet" onPress={() => setConfirming(false)}>
            {m.cancel()}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
