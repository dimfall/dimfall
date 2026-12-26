import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { copyText } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";

/**
 * The optional webhook (ADR 0007, ADR 0008): a secret address the media server calls when
 * something is played, so viewings arrive at once instead of within five minutes. The address only
 * makes the poll run now, so any template of the server's webhook works.
 */
export function MediaWebhook({
  server,
  serversKey,
}: {
  server: { id: string; kind: "jellyfin" | "emby" | "plex"; webhook: boolean };
  serversKey: readonly unknown[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const key = [...serversKey, server.id, "webhook"];
  const q = useQuery({
    queryKey: key,
    queryFn: async () =>
      unwrap(await api.GET("/media-servers/{id}/webhook", { params: { path: { id: server.id } } })),
    enabled: server.webhook,
  });
  const [busy, setBusy] = useState(false);

  async function set(on: boolean) {
    setBusy(true);
    try {
      const r = unwrap(
        await api.PUT("/media-servers/{id}/webhook", {
          params: { path: { id: server.id } },
          body: { on },
        }),
      );
      client.setQueryData(key, r);
      void client.invalidateQueries({ queryKey: serversKey, exact: true });
    } catch {
      toast.show({ message: m.media_link_failed() });
    } finally {
      setBusy(false);
    }
  }

  const address = q.data?.url ?? q.data?.path ?? null;
  const steps = {
    jellyfin: m.media_hook_jellyfin(),
    emby: m.media_hook_emby(),
    plex: m.media_hook_plex(),
  }[server.kind];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <span className="t-label">{m.media_hook_label()}</span>
        <Toggle
          label={m.media_hook_label()}
          isSelected={server.webhook}
          onChange={(on) => void set(on)}
          isDisabled={busy}
        />
      </div>
      <p className="t-meta text-ink-muted">{m.media_hook_intro()}</p>
      {server.webhook &&
        (q.isPending ? (
          <Skeleton className="h-12 w-full" />
        ) : q.isError ? (
          <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />
        ) : address ? (
          <div className="flex flex-col gap-2">
            <code className="t-meta block select-all break-all rounded-md bg-ground px-3 py-2">
              {address}
            </code>
            {!q.data?.url && <p className="t-meta text-ink-muted">{m.media_hook_no_address()}</p>}
            <p className="t-meta text-ink-muted">{steps}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                className="ring-1 ring-inset ring-field-edge"
                onPress={async () =>
                  toast.show({
                    message: (await copyText(address))
                      ? m.media_hook_copied()
                      : m.link_copy_failed(),
                  })
                }
              >
                {m.media_hook_copy()}
              </Button>
              {/* The old address stops at once, so the server has to be told the new one. */}
              <ConfirmButton
                label={m.media_hook_new()}
                armedLabel={m.media_hook_new_confirm()}
                onConfirm={() => void set(true)}
                isDisabled={busy}
              />
            </div>
          </div>
        ) : null)}
    </div>
  );
}
