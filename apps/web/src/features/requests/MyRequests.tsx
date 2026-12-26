// My own requests and where each stands.
import { Link } from "@tanstack/react-router";
import { m } from "../../i18n.ts";
import { EmptyState } from "../../ui/EmptyState.tsx";
import { type RequestItem, RequestRow } from "./RequestRow.tsx";

/** The heading, where the focus goes once the last waiting request is decided. */
export const MY_REQUESTS_ID = "my-requests";

/**
 * From my own Seerr account when it matches (also what I asked for in Seerr itself), otherwise the
 * requests made from this app. Only ever mine. `alone` when nothing else is on the tab, so an
 * empty list can speak for the whole of it.
 */
export function MyRequests({
  items,
  alone,
  seerrDown,
  heading = true,
}: {
  items: RequestItem[];
  alone: boolean;
  /** Seerr did not answer, so an empty list says nothing. */
  seerrDown: boolean;
  /** Off where the page around it already carries this name. */
  heading?: boolean;
}) {
  if (items.length === 0 && seerrDown) return null;
  const empty = {
    body: m.requests_empty(),
    action: { to: "/discover" as const, label: m.requests_look_around() },
  };
  if (items.length === 0 && alone)
    return <EmptyState title={m.requests_empty_title()} {...empty} />;
  return (
    <section data-flip="mine" className="flex flex-col gap-2">
      {heading && (
        <h2 id={MY_REQUESTS_ID} tabIndex={-1} className="t-section-title outline-hidden">
          {m.requests_mine()}
        </h2>
      )}
      {items.length === 0 ? (
        <EmptyState art="none" {...empty} />
      ) : (
        <ul aria-label={m.requests_mine()} className="flex flex-col divide-y divide-hairline">
          {items.map((i) => {
            const title = i.title ?? m.requests_unknown_title();
            return (
              <RequestRow
                key={`${i.id ?? ""}${i.titleKey}${i.requestedAt}`}
                item={i}
                actions={
                  i.status === "available" && (
                    <Link
                      to="/title/$key"
                      params={{ key: i.titleKey }}
                      aria-label={m.requests_open_label({ title })}
                      className="hidden min-h-[var(--size-tap)] items-center rounded-full bg-raised px-6 t-label text-ink outline-hidden transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-hover active:scale-[0.98] sm:inline-flex focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {m.requests_open()}
                    </Link>
                  )
                }
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}
