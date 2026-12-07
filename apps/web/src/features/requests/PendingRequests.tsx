import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { PENDING_REQUESTS_KEY, usePendingRequests } from "./queries.ts";
import { RequestRow } from "./RequestRow.tsx";

/**
 * The admin's queue: requests waiting for approval on Seerr, with who asked, to
 * approve or decline from here. Seerr still decides what happens next (quality, Sonarr/Radarr).
 */
export function PendingRequests() {
  const client = useQueryClient();
  const toast = useToast();
  const q = usePendingRequests();
  const [busy, setBusy] = useState<number | null>(null);

  async function decide(id: number, title: string, action: "approve" | "decline") {
    setBusy(id);
    try {
      unwrap(
        await api.POST("/server/requests/{id}/{action}", { params: { path: { id, action } } }),
      );
      toast.show({
        message:
          action === "approve" ? m.pending_approved({ title }) : m.pending_declined({ title }),
      });
    } catch (e) {
      toast.show({
        message: problemCode(e) === "conflict" ? m.pending_gone() : m.pending_action_failed(),
      });
    } finally {
      setBusy(null);
      await client.invalidateQueries({ queryKey: PENDING_REQUESTS_KEY });
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 className="t-row-title">{m.pending_title()}</h3>
      {q.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : q.isError || !q.data ? (
        <p className="t-secondary text-ink-muted">{m.pending_failed()}</p>
      ) : q.data.items.length === 0 ? (
        <p className="t-secondary text-ink-muted">{m.pending_empty()}</p>
      ) : (
        <ul aria-label={m.pending_title()} className="flex flex-col divide-y divide-hairline">
          {q.data.items.map((i) => {
            const title = i.title ?? m.requests_unknown_title();
            return (
              <RequestRow key={i.id ?? i.titleKey} item={i} showStatus={false}>
                {i.id !== null && (
                  <div className="flex flex-none flex-col gap-1 sm:flex-row">
                    <Button
                      variant="secondary"
                      isDisabled={busy !== null}
                      aria-label={m.pending_approve_label({ title })}
                      onPress={() => i.id !== null && void decide(i.id, title, "approve")}
                    >
                      {m.pending_approve()}
                    </Button>
                    <Button
                      variant="quiet"
                      isDisabled={busy !== null}
                      aria-label={m.pending_decline_label({ title })}
                      onPress={() => i.id !== null && void decide(i.id, title, "decline")}
                    >
                      {m.pending_decline()}
                    </Button>
                  </div>
                )}
              </RequestRow>
            );
          })}
        </ul>
      )}
    </div>
  );
}
