// Public comments on a title, with replies, reporting and blocking (ADR 0022).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button as AriaButton, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { usePublicComments } from "../../app/instance.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Spoiler } from "../../ui/Spoiler.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useLegal } from "../legal/LegalPages.tsx";
import { ReportSheet } from "./ReportSheet.tsx";
import { reasonLabel } from "./reasons.ts";

type Item = NonNullable<ReturnType<typeof useThread>["data"]>["items"][number];
type Scope = "friends" | "public";

const useThread = (target: string, scope: Scope) =>
  useQuery({
    queryKey: ["comments", target, scope],
    queryFn: async () =>
      unwrap(
        await api.GET("/comments/{target}", {
          params: { path: { target }, query: { scope } },
        }),
      ),
    staleTime: 30_000,
  });

const failMessage = (code: string | undefined) =>
  code === "too_many"
    ? m.comments_too_many()
    : code === "too_new"
      ? m.comments_too_new()
      : code === "no_links"
        ? m.comments_no_links()
        : code === "not_watched"
          ? m.comments_watch_first()
          : code === "banned"
            ? m.comments_banned()
            : m.comments_failed();

/** The name over a comment: "You", the person, or a neutral word when there is nobody. */
const nameOf = (c: Item) => (c.mine ? m.comments_you() : (c.person?.name ?? m.comments_someone()));

/** The box to write in: a comment, or a reply when `parentId` is set. */
function Composer({
  titleKey,
  target,
  scope,
  parentId,
  autoFocus,
  onDone,
}: {
  titleKey: string;
  target: string;
  scope: Scope;
  parentId?: string;
  autoFocus?: boolean;
  onDone?: () => void;
}) {
  const client = useQueryClient();
  const online = useOnline();
  const id = useId();
  const [text, setText] = useState("");
  const [spoilers, setSpoilers] = useState(false);
  // A new comment starts as a button (the box would dominate the sheet); a reply opens at once.
  const [expanded, setExpanded] = useState(Boolean(parentId));
  // Shown right here: a reader hears it, and nothing can cover it.
  const [error, setError] = useState<string | null>(null);
  const post = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST("/comments", {
          body: {
            titleKey,
            target,
            text: text.trim(),
            containsSpoilers: spoilers,
            scope,
            ...(parentId ? { parentId } : {}),
          },
        }),
      ),
    onSuccess: () => {
      setText("");
      setSpoilers(false);
      setError(null);
      void client.invalidateQueries({ queryKey: ["comments", target] });
      onDone?.();
    },
    onError: (e) => setError(failMessage(problemCode(e))),
  });
  if (!expanded) {
    return (
      <Button variant="secondary" onPress={() => setExpanded(true)} className="self-start">
        {m.comments_write_label()}
      </Button>
    );
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && online) post.mutate();
      }}
    >
      <label htmlFor={id} className="t-label">
        {parentId ? m.comments_reply_label() : m.comments_write_label()}
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        rows={parentId ? 2 : 3}
        maxLength={2000}
        // biome-ignore lint/a11y/noAutofocus: the person just pressed Reply, so this is where they go
        autoFocus={autoFocus || !parentId}
        className="w-full resize-y field p-3 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
      />
      {error && (
        <p role="alert" className="t-secondary text-danger">
          {error}
        </p>
      )}
      {!online && <p className="t-secondary text-ink-muted">{m.comments_offline()}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-h-[var(--size-tap)] items-center gap-3 t-secondary">
          <input
            type="checkbox"
            checked={spoilers}
            onChange={(e) => setSpoilers(e.target.checked)}
            className="size-5 accent-[var(--c-accent)]"
          />
          {m.opinion_spoilers()}
        </label>
        <Button type="submit" isDisabled={!text.trim() || post.isPending || !online}>
          {m.comments_post()}
        </Button>
      </div>
    </form>
  );
}

function Row({
  c,
  gated,
  reply,
  contact,
  replying,
  onReply,
  onReport,
  onBlock,
  onRemove,
}: {
  c: Item;
  gated: boolean;
  reply: boolean;
  /** Where to object to a moderator's decision (the legal contact address). */
  contact: string;
  replying?: boolean;
  onReply?: (() => void) | undefined;
  /** Public comments of others can be reported, and their writers blocked. */
  onReport?: (() => void) | undefined;
  onBlock?: (() => void) | undefined;
  onRemove: () => void;
}) {
  if (c.removed) {
    return (
      <p className={`py-2 t-secondary italic text-ink-muted ${reply ? "ml-8" : ""}`}>
        {m.comments_removed()}
      </p>
    );
  }
  const name = nameOf(c);
  return (
    <div className={`flex gap-3 py-3 ${reply ? "ml-8" : ""}`}>
      <Avatar name={name} src={c.person?.image} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="t-meta text-ink-muted">
          <span className="t-label text-ink">{name}</span> · {agoLabel(c.createdAt)}
        </p>
        <div className={c.hidden ? "opacity-60" : ""}>
          <Spoiler
            gated={gated || c.containsSpoilers}
            label={m.comments_reveal({ name })}
            className="w-full"
          >
            <span className="t-body whitespace-pre-line break-words">{c.text}</span>
          </Spoiler>
        </div>
        {c.hidden && (
          <p className="t-meta text-danger">
            {c.hidden.by === "auto"
              ? m.comments_under_review()
              : m.comments_hidden({
                  reason: reasonLabel(c.hidden.reason ?? "other"),
                  email: contact,
                })}{" "}
            <Link to="/rules" className="text-accent hover:underline">
              {m.comments_rules_link()}
            </Link>
          </p>
        )}
        <div className="-ml-3 flex flex-wrap gap-1">
          {onReply && (
            <Button
              variant="quiet"
              onPress={onReply}
              aria-label={m.comments_reply_to({ name })}
              aria-expanded={replying ?? false}
            >
              {m.comments_reply()}
            </Button>
          )}
          {(onReport || onBlock) && !c.mine && (
            // Report and Block are rare: behind one "…" button, so a thread stays calm (ADR 0022 §7).
            <MenuTrigger>
              <AriaButton
                aria-label={m.comments_more({ name })}
                className="flex size-[var(--size-tap)] items-center justify-center rounded-full text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <MoreHorizontal size={20} aria-hidden="true" />
              </AriaButton>
              <Popover
                placement="bottom start"
                className="fade-in z-60 min-w-48 rounded-xl bg-raised-2 p-1 shadow-float outline-hidden"
              >
                <Menu
                  className="flex flex-col outline-hidden"
                  onAction={(key) => (key === "report" ? onReport?.() : onBlock?.())}
                >
                  {onReport && (
                    <MenuItem
                      id="report"
                      className="flex min-h-[var(--size-tap)] cursor-pointer items-center rounded-lg px-3 t-body outline-hidden data-[focused]:bg-hover data-[focused]:outline-2 data-[focused]:-outline-offset-2 data-[focused]:outline-accent"
                    >
                      {m.comments_report()}
                    </MenuItem>
                  )}
                  {onBlock && c.person && (
                    <MenuItem
                      id="block"
                      className="flex min-h-[var(--size-tap)] cursor-pointer items-center rounded-lg px-3 t-body outline-hidden data-[focused]:bg-hover data-[focused]:outline-2 data-[focused]:-outline-offset-2 data-[focused]:outline-accent"
                    >
                      {m.comments_block_named({ name })}
                    </MenuItem>
                  )}
                </Menu>
              </Popover>
            </MenuTrigger>
          )}
          {c.mine && (
            <ConfirmButton
              label={m.comments_remove()}
              armedLabel={m.comments_remove_confirm()}
              onConfirm={onRemove}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** Two rows shaped like comments, so the switch between friends and everyone does not jump. */
function RowsSkeleton() {
  return (
    <div role="status" aria-label={m.comments_loading()} className="flex flex-col gap-4 py-2">
      {[0, 1].map((i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-8 flex-none rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-4 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Comments on an episode or a film (ADR 0021 and 0022): among friends, and on a public instance
 * also for everyone. Oldest first, with replies one level deep. Text sits behind the spoiler veil
 * when the shield is on and I have not watched it, or when the writer marked it. An erased comment
 * that has replies stays as an empty line so the replies keep their place.
 */
export function Comments({
  titleKey,
  target,
  gated,
  watched,
}: {
  titleKey: string;
  target: string;
  /** The spoiler shield is on and I have not watched this. */
  gated: boolean;
  /** I marked it as watched: writing for everyone needs that (ADR 0022). */
  watched: boolean;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const everyone = usePublicComments().data === true;
  const legal = useLegal();
  const contact = legal.data?.contactEmail?.trim() || m.legal_not_set();
  const [chosen, setChosen] = useState<Scope>("friends");
  const scope: Scope = everyone ? chosen : "friends";
  const q = useThread(target, scope);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  // The report sheet stays mounted with the last comment, so it can slide out when it closes.
  const [reporting, setReporting] = useState<string | null>(null);
  const lastReported = useRef<string | null>(null);
  if (reporting) lastReported.current = reporting;
  const [failed, setFailed] = useState<string | null>(null);
  // Where focus goes when the element that had it disappears (a reply posted, a row removed).
  const heading = useRef<HTMLHeadingElement>(null);
  const refocus = () => requestAnimationFrame(() => heading.current?.focus());

  const block = useMutation({
    mutationFn: async (userId: string) =>
      unwrap(await api.POST("/comment-blocks", { body: { userId } })),
    onSuccess: (_d, userId) => {
      setFailed(null);
      // Done at once, with Undo (design rules: optimistic and undoable), instead of asking twice.
      toast.show({
        message: m.comments_blocked(),
        actionLabel: m.undo(),
        onAction: () => unblock.mutate(userId),
      });
      void client.invalidateQueries({ queryKey: ["comments", target] });
      void client.invalidateQueries({ queryKey: ["comment-blocks"] });
      refocus();
    },
    onError: () => setFailed(m.comments_failed()),
  });
  const unblock = useMutation({
    mutationFn: async (userId: string) =>
      unwrap(await api.DELETE("/comment-blocks/{userId}", { params: { path: { userId } } })),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["comments", target] });
      void client.invalidateQueries({ queryKey: ["comment-blocks"] });
    },
    onError: () => setFailed(m.comments_failed()),
  });
  const remove = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.DELETE("/comments/{id}", { params: { path: { id } } })),
    onSuccess: () => {
      setFailed(null);
      refocus();
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ["comments", target] }),
    onError: () => setFailed(m.comments_failed()),
  });

  const items = q.data?.items ?? [];
  const roots = items.filter((i) => !i.parentId);
  const answers = (id: string) => items.filter((i) => i.parentId === id);
  const blockOf = (c: Item) =>
    scope === "public" && !c.removed && c.person
      ? () => {
          const id = c.person?.id;
          if (id) block.mutate(id);
        }
      : undefined;
  const reportOf = (c: Item) =>
    scope === "public" && !c.removed ? () => setReporting(c.id) : undefined;

  return (
    <section aria-label={m.comments_title()} className="flex flex-col gap-3">
      <h3 ref={heading} tabIndex={-1} className="t-label text-ink-muted outline-hidden">
        {m.comments_title()}
      </h3>
      {everyone && (
        <Segmented
          label={m.comments_audience()}
          value={scope}
          onChange={setChosen}
          options={[
            { value: "friends", label: m.comments_friends() },
            { value: "public", label: m.comments_everyone() },
          ]}
        />
      )}
      {failed && (
        <p role="alert" className="t-secondary text-danger">
          {failed}
        </p>
      )}
      {q.isPending ? (
        <RowsSkeleton />
      ) : q.isError ? (
        <ErrorState body={m.comments_unreachable()} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <p className="t-secondary text-ink-muted">
          {scope === "public" ? m.comments_empty_public() : m.comments_empty()}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {roots.map((r) => (
            <li key={r.id} className="comment-in">
              <Row
                c={r}
                gated={gated}
                reply={false}
                contact={contact}
                replying={replyTo === r.id}
                onReply={r.removed ? undefined : () => setReplyTo(replyTo === r.id ? null : r.id)}
                onReport={reportOf(r)}
                onBlock={blockOf(r)}
                onRemove={() => remove.mutate(r.id)}
              />
              {answers(r.id).map((a) => (
                <Row
                  key={a.id}
                  c={a}
                  gated={gated}
                  reply
                  contact={contact}
                  onReport={reportOf(a)}
                  onBlock={blockOf(a)}
                  onRemove={() => remove.mutate(a.id)}
                />
              ))}
              {replyTo === r.id && (
                <div className="fade-in ml-8 pb-3">
                  <Composer
                    titleKey={titleKey}
                    target={target}
                    scope={scope}
                    parentId={r.id}
                    autoFocus
                    onDone={() => {
                      setReplyTo(null);
                      refocus();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {scope === "public" && !watched ? (
        <p className="t-secondary text-ink-muted">{m.comments_watch_first()}</p>
      ) : (
        <Composer titleKey={titleKey} target={target} scope={scope} />
      )}
      <p className="t-meta text-ink-muted">
        {scope === "public" ? m.comments_privacy_public() : m.comments_privacy()}
        {scope === "public" && (
          <>
            {" "}
            <Link
              to="/rules"
              className="inline-block py-2 text-accent hover:underline focus-visible:underline"
            >
              {m.comments_rules_link()}
            </Link>
          </>
        )}
      </p>
      {lastReported.current && (
        <ReportSheet
          commentId={lastReported.current}
          isOpen={reporting !== null}
          onOpenChange={(o) => !o && setReporting(null)}
          onReported={() => {
            setReporting(null);
            toast.show({ message: m.report_thanks() });
          }}
        />
      )}
    </section>
  );
}
