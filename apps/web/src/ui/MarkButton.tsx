import { Check } from "lucide-react";
import { useRef } from "react";
import { Button } from "react-aria-components";
import { tick } from "../platform/index.ts";

export interface MarkButtonProps {
  /** Whether this episode or film is already watched. */
  done: boolean;
  onPress: () => void;
  /** Spoken name, e.g. "Mark S2E5 as watched". */
  label: string;
  size?: "lg" | "md";
  isDisabled?: boolean;
}

/**
 * The mark button (design system): a raised circle with a quiet check that fills with the accent
 * once done. A check, not a plus: "+" is adding to the watchlist elsewhere. Only transform and opacity animate; the fill is a stacked layer fading in, the check scales 0.7 to 1 with
 * it, and a ring leaves the button once (the motion pass); a new tap restarts the ring.
 */
export function MarkButton({ done, onPress, label, size = "lg", isDisabled }: MarkButtonProps) {
  // The ring plays once each time the button turns done (not on first render); the key restarts it.
  const was = useRef(done);
  const rings = useRef(0);
  if (done && !was.current) rings.current += 1;
  was.current = done;
  return (
    <Button
      onPress={() => {
        // A tick under the finger as it marks; nothing on unmarking.
        if (!done) tick();
        onPress();
      }}
      isDisabled={isDisabled}
      aria-label={label}
      data-mark=""
      className={`relative flex-none rounded-full bg-raised text-ink outline-hidden ${size === "lg" ? "size-[var(--size-mark)] lg:size-12" : "size-[var(--size-tap)]"} transition-transform duration-[var(--duration-instant)] pressed:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-0 rounded-full bg-accent transition-opacity duration-[var(--duration-instant)] ease-[var(--ease-enter)] ${done ? "opacity-100" : "opacity-0"}`}
      />
      {rings.current > 0 && done && (
        <span key={rings.current} aria-hidden="true" className="mark-ring" />
      )}
      <span className="relative flex size-full items-center justify-center">
        {done ? (
          <Check
            key="done"
            size={size === "lg" ? 26 : 22}
            strokeWidth={2.5}
            className="check-in text-on-accent"
            aria-hidden="true"
          />
        ) : (
          <Check
            key="todo"
            size={size === "lg" ? 26 : 22}
            strokeWidth={2.25}
            className="icon-in text-ink-muted"
            aria-hidden="true"
          />
        )}
      </span>
    </Button>
  );
}
