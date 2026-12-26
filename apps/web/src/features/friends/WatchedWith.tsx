import { Check } from "lucide-react";
import { ToggleButton, ToggleButtonGroup } from "react-aria-components";
import { m } from "../../i18n.ts";
import { chosenChip } from "../../ui/Segmented.tsx";
import { lastFirst } from "./lastWith.ts";
import { useFriends } from "./queries.ts";

/**
 * "Watched with" in the mark options: my friends as chips. Each one picked gets a
 * request to approve; nothing reaches their history without it. Hidden while I have no friends.
 */
export function WatchedWith({
  titleKey,
  value,
  onChange,
}: {
  /** The friend I watched this title with last comes first. */
  titleKey: string;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const { friends } = lastFirst(titleKey, useFriends().data?.friends ?? []);
  if (friends.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <span id="watched-with" className="t-label">
        {m.together_with()}
      </span>
      <ToggleButtonGroup
        aria-labelledby="watched-with"
        selectionMode="multiple"
        selectedKeys={value}
        onSelectionChange={(keys) => onChange([...keys].map(String))}
        className="flex flex-wrap gap-2"
      >
        {friends.map((f) => (
          <ToggleButton
            key={f.id}
            id={f.id}
            className={`flex min-h-[var(--size-tap)] items-center gap-1.5 rounded-full border border-hairline bg-raised px-4 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent ${chosenChip}`}
          >
            {({ isSelected }) => (
              <>
                {isSelected && <Check size={16} strokeWidth={2.5} aria-hidden="true" />}
                {f.name}
              </>
            )}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {value.length > 0 && <p className="t-meta text-ink-muted">{m.together_hint()}</p>}
    </div>
  );
}
