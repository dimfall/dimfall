// What a filled check opens: when I watched it, and taking it back or changing it.
import { useState } from "react";
import { m } from "../../i18n.ts";
import { dayToIso, formatDate, todayIn } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";

/** One viewing with its date. */
export interface SeenAt {
  watchedAt: string | null;
  precision: string;
}

/**
 * The sheet of an episode I have watched. Removing is one press, since the message that follows
 * has an Undo. The date is changed here for a single viewing; the diary does it for several.
 */
export function WatchedSheet({
  subject,
  viewings,
  timeZone,
  onClose,
  onRemove,
  onChangeDate,
  onAgain,
}: {
  /** "S2E5": never the episode's name, that may be a spoiler. */
  subject: string;
  /** Oldest first. */
  viewings: SeenAt[];
  timeZone: string | null;
  onClose: () => void;
  onRemove: () => void;
  onChangeDate: (iso: string) => void;
  /** Opens the mark sheet for one more viewing. */
  onAgain: () => void;
}) {
  const today = todayIn(timeZone);
  const only = viewings.length === 1 ? viewings[0] : undefined;
  const [day, setDay] = useState<string | null>(null);
  const valid = day !== null && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today;
  const startDay =
    only?.watchedAt && only.precision !== "unknown"
      ? new Intl.DateTimeFormat("en-CA", timeZone ? { timeZone } : {}).format(
          new Date(only.watchedAt),
        )
      : today;

  return (
    <Sheet isOpen onOpenChange={(o) => !o && onClose()} title={m.watched_sheet_title({ subject })}>
      <ol className="-mt-2 flex flex-col t-secondary text-ink-muted">
        {[...viewings].reverse().map((v, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: viewings have no ID of their own here
          <li key={i} className="py-1">
            {v.watchedAt && v.precision !== "unknown"
              ? formatDate(v.watchedAt.slice(0, 10))
              : m.watched_sheet_no_date()}
          </li>
        ))}
      </ol>
      {day === null ? (
        <div className="flex flex-wrap gap-2 md:gap-3">
          <Button variant="secondary" className="max-md:!px-4" onPress={onRemove}>
            {viewings.length > 1
              ? m.watched_sheet_remove_all({ count: viewings.length })
              : m.watched_sheet_remove()}
          </Button>
          {only && (
            <Button variant="secondary" className="max-md:!px-4" onPress={() => setDay(startDay)}>
              {m.diary_change_date()}
            </Button>
          )}
          <Button variant="quiet" className="max-md:!px-4" onPress={onAgain}>
            {m.sheet_watch_again()}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="date"
            aria-label={m.sheet_date_watched()}
            aria-invalid={!valid}
            value={day}
            max={today}
            onChange={(e) => setDay(e.target.value)}
            className="min-h-[var(--size-tap)] field px-3 t-secondary outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
          />
          <Button isDisabled={!valid} onPress={() => onChangeDate(dayToIso(day))}>
            {m.diary_set_date()}
          </Button>
          {!valid && (
            <p role="alert" className="w-full t-meta text-danger">
              {m.sheet_future_date()}
            </p>
          )}
        </div>
      )}
    </Sheet>
  );
}
