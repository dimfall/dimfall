import { m } from "../../i18n.ts";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useMyRequests } from "./queries.ts";
import { RequestRow } from "./RequestRow.tsx";

/**
 * My requests through Seerr and where each stands: from my own Seerr account when it
 * has my confirmed e-mail address (also what I asked for in Seerr itself), otherwise the ones made
 * from this app. Only ever mine. Without Seerr, or when the list cannot be read, nothing shows.
 */
export function MyRequests() {
  const q = useMyRequests();
  if (q.isPending) return <Skeleton className="h-24 w-full" />;
  if (!q.data?.connected) return null;
  const { items, source } = q.data;
  return (
    <div className="flex flex-col gap-3">
      <p className="t-body text-ink-muted">
        {source === "seerr" ? m.requests_intro_seerr() : m.requests_intro_local()}
      </p>
      {items.length === 0 ? (
        <p className="t-secondary text-ink-muted">{m.requests_empty()}</p>
      ) : (
        <ul aria-label={m.requests_title()} className="flex flex-col divide-y divide-hairline">
          {items.map((i) => (
            <RequestRow key={`${i.id ?? ""}${i.titleKey}${i.requestedAt}`} item={i} />
          ))}
        </ul>
      )}
    </div>
  );
}
