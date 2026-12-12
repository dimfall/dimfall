// The sheet for rating, reacting to and reviewing a title, season or episode.
import { allowsField, REACTIONS, type Reaction } from "@dimfall/core";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { useChosenPop } from "../../ui/pop.ts";
import { Segmented } from "../../ui/Segmented.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Stars } from "../../ui/Stars.tsx";
import { PublicLink } from "../public/PublicLink.tsx";
import { useTitleState } from "../tracking/queries.ts";
import { EMOJI, reactionName } from "../tracking/ReactionPrompt.tsx";
import type { OpinionChange } from "../tracking/types.ts";
import { useOpinion } from "../tracking/useOpinion.ts";

/** Props of the opinion sheet. */
export interface OpinionSheetProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  titleKey: OpinionChange["titleKey"];
  /** `movie:603`, `tv:1399`, `season:1399:2` or `episode:63056`. */
  target: string;
  /** "S2E5", "Season 2" or the title: what the opinion is about. Never an episode name. */
  subject: string;
  /** Offer a link to the title page (the diary opens the sheet instead of the page). */
  showTitleLink?: boolean;
}

/**
 * The opinion sheet: stars, one of eight reactions (episodes and films) and a private
 * review. Stars and reaction are saved the moment they are set, like marking; the review has its
 * own Save, because text is not a tap.
 */
export function OpinionSheet(p: OpinionSheetProps) {
  const state = useTitleState(p.titleKey);
  const { set } = useOpinion();
  const mine = state.data?.opinions?.[p.target];
  const [text, setText] = useState("");
  const [spoilers, setSpoilers] = useState(false);
  const [audience, setAudience] = useState<"private" | "friends">("private");
  const [loaded, setLoaded] = useState(false);

  // The saved review fills the box once, when the state arrives.
  useEffect(() => {
    if (loaded || !state.data) return;
    setText(mine?.review?.text ?? "");
    setSpoilers(mine?.review?.containsSpoilers ?? false);
    setAudience(mine?.review?.visibility === "private" || !mine?.review ? "private" : "friends");
    setLoaded(true);
  }, [loaded, state.data, mine]);

  const canReact = allowsField(p.target, "reaction");
  const reaction = (mine?.reaction ?? null) as Reaction | null;
  const hasReview = mine?.review != null;
  const reactions = useRef<HTMLDivElement>(null);
  useChosenPop(reactions, reaction);
  const clean = text.trim();

  return (
    <Sheet isOpen={p.isOpen} onOpenChange={p.onOpenChange} title={m.opinion_title()}>
      <p className="t-secondary -mt-2 text-ink-muted">{p.subject}</p>

      <div className="flex flex-col gap-2">
        <span className="t-label">{m.opinion_rating()}</span>
        <Stars
          label={m.opinion_rating()}
          value={mine?.rating ?? null}
          onChange={(rating) => p.target && set(p.target, p.titleKey, { rating })}
          size={36}
        />
      </div>

      {canReact && (
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="t-label mb-2">{m.opinion_reaction()}</legend>
          <div ref={reactions} className="flex flex-wrap gap-1">
            {REACTIONS.map((r) => {
              const on = reaction === r;
              return (
                <button
                  key={r}
                  type="button"
                  aria-label={reactionName(r)}
                  aria-pressed={on}
                  {...(on ? { "data-pop": "" } : {})}
                  onClick={() => set(p.target, p.titleKey, { reaction: on ? null : r })}
                  className={`reaction flex size-11 items-center justify-center rounded-full bg-raised text-2xl outline-hidden transition-[opacity,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)] focus-visible:outline-2 focus-visible:outline-accent ${on ? "outline-2 outline-accent" : "hover:bg-raised-2"} ${reaction && !on ? "scale-[0.92] opacity-40" : ""}`}
                >
                  <span aria-hidden="true">{EMOJI[r]}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className="flex flex-col gap-2">
        <label htmlFor="opinion-review" className="t-label">
          {m.opinion_review()}
        </label>
        <textarea
          id="opinion-review"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          maxLength={10_000}
          className="w-full resize-y field p-3 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        />
        <label className="flex min-h-[var(--size-tap)] items-center gap-3 t-secondary">
          <input
            type="checkbox"
            checked={spoilers}
            onChange={(e) => setSpoilers(e.target.checked)}
            className="size-5 accent-[var(--c-accent)]"
          />
          {m.opinion_spoilers()}
        </label>
        <Segmented
          label={m.opinion_audience()}
          value={audience}
          onChange={setAudience}
          options={[
            { value: "private", label: m.opinion_audience_private() },
            { value: "friends", label: m.opinion_audience_friends() },
          ]}
        />
        <p className="t-meta text-ink-muted">
          {audience === "friends" ? m.opinion_audience_friends_hint() : m.opinion_review_hint()}
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            isDisabled={clean.length === 0}
            onPress={() =>
              set(p.target, p.titleKey, {
                review: { text: clean, containsSpoilers: spoilers, visibility: audience },
              })
            }
          >
            {m.opinion_save_review()}
          </Button>
          {hasReview && (
            <Button
              variant="quiet"
              onPress={() => {
                set(p.target, p.titleKey, { review: null });
                setText("");
                setSpoilers(false);
                setAudience("private");
              }}
            >
              {m.opinion_delete_review()}
            </Button>
          )}
        </div>
      </div>

      {hasReview && (
        <PublicLink kind="review" target={p.target} hint={m.public_link_review_hint()} />
      )}

      {p.showTitleLink && (
        <Link
          to="/title/$key"
          params={{ key: p.titleKey }}
          className="t-label text-accent outline-hidden focus-visible:underline"
        >
          {m.opinion_open_title()}
        </Link>
      )}
    </Sheet>
  );
}
