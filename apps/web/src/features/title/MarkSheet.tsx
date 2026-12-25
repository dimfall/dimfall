// The mark options sheet: when I watched, with whom, and earlier episodes.
import { useState } from "react";
import { Radio, RadioGroup, Switch } from "react-aria-components";
import { m } from "../../i18n.ts";
import { dayToIso, formatDate, todayIn } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { WatchedWith } from "../friends/WatchedWith.tsx";

/** When I watched: now, at air time, a chosen day, or unknown. */
export type DateChoice = "now" | "air" | "custom" | "unknown";
/** The date that goes on a viewing, and how exact it is. */
export type Dating = { at: string | null; precision: "exact" | "day" | "unknown" };
/** How earlier episodes are dated when marking up to one. */
export type EarlierDating = "now" | "air" | "unknown" | "spread";
/** First and last day (YYYY-MM-DD) to spread the earlier episodes over. */
export type Period = { from: string; to: string };

/** Props of the mark sheet. */
export interface MarkSheetProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  titleKey: string;
  /** "S2E5" or the film's title. Never an episode name: that may be a spoiler. */
  subject: string;
  airDate: string | null;
  timeZone?: string | null | undefined;
  /** Episodes only: how many before it are aired and not watched yet; 0 offers nothing. */
  earlier: number;
  /** Marks this one and everything before it at once. */
  onUpTo?: () => void;
  /** How many viewings this item already has (0 for a first viewing). */
  viewings: number;
  onConfirm: (v: {
    date: Dating;
    earlier: boolean;
    earlierDating: EarlierDating;
    /** With "spread": the days the earlier episodes are spread over, evenly. */
    period: Period;
    /** Friends I watched it with: each gets a request to approve. */
    with: string[];
  }) => void;
  onRemove?: () => void;
}

/** The day `n` days before a YYYY-MM-DD day. */
const daysBefore = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

const row = "flex min-h-[var(--size-tap)] cursor-pointer items-center gap-3 py-2 outline-hidden";
const focus = "data-[focus-visible]:outline-2 data-[focus-visible]:outline-accent";

/** A radio option: a ring with an accent dot when selected, so the choice is not colour alone. */
function Option({
  value,
  children,
  hint,
}: {
  value: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <Radio value={value} className={`${row} ${focus} rounded-lg`}>
      {({ isSelected }) => (
        <>
          <span
            aria-hidden="true"
            className="flex size-5 flex-none items-center justify-center rounded-full border-2 border-ink-muted"
          >
            <span
              className={`size-2.5 rounded-full bg-accent ${isSelected ? "opacity-100" : "opacity-0"}`}
            />
          </span>
          <span className="t-body flex-1">{children}</span>
          {hint && <span className="t-meta text-ink-muted">{hint}</span>}
        </>
      )}
    </Radio>
  );
}

/**
 * The mark options sheet: when you watched it (now, the air date, a date you pick, or
 * "I don't remember"), whether to mark everything before it too, and how to date those.
 */
export function MarkSheet(p: MarkSheetProps) {
  const today = todayIn(p.timeZone);
  const [choice, setChoice] = useState<DateChoice>("now");
  const [custom, setCustom] = useState(today);
  const [withIds, setWithIds] = useState<string[]>([]);
  const [earlier, setEarlier] = useState(false);
  const [earlierDating, setEarlierDating] = useState<EarlierDating>("air");
  const [period, setPeriod] = useState<Period>({ from: daysBefore(today, 30), to: today });

  const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  const customValid = isDay(custom) && custom <= today;
  const periodValid =
    isDay(period.from) && isDay(period.to) && period.from <= period.to && period.to <= today;
  const invalid =
    (choice === "custom" && !customValid) ||
    (p.earlier > 0 && earlier && earlierDating === "spread" && !periodValid);

  const date = (): Dating => {
    if (choice === "unknown") return { at: null, precision: "unknown" };
    if (choice === "air" && p.airDate) return { at: dayToIso(p.airDate), precision: "day" };
    if (choice === "custom") return { at: dayToIso(custom), precision: "day" };
    return { at: new Date().toISOString(), precision: "exact" };
  };

  return (
    <Sheet
      isOpen={p.isOpen}
      onOpenChange={p.onOpenChange}
      title={p.viewings ? m.sheet_watch_again() : m.sheet_mark_watched()}
    >
      <p className="t-secondary -mt-2 text-ink-muted">
        {p.subject}
        {p.viewings > 0 ? ` · ${m.sheet_watched_times({ count: p.viewings })}` : ""}
      </p>

      {p.earlier > 0 && p.onUpTo && (
        <div className="flex flex-col gap-1">
          <Button variant="secondary" onPress={p.onUpTo}>
            {m.sheet_up_to({
              episodes: m.count_episodes({ count: p.earlier + (p.viewings ? 0 : 1) }),
            })}
          </Button>
          <p className="text-center t-meta text-ink-muted">{m.sheet_up_to_hint()}</p>
        </div>
      )}

      <RadioGroup
        aria-label={m.sheet_when()}
        value={choice}
        onChange={(v) => setChoice(v as DateChoice)}
        className="flex flex-col"
      >
        <Option value="now">{m.sheet_just_now()}</Option>
        {/* Only an air date that has passed: a viewing cannot be dated in the future. */}
        {p.airDate && p.airDate <= today && (
          <Option value="air" hint={formatDate(p.airDate)}>
            {m.sheet_air_date()}
          </Option>
        )}
        <Option value="custom">{m.sheet_another_day()}</Option>
        {choice === "custom" && (
          <div className="pb-2 pl-8">
            <input
              type="date"
              aria-label={m.sheet_date_watched()}
              aria-invalid={!customValid}
              value={custom}
              max={today}
              onChange={(e) => setCustom(e.target.value)}
              className="min-h-[var(--size-tap)] field px-3 t-secondary outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            />
            {!customValid && (
              <p role="alert" className="t-meta mt-1 text-danger">
                {m.sheet_future_date()}
              </p>
            )}
          </div>
        )}
        <Option value="unknown">{m.sheet_dont_remember()}</Option>
      </RadioGroup>

      {p.earlier > 0 && (
        <div className="flex flex-col gap-3 rounded-lg bg-raised p-4">
          <Switch
            isSelected={earlier}
            onChange={setEarlier}
            className="group flex min-h-[var(--size-tap)] items-center justify-between gap-3 outline-hidden"
          >
            <span className="t-label">{m.sheet_also_before()}</span>
            <span className="flex h-7 w-12 flex-none items-center rounded-full bg-raised-2 p-0.5 group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-accent group-data-[selected]:bg-accent">
              <span className="size-6 rounded-full bg-ink transition-transform duration-[var(--duration-fast)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-on-accent" />
            </span>
          </Switch>
          {earlier && (
            <RadioGroup
              aria-label={m.sheet_date_earlier()}
              value={earlierDating}
              onChange={(v) => setEarlierDating(v as EarlierDating)}
              className="flex flex-col"
            >
              <Option value="air">{m.sheet_by_air_dates()}</Option>
              <Option value="spread">{m.sheet_spread()}</Option>
              {earlierDating === "spread" && (
                <div className="flex flex-col gap-1 pb-2 pl-8">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      aria-label={m.sheet_spread_from()}
                      aria-invalid={!periodValid}
                      value={period.from}
                      max={period.to || today}
                      onChange={(e) => setPeriod((cur) => ({ ...cur, from: e.target.value }))}
                      className="min-h-[var(--size-tap)] field px-3 t-secondary outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                    />
                    <span aria-hidden="true" className="t-secondary text-ink-muted">
                      –
                    </span>
                    <input
                      type="date"
                      aria-label={m.sheet_spread_to()}
                      aria-invalid={!periodValid}
                      value={period.to}
                      max={today}
                      onChange={(e) => setPeriod((cur) => ({ ...cur, to: e.target.value }))}
                      className="min-h-[var(--size-tap)] field px-3 t-secondary outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                    />
                  </div>
                  {!periodValid && (
                    <p role="alert" className="t-meta text-danger">
                      {m.sheet_spread_invalid()}
                    </p>
                  )}
                </div>
              )}
              <Option value="now">{m.sheet_all_just_now()}</Option>
              <Option value="unknown">{m.sheet_dont_remember()}</Option>
            </RadioGroup>
          )}
        </div>
      )}

      <WatchedWith titleKey={p.titleKey} value={withIds} onChange={setWithIds} />

      <div className="flex flex-wrap gap-3">
        <Button
          isDisabled={invalid}
          onPress={() =>
            p.onConfirm({ date: date(), earlier, earlierDating, period, with: withIds })
          }
        >
          {p.viewings ? m.sheet_add_viewing() : m.sheet_mark_watched()}
        </Button>
        {p.onRemove && p.viewings > 0 && (
          // No question first: the message that follows has an Undo.
          <Button variant="quiet" onPress={p.onRemove}>
            {m.sheet_remove()}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
