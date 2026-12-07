import { type ImgHTMLAttributes, useState } from "react";

/**
 * An image that fades in once it has loaded (opacity over base, enter) instead of drawing line by
 * line. One that is already there (the cache, or a poster handed over from the previous screen)
 * shows at once, so nothing flickers.
 */
export function FadeImg({
  className = "",
  onLoad,
  shownClass = "opacity-100",
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & {
  /** The opacity once loaded, for an image that is dimmed on purpose (a hero's backdrop). */
  shownClass?: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    // biome-ignore lint/a11y/useAltText: the alt text is passed through in props
    <img
      {...props}
      ref={(el) => {
        if (el?.complete && el.naturalWidth > 0) setShown(true);
      }}
      onLoad={(e) => {
        setShown(true);
        onLoad?.(e);
      }}
      className={`transition-opacity duration-[var(--duration-base)] ease-[var(--ease-enter)] ${shown ? shownClass : "opacity-0"} ${className}`}
    />
  );
}
