// The mark action with its Undo toast.
import { type Mark, uuidv7 } from "@dimfall/core";
import { useMutation } from "@tanstack/react-query";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { reactionPromptOn } from "../../platform/index.ts";
import { useToast } from "../../ui/Toast.tsx";
import { AskFriends } from "../friends/AskFriends.tsx";
import { rememberWith } from "../friends/lastWith.ts";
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

/** The most viewings one request to the server can carry. */
const MAX_EVENTS = 1000;

/** What the open mark toast covers. */
interface Batch {
  marks: { events: NewEvent[]; titleKey: string; onUndo?: (() => void) | undefined }[];
}

/**
 * Marks made while the toast is open join it: one toast, one Undo for all of them (undo on every
 * action), until it is gone.
 */
let batch: Batch | null = null;

const eventsOf = (b: Batch) => b.marks.flatMap((x) => x.events);

/**
 * Marks watched and offers Undo for the toast's lifetime. The IDs are made here, once:
 * a queued or retried mark can be sent twice and still count once, and undo removes the same IDs.
 */
export function useMark() {
  const toast = useToast();
  const add = useMutation<unknown, Error, AddEventsBody>({ mutationKey: mutationKeys.addEvents });
  const undo = useMutation<unknown, Error, { ids: string[]; titleKeys: string[] }>({
    mutationKey: mutationKeys.deleteEvents,
  });

  /** The toast about everything in the batch. */
  function tell(all: Batch, message: string, o: { ask: boolean; reactTo?: string | null }) {
    const events = eventsOf(all);
    const titleKey = all.marks.at(-1)?.titleKey ?? "";
    toast.show({
      group: "mark",
      message,
      children: (
        <>
          {o.reactTo && (
            <ReactionPrompt target={o.reactTo} titleKey={titleKey as NewEvent["titleKey"]} />
          )}
          {/* The same viewings again, now with a friend: they count once, and only the asking is
              new. */}
          {o.ask && events.length <= MAX_EVENTS && (
            <AskFriends
              key={events.length}
              titleKey={titleKey}
              onAsk={(friend) => {
                for (const x of all.marks) rememberWith(x.titleKey, friend);
                add.mutate({ events, with: [friend] });
              }}
              onBusy={() => toast.extend("mark")}
            />
          )}
        </>
      ),
      actionLabel: m.undo(),
      onAction: () => {
        undo.mutate({
          ids: events.map((e) => e.id),
          titleKeys: [...new Set(all.marks.map((x) => x.titleKey))],
        });
        for (const x of all.marks) x.onUndo?.();
      },
      onClose: () => {
        if (batch === all) batch = null;
      },
    });
  }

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
    if (req.with?.[0]) rememberWith(req.titleKey, req.with[0]);
    // One episode or one film: ask how it was. A season or a catch-up is too many to react to.
    // Not when the person turned the question off (Settings, Viewing).
    const single = req.items.length === 1 && reactionPromptOn() ? req.items[0] : undefined;
    const reactTo = single
      ? single.episodeId === null
        ? req.titleKey
        : `episode:${single.episodeId}`
      : null;
    // Only while its toast is still on screen: a batch from a toast that is gone starts afresh.
    const joined = batch !== null && toast.isOpen("mark");
    const all: Batch = {
      marks: [
        ...(joined && batch ? batch.marks : []),
        { events, titleKey: req.titleKey, onUndo: req.onUndo },
      ],
    };
    batch = all;
    // A second mark joins the first: how many, and no reactions to a run of them.
    tell(all, joined ? m.marked_many({ count: eventsOf(all).length }) : req.message, {
      ask: !req.with?.length,
      reactTo: joined ? null : reactTo,
    });
    return events.map((e) => e.id);
  }

  /** Takes one mark back by itself; the toast keeps what else it covers, or leaves. */
  function takeBack(titleKey: string, ids: string[]) {
    undo.mutate({ ids, titleKeys: [titleKey] });
    if (!batch || !toast.isOpen("mark")) return;
    const marks = batch.marks.filter((x) => !x.events.some((e) => ids.includes(e.id)));
    if (marks.length === batch.marks.length) return;
    if (marks.length === 0) return toast.close("mark");
    batch = { marks };
    tell(batch, m.marked_many({ count: eventsOf(batch).length }), { ask: true });
  }

  return { mark, takeBack, pending: add.isPending };
}
