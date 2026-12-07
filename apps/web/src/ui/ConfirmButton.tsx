import { useEffect, useState } from "react";
import { Button } from "./Button.tsx";

/** How long the armed state waits for the second tap before it lets go. */
const ARMED_MS = 4000;

/**
 * An action that cannot be taken back (remove, block, warn, ban): the first tap arms it and says
 * exactly what will happen; the second tap does it. It lets go by itself after a few seconds, when
 * focus leaves it, or on Escape. The armed text is also announced, because a label that changes on
 * a focused button is not read out by every screen reader. Only the armed state is red, so the
 * warning feel comes at the moment of the decision (design system: danger is the last step).
 */
export function ConfirmButton({
  label,
  armedLabel,
  ariaLabel,
  onConfirm,
  isDisabled,
  variant = "quiet",
}: {
  label: string;
  /** What the second tap will do, e.g. "Ban @sam for 7 days?" */
  armedLabel: string;
  /** A fuller name for the first state, e.g. "Block @sam"; defaults to the label. */
  ariaLabel?: string;
  onConfirm: () => void;
  isDisabled?: boolean;
  variant?: "secondary" | "quiet";
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <>
      <Button
        variant={armed ? "danger" : variant}
        isDisabled={isDisabled}
        aria-label={armed ? armedLabel : (ariaLabel ?? label)}
        onPress={() => {
          if (!armed) return setArmed(true);
          setArmed(false);
          onConfirm();
        }}
        onBlur={() => setArmed(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && armed) {
            setArmed(false);
            e.stopPropagation();
          }
        }}
      >
        {armed ? armedLabel : label}
      </Button>
      <span role="status" className="sr-only">
        {armed ? armedLabel : ""}
      </span>
    </>
  );
}
