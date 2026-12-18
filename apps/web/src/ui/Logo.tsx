import { PRODUCT_NAME } from "@dimfall/core";

/** The mark's shapes: ink stem, amber folds (design/brand). The D sits within x 22–84, y 18–82. */
function MarkPaths() {
  return (
    <>
      <path
        d="M40 18 H52 A32 32 0 0 1 52 82 H40 V66 H52 A16 16 0 0 0 52 34 H40 Z"
        fill="var(--c-accent)"
      />
      <path d="M30 18 H44 V82 H30 A4 4 0 0 1 26 78 V22 A4 4 0 0 1 30 18 Z" fill="var(--c-ink)" />
      <path d="M52 18 H38 A4 4 0 0 0 34 22 V30 A4 4 0 0 0 38 34 H52 Z" fill="var(--c-accent)" />
      <path d="M52 82 H26 A4 4 0 0 1 22 78 V70 A4 4 0 0 1 26 66 H52 Z" fill="var(--c-accent)" />
    </>
  );
}

/** The Dimfall mark on its own, in a square with room around it (app icon, phone header). */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <MarkPaths />
    </svg>
  );
}

/**
 * The name with the mark as its first letter: the D is not written twice. The mark is cropped to
 * the D and set at cap height on the text's baseline, so it reads as a letter of the word. Takes
 * the type style of where it stands (`className`).
 */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-baseline leading-none ${className}`}>
      <svg
        viewBox="22 18 62 64"
        aria-hidden="true"
        className="flex-none"
        style={{ height: "0.74em", width: "0.72em", marginRight: "0.02em" }}
      >
        <MarkPaths />
      </svg>
      {/* Drawn by CSS, so the visible text is the name read aloud (the sr-only one), not a part of it. */}
      <span
        aria-hidden="true"
        data-rest={PRODUCT_NAME.slice(1)}
        className="after:content-[attr(data-rest)]"
      />
      <span className="sr-only">{PRODUCT_NAME}</span>
    </span>
  );
}
