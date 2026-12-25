import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Form } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useDirty } from "../settings/unsaved.tsx";

/**
 * Jellystat on a Jellyfin server (ADR 0007): its sessions, from the day it was installed, join the
 * Playback Reporting log as the history's dated viewings. The admin sets it up (kept only when it answers), tests it, imports everyone's
 * history from it again, or removes it. The key is never shown again; a fault shows here.
 */
export function MediaJellystat({
  server,
  serversKey,
}: {
  server: {
    id: string;
    name: string;
    links: unknown[];
    jellystat: { url: string; error: string | null } | null;
  };
  serversKey: readonly unknown[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const t = server.jellystat;
  const [url, setUrl] = useState(t?.url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  useDirty(url !== (t?.url ?? "") || apiKey !== "", {
    reset: () => {
      setUrl(t?.url ?? "");
      setApiKey("");
    },
  });
  const [confirming, setConfirming] = useState(false);
  // The button that asked is gone while the question is open; focus goes back to it afterwards.
  const [returning, setReturning] = useState(false);
  const again = `jellystat-again-${server.id}`;
  useEffect(() => {
    if (!returning || confirming || busy) return;
    document.getElementById(again)?.focus();
    setReturning(false);
  }, [returning, confirming, busy, again]);
  const path = { params: { path: { id: server.id } } };

  async function run(
    work: () => Promise<{ data?: unknown; error?: unknown; response: Response }>,
    done?: string,
  ) {
    setBusy(true);
    try {
      client.setQueryData(serversKey, unwrap(await work()));
      if (done) toast.show({ message: done });
      return true;
    } catch (e) {
      toast.show({ message: m.jellystat_failed({ reason: (e as Error).message }) });
      // A failed test changed the status shown here.
      void client.invalidateQueries({ queryKey: serversKey, exact: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form
      className="flex flex-col gap-3 border-t border-hairline pt-4"
      aria-label={m.jellystat_label()}
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () => api.PUT("/media-servers/{id}/jellystat", { ...path, body: { url, apiKey } }),
          m.jellystat_connected(),
        ).then((ok) => ok && setApiKey(""));
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="t-label">{m.jellystat_label()}</span>
        {t ? (
          <span
            className={`inline-flex items-center gap-1 t-meta ${t.error ? "text-danger" : "text-accent"}`}
          >
            {t.error ? (
              <CircleAlert size={14} aria-hidden="true" />
            ) : (
              <CheckCircle2 size={14} aria-hidden="true" />
            )}
            {t.error ? m.jellystat_error({ reason: t.error }) : m.integration_on()}
          </span>
        ) : (
          <span className="t-meta text-ink-muted">{m.integration_off()}</span>
        )}
      </div>
      <p className="t-meta text-ink-muted">{m.jellystat_intro()}</p>
      <TextField
        label={m.jellystat_url()}
        hint={m.media_address_example({ example: "http://192.168.1.10:3000" })}
        value={url}
        onChange={setUrl}
        type="url"
        isRequired
      />
      <TextField
        label={m.jellystat_key()}
        hint={t ? m.jellystat_key_kept() : m.jellystat_key_hint()}
        value={apiKey}
        onChange={setApiKey}
        type="password"
        autoComplete="off"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          className="ring-1 ring-inset ring-field-edge"
          isDisabled={busy || !url || apiKey.length < 8}
        >
          {t ? m.integration_update() : m.integration_connect()}
        </Button>
        {t && (
          <>
            <Button
              variant="quiet"
              isDisabled={busy}
              onPress={() =>
                void run(
                  () => api.POST("/media-servers/{id}/jellystat/test", path),
                  m.jellystat_test_ok(),
                )
              }
            >
              {m.jellystat_test()}
            </Button>
            <ConfirmButton
              label={m.integration_disconnect()}
              ariaLabel={m.jellystat_remove()}
              armedLabel={m.jellystat_remove_confirm()}
              isDisabled={busy}
              onConfirm={() => void run(() => api.DELETE("/media-servers/{id}/jellystat", path))}
            />
          </>
        )}
      </div>
      {t && server.links.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="t-meta text-ink-muted">{m.jellystat_reimport_hint()}</p>
          {confirming ? (
            <div role="alert" className="fade-in flex flex-col gap-2">
              <p className="t-secondary">{m.jellystat_reimport_confirm({ server: server.name })}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="danger"
                  isDisabled={busy}
                  onPress={() => {
                    setConfirming(false);
                    setReturning(true);
                    void run(
                      () => api.POST("/media-servers/{id}/jellystat/import", path),
                      m.jellystat_reimport_started(),
                    );
                  }}
                >
                  {m.jellystat_reimport()}
                </Button>
                <Button
                  variant="quiet"
                  autoFocus
                  onPress={() => {
                    setConfirming(false);
                    setReturning(true);
                  }}
                >
                  {m.media_cancel()}
                </Button>
              </div>
            </div>
          ) : (
            <div>
              <Button
                id={again}
                variant="secondary"
                className="ring-1 ring-inset ring-field-edge"
                isDisabled={busy}
                onPress={() => setConfirming(true)}
              >
                {m.jellystat_reimport()}
              </Button>
            </div>
          )}
        </div>
      )}
    </Form>
  );
}
