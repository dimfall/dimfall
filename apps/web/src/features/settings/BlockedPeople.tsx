// The people whose public comments I do not see, with a way back (ADR 0022).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Group } from "./blocks.tsx";

export function BlockedPeople() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["comment-blocks"],
    queryFn: async () => unwrap(await api.GET("/comment-blocks")),
  });
  const [failed, setFailed] = useState(false);
  const unblock = useMutation({
    mutationFn: async (userId: string) =>
      unwrap(await api.DELETE("/comment-blocks/{userId}", { params: { path: { userId } } })),
    onSuccess: () => setFailed(false),
    onError: () => setFailed(true),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["comment-blocks"] });
      void client.invalidateQueries({ queryKey: ["comments"] });
    },
  });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Group title={m.comments_blocked_title()}>
      <p className="py-3 t-meta text-ink-muted">{m.comments_blocked_hint()}</p>
      <ul className="flex flex-col divide-y divide-hairline">
        {items.map((b) => (
          <li
            key={b.userId}
            className="flex min-h-[var(--size-tap)] items-center justify-between gap-3 py-2"
          >
            <span className="min-w-0 t-body break-words">@{b.username ?? "?"}</span>
            <Button
              variant="quiet"
              isDisabled={unblock.isPending}
              onPress={() => unblock.mutate(b.userId)}
            >
              {m.comments_unblock()}
            </Button>
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="py-3 t-secondary text-danger">
          {m.comments_failed()}
        </p>
      )}
    </Group>
  );
}
