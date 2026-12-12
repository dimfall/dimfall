// Sheet where an admin picks the title for an unmatched media-server item.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Poster } from "../../ui/Poster.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useSearch } from "../tracking/queries.ts";

/** An unmatched item from a media server's queue. */
export interface Queued {
  serverId: string;
  userId: string;
  itemId: string;
  label: string;
  kind: "movie" | "tv";
  search: { title: string; year: number | null } | null;
}

/**
 * Choose the film or series for a queued viewing by hand. It searches for the name
 * the server gave, with the same year first: the best guesses with posters. The choice holds for
 * everyone on the server and for every later viewing of it.
 */
export function PickMatch({
  item,
  onClose,
  queueKey,
  serversKey,
}: {
  item: Queued;
  onClose: () => void;
  queueKey: readonly unknown[];
  serversKey: readonly unknown[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState(item.search?.title ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const search = useSearch(q);
  const year = item.search?.year ?? null;
  const results = (search.data?.pages.flatMap((p) => p.items) ?? [])
    .filter((r) => r.kind === item.kind)
    .sort((a, b) => Number(b.year === year) - Number(a.year === year));

  async function choose(key: string, title: string) {
    setBusy(key);
    setError(undefined);
    try {
      const r = unwrap(
        await api.POST("/media-servers/{id}/unmatched/{userId}/{itemId}/match", {
          params: { path: { id: item.serverId, userId: item.userId, itemId: item.itemId } },
          body: { titleKey: key },
        }),
      );
      client.setQueryData(queueKey, r);
      void client.invalidateQueries({ queryKey: serversKey });
      const still = r.items.some((i) => i.serverId === item.serverId && i.itemId === item.itemId);
      toast.show({
        message: still ? m.media_pick_episode_missing({ title }) : m.media_picked({ title }),
      });
      onClose();
    } catch (e) {
      setError(problemCode(e) === "not_found" ? m.media_pick_gone() : m.media_link_failed());
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={item.kind === "movie" ? m.media_pick_film() : m.media_pick_series()}
    >
      <div className="flex flex-col gap-4">
        <p className="t-secondary text-ink-muted">{m.media_pick_intro({ label: item.label })}</p>
        <TextField label={m.media_pick_search()} type="search" value={q} onChange={setQ} />
        {error && (
          <p role="alert" className="t-secondary text-danger">
            {error}
          </p>
        )}
        {search.isFetching && results.length === 0 ? (
          <Skeleton className="h-24 w-full" />
        ) : q.trim() && results.length === 0 ? (
          <p className="t-secondary text-ink-muted">{m.media_pick_none()}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-hairline">
            {results.map((r) => (
              <li key={r.key} className="flex items-center gap-3 py-2">
                <Poster path={r.posterPath} title={r.title} size="row" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="t-body line-clamp-2 break-words">{r.title}</span>
                  {r.year && <span className="t-meta text-ink-muted">{r.year}</span>}
                </div>
                <Button
                  variant="secondary"
                  isDisabled={busy !== null}
                  aria-label={m.media_pick_this({ title: r.title })}
                  onPress={() => void choose(r.key, r.title)}
                >
                  {busy === r.key ? m.busy() : m.media_pick()}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
