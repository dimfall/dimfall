import { PRODUCT_NAME } from "@dimfall/core";
import { useEffect } from "react";
import { m } from "../../i18n.ts";
import { reloadOnce } from "../../platform/index.ts";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";

/** An address the app does not know: said plainly, with the way home. */
export function NotFound() {
  return (
    <EmptyState
      title={m.not_found_title()}
      body={m.not_found_body()}
      action={{ to: "/", label: m.not_found_home() }}
    />
  );
}

/** A screen's code that is gone after an update: the old file names no longer exist. */
const staleChunk = (e: unknown) =>
  e instanceof Error &&
  /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(
    e.message,
  );

/**
 * A screen that broke: no raw error, a way to try again. When a new version was
 * released while the app was open, the screen's code is gone; the app then reloads itself once.
 */
export function RouteError({ error, reset }: { error: unknown; reset: () => void }) {
  const stale = staleChunk(error);
  useEffect(() => {
    if (stale) reloadOnce();
  }, [stale]);
  return (
    <ErrorState
      title={stale ? m.error_updated_title({ product: PRODUCT_NAME }) : m.error_screen_title()}
      body={stale ? m.error_updated_body() : m.error_screen_body()}
      onRetry={reset}
    />
  );
}
