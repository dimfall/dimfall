// The sheet for choosing seasons to request.
import { useState } from "react";
import { Checkbox, CheckboxGroup, Label } from "react-aria-components";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";

/** A season that can be picked, or why it cannot. */
export interface SeasonChoice {
  number: number;
  name: string | null;
  episodeCount: number;
  state: "available" | "partial" | "requested" | "none";
}

const STATE_TEXT = {
  available: () => m.season_state_available(),
  partial: () => m.season_state_partial(),
  requested: () => m.season_state_requested(),
} as const;

const box =
  "flex size-6 flex-none items-center justify-center rounded-md bg-raised-2 t-label " +
  "[[data-selected]_&]:bg-accent [[data-selected]_&]:text-on-accent " +
  "[[data-focus-visible]_&]:outline-2 [[data-focus-visible]_&]:outline-accent";

/**
 * Which seasons of a series to request through Seerr. Seasons that are on the server or
 * already asked for show why and cannot be picked; "all" picks every season that is not there yet.
 */
export function SeasonSheet({
  seasons,
  isOpen,
  onOpenChange,
  onSend,
  busy,
}: {
  seasons: SeasonChoice[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSend: (seasons: number[]) => void;
  busy: boolean;
}) {
  const open = seasons.filter((s) => s.state === "none").map((s) => String(s.number));
  const [picked, setPicked] = useState<string[]>([]);
  const all = open.length > 0 && open.every((n) => picked.includes(n));
  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.seasons_title()}>
      <p className="t-secondary -mt-2 text-ink-muted">{m.seasons_intro()}</p>
      <Checkbox
        isSelected={all}
        isIndeterminate={!all && picked.length > 0}
        onChange={(on) => setPicked(on ? open : [])}
        className="flex min-h-[var(--size-tap)] cursor-pointer items-center gap-3 rounded-lg t-label outline-hidden"
      >
        {({ isSelected, isIndeterminate }) => (
          <>
            <span aria-hidden="true" className={box}>
              {isSelected ? "✓" : isIndeterminate ? "–" : ""}
            </span>
            {m.seasons_all()}
          </>
        )}
      </Checkbox>
      <CheckboxGroup value={picked} onChange={setPicked} className="flex flex-col">
        <Label className="sr-only">{m.seasons_label()}</Label>
        {seasons.map((s) => (
          <Checkbox
            key={s.number}
            value={String(s.number)}
            isDisabled={s.state !== "none"}
            className="flex min-h-[var(--size-tap)] cursor-pointer items-center gap-3 rounded-lg outline-hidden data-[disabled]:cursor-default"
          >
            {({ isSelected }) => (
              <>
                <span aria-hidden="true" className={box}>
                  {isSelected ? "✓" : ""}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={`t-body ${s.state !== "none" ? "text-ink-muted" : ""}`}>
                    {s.name ?? m.season_name({ number: s.number })}
                  </span>
                  <span className="t-meta text-ink-muted">
                    {m.season_episodes({ count: s.episodeCount })}
                  </span>
                </span>
                {s.state !== "none" && (
                  <span className="t-meta flex-none text-ink-muted">{STATE_TEXT[s.state]()}</span>
                )}
              </>
            )}
          </Checkbox>
        ))}
      </CheckboxGroup>
      <div className="flex flex-wrap gap-3">
        <Button
          isDisabled={picked.length === 0 || busy}
          onPress={() => onSend(picked.map(Number).sort((a, b) => a - b))}
        >
          {m.seasons_send({ count: picked.length })}
        </Button>
        <Button variant="quiet" onPress={() => onOpenChange(false)}>
          {m.sheet_cancel()}
        </Button>
      </div>
    </Sheet>
  );
}
