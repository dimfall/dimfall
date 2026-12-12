// One Seerr request in a list.
import type { paths } from "@dimfall/api-client";
import { Link } from "@tanstack/react-router";
import { m } from "../../i18n.ts";
import { Poster } from "../../ui/Poster.tsx";

type Mine = paths["/server/requests"]["get"]["responses"][200]["content"]["application/json"];
/** One request as the server lists it. */
export type RequestItem = Mine["items"][number];

const STATUS: Record<RequestItem["status"], { text: () => string; tone: string }> = {
  pending: { text: () => m.requests_status_pending(), tone: "bg-raised text-ink" },
  approved: { text: () => m.requests_status_approved(), tone: "bg-raised text-ink" },
  available: { text: () => m.requests_status_available(), tone: "bg-accent-soft text-accent" },
  declined: { text: () => m.requests_status_declined(), tone: "bg-raised text-ink-muted" },
  failed: { text: () => m.requests_status_failed(), tone: "bg-raised text-danger" },
  requested: { text: () => m.requests_status_requested(), tone: "bg-raised text-ink" },
};

/**
 * One request: poster, title (to its page), the seasons asked for, who asked (the admin's queue)
 * and where it stands. Actions, when there are any, sit at the end.
 */
export function RequestRow({
  item,
  showStatus = true,
  children,
}: {
  item: RequestItem;
  showStatus?: boolean;
  children?: React.ReactNode;
}) {
  const title = item.title ?? m.requests_unknown_title();
  const status = STATUS[item.status];
  return (
    <li className="flex items-center gap-3 py-2">
      <Poster path={item.posterPath} title={item.title ?? ""} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link
          to="/title/$key"
          params={{ key: item.titleKey }}
          className="t-row-title break-words text-ink outline-hidden hover:underline focus-visible:underline"
        >
          {title}
        </Link>
        {item.seasons && item.seasons.length > 0 && (
          <span className="t-meta text-ink-muted">
            {m.requests_seasons({ list: item.seasons.join(", ") })}
          </span>
        )}
        {item.requestedBy && (
          <span className="t-meta text-ink-muted">{m.requests_by({ name: item.requestedBy })}</span>
        )}
        {showStatus && (
          <span
            className={`inline-flex w-fit items-center rounded-full px-2.5 py-0.5 t-meta ${status.tone}`}
          >
            {status.text()}
          </span>
        )}
      </div>
      {children}
    </li>
  );
}
