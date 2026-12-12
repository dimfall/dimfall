// The rate, react and review action.
import { useMutation } from "@tanstack/react-query";
import { mutationKeys } from "../../app/query.ts";
import type { OpinionChange } from "./types.ts";

type Fields = Pick<OpinionChange, "rating" | "reaction" | "review" | "character">;

/**
 * Rate, react or review through the write queue: shown at once, kept offline, and stamped with
 * the moment of the tap. Undo is a second change that puts the previous value back.
 */
export function useOpinion() {
  const mutation = useMutation<unknown, Error, OpinionChange>({
    mutationKey: mutationKeys.setOpinion,
  });
  function set(target: string, titleKey: OpinionChange["titleKey"], fields: Fields) {
    mutation.mutate({ target, titleKey, at: new Date().toISOString(), ...fields });
  }
  return { set };
}
