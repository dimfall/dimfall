import { useMutation } from "@tanstack/react-query";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { useToast } from "../../ui/Toast.tsx";
import type { StatusChange } from "./mutations.ts";
import type { Status } from "./queries.ts";

/**
 * Changes the status a person chose for a title, through the write queue, and offers Undo that
 * puts the previous one back (every action is undoable).
 */
export function useStatusChange() {
  const toast = useToast();
  const mutation = useMutation<unknown, Error, StatusChange>({
    mutationKey: mutationKeys.setStatus,
  });

  function set(change: StatusChange, previous: Status | null, message: string) {
    mutation.mutate(change);
    toast.show({
      message,
      actionLabel: m.undo(),
      onAction: () => mutation.mutate({ key: change.key, status: previous }),
    });
  }
  return { set, mutate: mutation.mutate };
}
