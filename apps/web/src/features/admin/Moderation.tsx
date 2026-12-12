// Manage: the queue of reported comments and the moderator's actions (ADR 0022).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { agoLabel, formatDate } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { PillSelect } from "../../ui/PillSelect.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { REASONS, type Reason, reasonLabel } from "../comments/reasons.ts";

type Entry = NonNullable<ReturnType<typeof useQueue>["data"]>["items"][number];
type Action = "dismiss" | "hide" | "restore" | "remove" | "warn" | "ban";
/** How long a ban lasts: days, or "" for without end. */
const LENGTHS = ["1", "7", "30", ""] as const;

const useQueue = () =>
  useQuery({
    queryKey: ["admin", "comment-reports"],
    queryFn: async () => unwrap(await api.GET("/comments/reports")),
  });

const lengthLabel = (d: (typeof LENGTHS)[number]) =>
  d === "" ? m.admin_bans_forever() : m.admin_bans_days({ days: Number(d) });

function Item({ e }: { e: Entry }) {
  const client = useQueryClient();
  const reasonId = useId();
  const lengthId = useId();
  // The most reported reason is the starting point; the operator can change it.
  const top = [...e.reasons].sort((a, b) => b.count - a.count)[0]?.reason ?? "other";
  const [reason, setReason] = useState<Reason>(top);
  const [days, setDays] = useState<(typeof LENGTHS)[number]>("7");
  const [failed, setFailed] = useState(false);
  const who = e.author?.username ? `@${e.author.username}` : m.admin_reports_gone();
  const act = useMutation({
    mutationFn: async (action: Action) =>
      unwrap(
        await api.POST("/comments/reports/{commentId}/action", {
          params: { path: { commentId: e.commentId } },
          body: {
            action,
            ...(action === "dismiss" || action === "restore" ? {} : { reason }),
            ...(action === "ban" ? { days: days === "" ? null : Number(days) } : {}),
          },
        }),
      ),
    onSuccess: () => setFailed(false),
    onError: () => setFailed(true),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["admin", "comment-reports"] });
      void client.invalidateQueries({ queryKey: ["admin", "comment-bans"] });
    },
  });
  const busy = act.isPending;
  return (
    <li className="flex flex-col gap-3 py-4">
      <p className="t-meta text-ink-muted">
        {[e.title, who, agoLabel(e.firstReportAt)].join(" · ")}
      </p>
      {e.context.parent && (
        <p className="t-secondary text-ink-muted">
          {m.admin_reports_in_reply({
            author: e.context.parent.author ?? m.admin_reports_gone(),
            text: e.context.parent.text ?? m.comments_removed(),
          })}
        </p>
      )}
      <p className="t-body whitespace-pre-line break-words">{e.text}</p>
      {e.context.replies.length > 0 && (
        <ul className="flex flex-col gap-1 border-l border-hairline pl-3">
          {e.context.replies.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a short read-only excerpt with no IDs
            <li key={i} className="t-secondary text-ink-muted">
              {m.admin_reports_reply_line({
                author: r.author ?? m.admin_reports_gone(),
                text: r.text ?? m.comments_removed(),
              })}
            </li>
          ))}
        </ul>
      )}
      <p className="t-meta">
        {[
          m.admin_reports_count({ count: e.reports }),
          e.reasons
            .map((r) =>
              m.admin_reports_reason_count({ reason: reasonLabel(r.reason), count: r.count }),
            )
            .join(", "),
          e.state === "hidden" ? m.admin_reports_hidden() : "",
          e.containsSpoilers ? m.admin_reports_marked_spoiler() : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {e.notes.length > 0 && (
        <ul className="flex flex-col gap-1">
          {e.notes.map((n, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two notes can say the same thing
            <li key={i} className="t-secondary italic text-ink-muted">
              “{n}”
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={reasonId} className="t-meta text-ink-muted">
          {m.admin_reports_reason()}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <PillSelect
            id={reasonId}
            value={reason}
            onChange={(ev) => setReason(ev.target.value as Reason)}
          >
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {reasonLabel(r)}
              </option>
            ))}
          </PillSelect>
          <Button variant="quiet" isDisabled={busy} onPress={() => act.mutate("dismiss")}>
            {m.admin_reports_dismiss()}
          </Button>
          {e.state === "hidden" ? (
            <Button variant="secondary" isDisabled={busy} onPress={() => act.mutate("restore")}>
              {m.admin_reports_restore()}
            </Button>
          ) : (
            <Button variant="secondary" isDisabled={busy} onPress={() => act.mutate("hide")}>
              {m.admin_reports_hide()}
            </Button>
          )}
          <ConfirmButton
            variant="secondary"
            label={m.admin_reports_warn()}
            armedLabel={m.admin_reports_confirm_warn({ name: who })}
            onConfirm={() => act.mutate("warn")}
            isDisabled={busy}
          />
          <ConfirmButton
            variant="secondary"
            label={m.admin_reports_remove()}
            armedLabel={m.admin_reports_confirm_remove()}
            onConfirm={() => act.mutate("remove")}
            isDisabled={busy}
          />
        </div>
      </div>
      {e.author && (
        <div className="flex flex-col gap-1">
          <label htmlFor={lengthId} className="t-meta text-ink-muted">
            {m.admin_bans_length()}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <PillSelect
              id={lengthId}
              value={days}
              onChange={(ev) => setDays(ev.target.value as (typeof LENGTHS)[number])}
            >
              {LENGTHS.map((d) => (
                <option key={d || "forever"} value={d}>
                  {lengthLabel(d)}
                </option>
              ))}
            </PillSelect>
            <ConfirmButton
              variant="secondary"
              label={m.admin_bans_ban({ name: who })}
              armedLabel={m.admin_bans_confirm({ name: who, length: lengthLabel(days) })}
              onConfirm={() => act.mutate("ban")}
              isDisabled={busy}
            />
          </div>
        </div>
      )}
      {failed && (
        <p role="alert" className="t-secondary text-danger">
          {m.admin_reports_failed()}
        </p>
      )}
    </li>
  );
}

/**
 * The moderation queue (ADR 0022 §4): open reports on public comments, grouped per comment, the
 * oldest first, with the thread around each. Empty most days.
 */
export function Moderation() {
  const q = useQueue();
  if (q.isPending) return <Skeleton className="h-24 w-full" />;
  if (q.isError || !q.data) {
    return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  }
  return (
    <div className="flex flex-col gap-6">
      {q.data.items.length === 0 ? (
        <p className="t-body text-ink-muted">{m.admin_reports_empty()}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {q.data.items.map((e) => (
            <Item key={e.commentId} e={e} />
          ))}
        </ul>
      )}
      <Bans />
    </div>
  );
}

/** Who may not write public comments right now, with a way to lift it. */
function Bans() {
  const client = useQueryClient();
  const [failed, setFailed] = useState(false);
  const q = useQuery({
    queryKey: ["admin", "comment-bans"],
    queryFn: async () => unwrap(await api.GET("/comments/bans")),
  });
  const lift = useMutation({
    mutationFn: async (userId: string) =>
      unwrap(await api.POST("/comments/bans/{userId}/lift", { params: { path: { userId } } })),
    onSuccess: () => setFailed(false),
    onError: () => setFailed(true),
    onSettled: () => void client.invalidateQueries({ queryKey: ["admin", "comment-bans"] }),
  });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-label={m.admin_bans_title()} className="flex flex-col gap-2">
      <h3 className="t-label text-ink-muted">{m.admin_bans_title()}</h3>
      <ul className="flex flex-col divide-y divide-hairline">
        {items.map((b) => {
          const name = b.username ? `@${b.username}` : m.admin_reports_gone();
          return (
            <li key={b.userId} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="t-secondary">
                {[
                  name,
                  reasonLabel(b.reason),
                  b.until
                    ? m.admin_bans_until({ date: formatDate(b.until.slice(0, 10)) })
                    : m.admin_bans_forever(),
                ].join(" · ")}
              </span>
              <Button
                variant="secondary"
                isDisabled={lift.isPending}
                onPress={() => lift.mutate(b.userId)}
              >
                {m.admin_bans_lift({ name })}
              </Button>
            </li>
          );
        })}
      </ul>
      {failed && (
        <p role="alert" className="t-secondary text-danger">
          {m.admin_reports_failed()}
        </p>
      )}
    </section>
  );
}
