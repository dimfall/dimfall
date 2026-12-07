import { Film } from "lucide-react";
import { useState } from "react";
import { FadeImg } from "./FadeImg.tsx";

type Size = "w92" | "w185" | "w342" | "w780" | "w1280";

/** "The Lantern Keepers" → "LK": up to two letters for a cover without artwork. */
export function initials(title: string): string {
  const words = title
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  const main = words.length > 1 && /^(the|a|an)$/i.test(words[0] ?? "") ? words.slice(1) : words;
  return main
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase() ?? "")
    .join("");
}

/** The path TMDB gave, served through our image cache (ADR 0017). */
export const imageUrl = (path: string | null | undefined, size: Size) =>
  path ? `/api/images/${size}${path}` : null;

/** A wide image across the screen: a phone takes the 780 wide one, a wide screen the 1280. */
export const backdropSrcSet = (path: string | null | undefined) =>
  path ? `${imageUrl(path, "w780")} 780w, ${imageUrl(path, "w1280")} 1280w` : undefined;

export interface PosterProps {
  path: string | null | undefined;
  title: string;
  /** A size from the design tokens; the height follows the 2:3 ratio. `grid` fills its cell. */
  size?: "row" | "rail" | "grid";
  /** 0 to 1: the progress bar on the poster's bottom edge. */
  progress?: number;
  className?: string;
  /** Load at once (the title page's poster): it is what the eye lands on. */
  eager?: boolean;
  /** Lift and zoom when the link or button around it is hovered (styles/app.css); default on. */
  lift?: boolean;
}

/**
 * A poster: radius 8 with the 1px inner edge so dark artwork does not merge into the ground, a
 * quiet placeholder when there is no artwork, and an optional progress bar on the bottom edge.
 */
export function Poster({
  path,
  title,
  size = "rail",
  progress,
  className = "",
  eager = false,
  lift = true,
}: PosterProps) {
  const [failed, setFailed] = useState(false);
  const src = imageUrl(path, size === "grid" ? "w342" : "w185");
  const width = { row: "var(--size-poster-row)", rail: "var(--size-poster-rail)", grid: "100%" }[
    size
  ];
  return (
    <div
      data-poster
      data-poster-path={path ?? undefined}
      className={`relative flex-none overflow-hidden rounded-md bg-raised-2 ${lift ? "poster-lift" : ""} ${className}`}
      style={{ width, aspectRatio: "2 / 3" }}
    >
      {src && !failed ? (
        <FadeImg
          src={src}
          srcSet={`${imageUrl(path, "w185")} 185w, ${imageUrl(path, "w342")} 342w`}
          sizes={
            size === "grid" ? "(min-width: 1024px) 16vw, 30vw" : size === "row" ? "72px" : "104px"
          }
          alt={title}
          loading={eager ? "eager" : "lazy"}
          decoding={eager ? "sync" : "async"}
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        // No artwork: a cover of its own, the title's initials on a gradient, so a row
        // of these still tells them apart. Without a title only the film mark.
        <div
          className="flex size-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-raised-2 via-raised to-accent-soft text-ink-muted"
          {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
        >
          {initials(title) ? (
            <span
              aria-hidden="true"
              className={`${size === "row" ? "t-label" : "t-large-title"} text-ink`}
            >
              {initials(title)}
            </span>
          ) : (
            <Film size={size === "row" ? 20 : 28} strokeWidth={1.5} aria-hidden="true" />
          )}
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 rounded-md shadow-[inset_0_0_0_1px_var(--c-poster-edge)]" />
      {progress !== undefined && (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-poster-scrim">
          <div
            className="h-full origin-left bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
            style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }}
          />
        </div>
      )}
    </div>
  );
}
