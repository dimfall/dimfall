// The mark action with its Undo toast.
import { type Mark, uuidv7 } from "@dimfall/core";
import { useMutation } from "@tanstack/react-query";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { reactionPromptOn } from "../../platform/index.ts";
import { useToast } from "../../ui/Toast.tsx";
import { ReactionPrompt } from "./ReactionPrompt.tsx";
import type { AddEventsBody, NewEvent } from "./types.ts";

export type { Mark };

/** What to mark, and how. */
export interface MarkRequest {
  titleKey: string;
  /** Episodes (or null for a film) with their dates; built by the screen from `expandMark`. */
  items: { episodeId: number | null; watchedAt: string | null; precision: NewEvent["precision"] }[];
  /** The toast text, e.g. "Marked S2E5 as watched". */
  message: string;
  /** Called when the person taps Undo, so the screen can bring the row back. */
  onUndo?: () => void;
  /** Friends I watched it with: each gets a request to approve. */
  with?: string[];
}

/**
 * Marks watched and offers Undo for the toast's lifetime. The IDs are made here, once:
 * a queued or retried mark can be sent twice and still count once, and undo removes the same IDs.
 */
/**
 * What the open mark toast covers. Marks made while it is open join it: one toast, one Undo for
 * all of them (undo on every action), until it is gone.
 */
let batch: { events: NewEvent[]; titleKeys: Set<string>; undos: (() => void)[] } | null = null;

export function useMark() {
  const toast = useToast();
  const add = useMutation<unknown, Error, AddEventsBody>({ mutationKey: mutationKeys.addEvents });
  const undo = useMutation<unknown, Error, { ids: string[]; titleKeys: string[] }>({
    mutationKey: mutationKeys.deleteEvents,
  });

  function mark(req: MarkRequest) {
    const now = Date.now();
    const events: NewEvent[] = req.items.map((it, i) => ({
      id: uuidv7(now + i),
      titleKey: req.titleKey as NewEvent["titleKey"],
      episodeId: it.episodeId,
      watchedAt: it.watchedAt,
      precision: it.precision,
    }));
    add.mutate({ events, ...(req.with?.length ? { with: req.with } : {}) });
    // One episode or one film: ask how it was. A season or a catch-up is too many to react to.
    // Not when the person turned the question off (Settings, Viewing).
    const single = req.items.length === 1 && reactionPromptOn() ? req.items[0] : undefined;
    const reactTo = single
      ? single.episodeId === null
        ? req.titleKey
        : `episode:${single.episodeId}`
      : null;
    // Only while its toast is still on screen: a batch from a toast that is gone starts afresh.
    if (!toast.isOpen("mark")) batch = null;
    const joined = batch !== null;
    batch ??= { events: [], titleKeys: new Set(), undos: [] };
    batch.events.push(...events);
    batch.titleKeys.add(req.titleKey);
    if (req.onUndo) batch.undos.push(req.onUndo);
    const all = batch;
    toast.show({
      group: "mark",
      // A second mark joins the first: how many, and no reactions to a run of them.
      message: joined ? m.marked_many({ count: all.events.length }) : req.message,
      ...(reactTo && !joined
        ? {
            children: (
              <ReactionPrompt target={reactTo} titleKey={req.titleKey as NewEvent["titleKey"]} />
            ),
          }
        : {}),
      actionLabel: m.undo(),
      onAction: () => {
        undo.mutate({ ids: all.events.map((e) => e.id), titleKeys: [...all.titleKeys] });
        for (const u of all.undos) u();
      },
      onClose: () => {
        if (batch === all) batch = null;
      },
    });
    return events.map((e) => e.id);
  }

  return { mark, pending: add.isPending };
}
