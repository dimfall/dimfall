import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { isQueuedWrite } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { useToast } from "../../ui/Toast.tsx";

/** Refusals worth telling: a mark the server will never take. A deleted one was undone already. */
const TOLD = new Set([
  "bad_date",
  "unknown_title",
  "episode_for_film",
  "missing_episode",
  "unknown_episode",
  "title_pending",
]);

/** Whether a sync answer says the server refused a mark. */
export const refusedMarks = (data: unknown) =>
  (data as { rejected?: { code: string }[] } | undefined)?.rejected?.some((r) =>
    TOLD.has(r.code),
  ) ?? false;

/**
 * Says so when a queued write (a mark, an undo, a status) is finally refused: it waited through
 * being offline and server restarts, so a refusal now is the only way it can be lost. Also when
 * the server answers but refuses a mark: the toast that said it was marked was wrong.
 */
export function WriteFailures() {
  const client = useQueryClient();
  const toast = useToast();
  useEffect(
    () =>
      client.getMutationCache().subscribe((e) => {
        if (
          e.type === "updated" &&
          e.action.type === "error" &&
          isQueuedWrite(e.mutation.options.mutationKey)
        ) {
          toast.show({ message: m.write_failed(), group: "write-failed" });
          void client.invalidateQueries();
        } else if (
          e.type === "updated" &&
          e.action.type === "success" &&
          isQueuedWrite(e.mutation.options.mutationKey) &&
          refusedMarks(e.action.data)
        ) {
          // Sent and answered, but (part of) the mark was refused, e.g. a date in the future.
          toast.show({ message: m.mark_refused(), group: "write-failed" });
        }
      }),
    [client, toast],
  );
  return null;
}
