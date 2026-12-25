// The Requests tab of Discover, and My requests in Settings.
import { TriangleAlert, WifiOff } from "lucide-react";
import { useRef } from "react";
import { problemStatus } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { useFlip } from "../../ui/flip.ts";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { MyRequests } from "./MyRequests.tsx";
import { PendingRequests } from "./PendingRequests.tsx";
import { useMyRequests, useWaitingRequests } from "./queries.ts";

const SKELETONS = [0, 1, 2, 3];

/**
 * The requests waiting for approval (for who may approve), then my own. `onlyMine` is the page in
 * Settings, which has its own heading and leaves approving to Discover.
 */
export function RequestsTab({ onlyMine = false }: { onlyMine?: boolean }) {
  const online = useOnline();
  const mine = useMyRequests();
  const queue = useWaitingRequests(!onlyMine && mine.data?.connected === true);
  const page = useRef<HTMLDivElement>(null);
  useFlip(page);

  if (!mine.data) {
    if (!online) return <p className="t-body text-ink-muted">{m.requests_offline_empty()}</p>;
    if (mine.isError) {
      return <ErrorState body={m.requests_load_failed()} onRetry={() => void mine.refetch()} />;
    }
    return (
      <div
        role="status"
        aria-label={m.requests_loading()}
        className="flex max-w-[720px] flex-col gap-3"
      >
        {SKELETONS.map((i) => (
          <Skeleton key={i} className="h-32 w-full" />
        ))}
      </div>
    );
  }

  // Only Seerr itself answers the queue, so a 502 there means Seerr is not answering.
  const seerrDown = mine.data.seerrDown || problemStatus(queue.error) === 502;
  const waiting = queue.data?.items ?? [];
  return (
    <div ref={page} className="relative flex max-w-[720px] flex-col gap-8">
      {!online ? (
        <Notice icon={WifiOff} body={m.requests_offline()} />
      ) : seerrDown ? (
        <Notice
          icon={TriangleAlert}
          title={m.requests_seerr_down()}
          body={m.requests_seerr_down_body()}
        />
      ) : mine.isError ? (
        <Notice icon={TriangleAlert} body={m.requests_stale()} />
      ) : null}
      {online && queue.isError && !seerrDown && !queue.data && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="t-secondary text-ink-muted">{m.pending_failed()}</p>
          <Button variant="secondary" onPress={() => void queue.refetch()}>
            {m.try_again()}
          </Button>
        </div>
      )}
      {waiting.length > 0 && <PendingRequests items={waiting} locked={!online || seerrDown} />}
      <MyRequests
        items={mine.data.items}
        alone={waiting.length === 0}
        seerrDown={seerrDown}
        heading={!onlyMine}
      />
    </div>
  );
}

function Notice({
  icon: Icon,
  title,
  body,
}: {
  icon: typeof WifiOff;
  title?: string;
  body: string;
}) {
  return (
    <div role="status" className="flex items-start gap-3 rounded-2xl bg-raised p-4">
      <Icon size={20} className="flex-none text-warning" aria-hidden="true" />
      <div className="flex flex-col gap-1">
        {title && <strong className="t-label text-ink">{title}</strong>}
        <span className="t-secondary text-ink-muted">{body}</span>
      </div>
    </div>
  );
}
