import type { Ref } from "react";
import { Button as AriaButton, type ButtonProps } from "react-aria-components";
import { haptic } from "../platform/index.ts";

type Variant = "primary" | "secondary" | "quiet" | "danger";

const base =
  "inline-flex min-h-[var(--size-tap)] items-center justify-center gap-2 rounded-full px-6 t-label " +
  "transition-[transform,translate,scale,opacity,background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] " +
  "pressed:scale-[0.98] disabled:opacity-40 outline-hidden focus-visible:outline-2 " +
  "focus-visible:outline-offset-2 focus-visible:outline-accent";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-on-accent",
  secondary: "bg-raised text-ink hover:bg-hover",
  quiet: "bg-transparent text-ink-muted hover:bg-hover hover:text-ink",
  // The last step of something that cannot be undone (delete, disconnect).
  danger: "bg-danger text-on-accent",
};

/**
 * The main action is gold, the rest stays quiet (Marquee Gold); the confirmation of something that
 * cannot be undone is red. Press feedback is transform only.
 */
export function Button({
  variant = "primary",
  className,
  ...props
}: ButtonProps & { variant?: Variant; ref?: Ref<HTMLButtonElement> }) {
  return (
    <AriaButton
      {...props}
      // A warning haptic on the last step of something that cannot be undone.
      onPress={(e) => {
        if (variant === "danger") haptic("warning");
        props.onPress?.(e);
      }}
      className={(s) =>
        `${base} ${variants[variant]} ${typeof className === "function" ? className(s) : (className ?? "")}`
      }
    />
  );
}
