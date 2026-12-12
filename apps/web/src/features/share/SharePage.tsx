// The Web Share Target page.
import { parseShare } from "@dimfall/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ApiProblem, api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Skeleton } from "../../ui/Skeleton.tsx";

/** What the browser passes when something is shared to the app. */
export interface ShareParams {
  title?: string;
  text?: string;
  url?: string;
}

/**
 * The target of the share sheet (Web Share Target). A TMDB link opens its
 * title, an IMDb link is looked up through TMDB, and anything else becomes a search for what the
 * shared title says. This route replaces itself, so Back does not return here.
 */
export function SharePage({ params }: { params: ShareParams }) {
  const navigate = useNavigate();
  const [failed, setFailed] = useState<"none" | "unknown" | "offline" | null>(null);

  useEffect(() => {
    const target = parseShare(params);
    let cancelled = false;
    (async () => {
      if (target.type === "title") {
        await navigate({ to: "/title/$key", params: { key: target.key }, replace: true });
      } else if (target.type === "search") {
        await navigate({ to: "/search", search: { q: target.query }, replace: true });
      } else if (target.type === "imdb") {
        try {
          const found = unwrap(
            await api.GET("/lookup/imdb/{imdbId}", { params: { path: { imdbId: target.imdbId } } }),
          );
          if (!cancelled)
            await navigate({ to: "/title/$key", params: { key: found.key }, replace: true });
        } catch (e) {
          if (!cancelled)
            setFailed(e instanceof ApiProblem && e.status === 404 ? "unknown" : "offline");
        }
      } else {
        setFailed("none");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params, navigate]);

  if (!failed) {
    return (
      <div role="status" aria-label={m.share_opening()} className="flex flex-col gap-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-24 w-full max-w-[480px]" />
      </div>
    );
  }
  return (
    <div className="flex max-w-[480px] flex-col gap-3">
      <h1 className="t-section-title">
        {failed === "none"
          ? m.share_none_title()
          : failed === "unknown"
            ? m.share_unknown_title()
            : m.share_offline_title()}
      </h1>
      <p className="t-body text-ink-muted">
        {failed === "none"
          ? m.share_none_body()
          : failed === "unknown"
            ? m.share_unknown_body()
            : m.share_offline_body()}
      </p>
      <div>
        <Link
          to="/search"
          className="inline-flex min-h-[var(--size-tap)] items-center rounded-full bg-accent px-6 t-label text-on-accent outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {m.share_search()}
        </Link>
      </div>
    </div>
  );
}
