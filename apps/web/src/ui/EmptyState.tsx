import { Link, type LinkProps } from "@tanstack/react-router";
import { EmptyArt, type EmptyArtKind } from "./EmptyArt.tsx";

/**
 * A screen with nothing on it yet: a small drawing, what will appear here, and the
 * one step that fills it. The same shape everywhere, next to ErrorState.
 */
export function EmptyState({
  title,
  body,
  action,
  secondary,
  art = "posters",
  ...rest
}: {
  /** Left out inside a section that already has its own heading. */
  title?: string;
  body: string;
  action?: {
    to: LinkProps["to"];
    params?: Record<string, string>;
    search?: Record<string, string>;
    label: string;
  };
  /** A second way to fill it, quieter than the first. */
  secondary?: { to: LinkProps["to"]; label: string };
  /** The drawing above the words; `none` for a quiet one inside a panel. */
  art?: EmptyArtKind | "none";
  "data-flip"?: string;
}) {
  return (
    <div {...rest} className="flex max-w-[480px] flex-col items-start gap-3">
      {art !== "none" && (
        <div className="-ml-3 mb-1">
          <EmptyArt kind={art} />
        </div>
      )}
      {title && <h2 className="t-section-title">{title}</h2>}
      <p className="t-body text-ink-muted">{body}</p>
      {(action || secondary) && (
        <div className="flex flex-wrap items-center gap-3">
          {action && (
            <Link
              to={action.to}
              {...(action.params ? { params: action.params as never } : {})}
              {...(action.search ? { search: action.search as never } : {})}
              className="inline-flex min-h-[var(--size-tap)] items-center rounded-full bg-accent px-6 t-label text-on-accent outline-hidden transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {action.label}
            </Link>
          )}
          {secondary && (
            <Link
              to={secondary.to}
              className="inline-flex min-h-[var(--size-tap)] items-center rounded-full bg-raised px-6 t-label text-ink outline-hidden transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-raised-2 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {secondary.label}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
