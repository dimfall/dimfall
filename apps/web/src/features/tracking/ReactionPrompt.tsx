import { REACTIONS, type Reaction } from "@dimfall/core";
import { useRef, useState } from "react";
import { m } from "../../i18n.ts";
import { useChosenPop } from "../../ui/pop.ts";
import type { OpinionChange } from "./types.ts";
import { useOpinion } from "./useOpinion.ts";

/** The eight reactions of the brief (§7); the app shows the emoji, the server keeps the name. */
export const EMOJI: Record<Reaction, string> = {
  loved: "😍",
  funny: "😂",
  shocked: "😮",
  sad: "😢",
  scary: "😱",
  mind_blown: "🤯",
  boring: "😴",
  angry: "😡",
};

const NAME: Record<Reaction, () => string> = {
  loved: () => m.react_loved(),
  funny: () => m.react_funny(),
  shocked: () => m.react_shocked(),
  sad: () => m.react_sad(),
  scary: () => m.react_scary(),
  mind_blown: () => m.react_mind_blown(),
  boring: () => m.react_boring(),
  angry: () => m.react_angry(),
};

/** The spoken name of a reaction, for screen readers. */
export const reactionName = (r: string) => (r in NAME ? NAME[r as Reaction]() : r);

/**
 * The reaction prompt of the mark moment: eight emoji under the toast, dismissed by
 * doing nothing. The chosen one springs from the press (spring.bouncy) while the others settle
 * back and dim; picking it again takes it back.
 */
export function ReactionPrompt({
  target,
  titleKey,
}: {
  target: string;
  titleKey: OpinionChange["titleKey"];
}) {
  const { set } = useOpinion();
  const [chosen, setChosen] = useState<Reaction | null>(null);
  const box = useRef<HTMLFieldSetElement>(null);
  useChosenPop(box, chosen);
  return (
    <fieldset
      ref={box}
      className="m-0 flex min-w-0 gap-0.5 overflow-x-auto border-0 p-0 [scrollbar-width:none]"
    >
      <legend className="sr-only">{m.react_prompt()}</legend>
      {REACTIONS.map((r) => {
        const on = chosen === r;
        return (
          <button
            key={r}
            type="button"
            aria-label={NAME[r]()}
            aria-pressed={on}
            {...(on ? { "data-pop": "" } : {})}
            onClick={() => {
              const next = on ? null : r;
              setChosen(next);
              set(target, titleKey, { reaction: next });
            }}
            className={`reaction flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-xl outline-hidden transition-[opacity,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)] focus-visible:outline-2 focus-visible:outline-accent ${chosen && !on ? "scale-[0.92] opacity-30" : ""} ${on ? "outline-2 outline-accent" : "hover:opacity-80"}`}
          >
            <span aria-hidden="true">{EMOJI[r]}</span>
          </button>
        );
      })}
    </fieldset>
  );
}
