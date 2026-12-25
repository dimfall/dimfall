// One Seerr request in a list.
import type { paths } from "@dimfall/api-client";
import { Link } from "@tanstack/react-router";
import { Check, Clock, type LucideIcon, TriangleAlert, X } from "lucide-react";
import { getLocale, m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { Poster } from "../../ui/Poster.tsx";

type Mine = paths["/server/requests"]["get"]["responses"][200]["content"]["application/json"];
/** One request as the server lists it. */
export type RequestItem = Mine["items"][number];

const STATUS: Record<
  RequestItem["status"],
  { text: () => string; icon: LucideIcon; tone: string }
> = {
  pending: { text: () => m.requests_status_pending(), icon: Clock, tone: "text-ink-muted" },
  approved: { text: () => m.requests_status_approved(), icon: Clock, tone: "text-ink-muted" },
  available: { text: () => m.requests_status_available(), icon: Check, tone: "text-success" },
  declined: { text: () => m.requests_status_declined(), icon: X, tone: "text-danger" },
  failed: { text: () => m.requests_status_failed(), icon: TriangleAlert, tone: "text-danger" },
  requested: { text: () => m.requests_status_requested(), icon: Clock, tone: "text-ink-muted" },
};

/** "21 Dec", with the year when it is not this one; empty when the date is unknown. */
function shortDate(at: Date) {
  if (!(at.getTime() > 0)) return "";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  }).format(at);
}

/** "Film", "Season 2", "Seasons 1 and 2". */
function what(item: RequestItem) {
  if (item.titleKey.startsWith("movie:")) return m.requests_film();
  if (!item.seasons?.length) return m.requests_series();
  const list = new Intl.ListFormat(getLocale(), { type: "conjunction" });
  return m.requests_seasons({
    count: item.seasons.length,
    list: list.format(item.seasons.map(String)),
  });
}

/**
 * One request: poster, title (the whole row opens its page), what was asked for and when or by
 * whom, and where it stands. Actions, when there are any, sit at the end, on a phone below.
 */
export function RequestRow({
  item,
  waiting = false,
  actions,
}: {
  item: RequestItem;
  /** In the approval queue: says who asked, not where it stands. */
  waiting?: boolean;
  actions?: React.ReactNode;
}) {
  const title = item.title ?? m.requests_unknown_title();
  const at = new Date(item.requestedAt);
  const known = at.getTime() > 0;
  const when =
    waiting && item.requestedBy
      ? known
        ? m.requests_asked_by({ name: item.requestedBy, when: agoLabel(at.toISOString()) })
        : m.requests_by({ name: item.requestedBy })
      : shortDate(at);
  const status = STATUS[item.status];
  return (
    <li
      data-flip={item.id ?? item.titleKey}
      className="relative flex flex-wrap items-center gap-x-3 gap-y-2 py-3 sm:flex-nowrap"
    >
      <Poster path={item.posterPath} title={item.title ?? ""} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="t-row-title break-words">
          <Link
            to="/title/$key"
            params={{ key: item.titleKey }}
            className="text-ink outline-hidden after:absolute after:inset-0 after:rounded-lg hover:underline focus-visible:after:outline-2 focus-visible:after:outline-accent"
          >
            {title}
          </Link>
        </h3>
        <span className="t-meta text-ink-muted">
          {[what(item), when].filter(Boolean).join(" · ")}
        </span>
        {!waiting && (
          <span className={`flex items-center gap-1.5 t-secondary ${status.tone}`}>
            <status.icon size={16} className="flex-none" aria-hidden="true" />
            {status.text()}
          </span>
        )}
      </div>
      {actions && (
        <div className="relative flex basis-full justify-end gap-2 sm:basis-auto">{actions}</div>
      )}
    </li>
  );
}
