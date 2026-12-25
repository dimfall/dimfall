import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useDirty } from "../settings/unsaved.tsx";

/**
 * Tautulli on a Plex server (ADR 0008): its complete, dated history is where people's history
 * comes from. The admin sets it up (kept only when it answers), tests it, imports everyone's
 * history from it again, or removes it. The key is never shown again; a fault shows here.
 */
export function MediaTautulli({
  server,
  serversKey,
}: {
  server: {
    id: string;
    name: string;
    links: unknown[];
    tautulli: { url: string; error: string | null } | null;
  };
  serversKey: readonly unknown[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const t = server.tautulli;
  const [url, setUrl] = useState(t?.url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  useDirty(url !== (t?.url ?? "") || apiKey !== "", {
    reset: () => {
      setUrl(t?.url ?? "");
      setApiKey("");
    },
  });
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
      toast.show({ message: m.tautulli_failed({ reason: (e as Error).message }) });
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
      aria-label={m.tautulli_label()}
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () => api.PUT("/media-servers/{id}/tautulli", { ...path, body: { url, apiKey } }),
          m.tautulli_connected(),
        ).then((ok) => ok && setApiKey(""));
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-baseline gap-2">
          <span className="t-label">{m.tautulli_label()}</span>
          <span className="t-meta rounded-full border border-hairline px-2 text-ink-muted">
            {m.beta_tag()}
          </span>
        </span>
        {t ? (
          <span
            className={`inline-flex items-center gap-1 t-meta ${t.error ? "text-danger" : "text-accent"}`}
          >
            {t.error ? (
              <CircleAlert size={14} aria-hidden="true" />
            ) : (
              <CheckCircle2 size={14} aria-hidden="true" />
            )}
            {t.error ? m.tautulli_error({ reason: t.error }) : m.integration_on()}
          </span>
        ) : (
          <span className="t-meta text-ink-muted">{m.integration_off()}</span>
        )}
      </div>
      <p className="t-meta text-ink-muted">{m.tautulli_intro()}</p>
      <TextField
        label={m.tautulli_url()}
        hint={m.media_address_example({ example: "http://192.168.1.10:8181" })}
        value={url}
        onChange={setUrl}
        type="url"
        isRequired
      />
      <TextField
        label={m.tautulli_key()}
        hint={t ? m.tautulli_key_kept() : m.tautulli_key_hint()}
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
                  () => api.POST("/media-servers/{id}/tautulli/test", path),
                  m.tautulli_test_ok(),
                )
              }
            >
              {m.tautulli_test()}
            </Button>
            <ConfirmButton
              label={m.integration_disconnect()}
              ariaLabel={m.tautulli_remove()}
              armedLabel={m.tautulli_remove_confirm()}
              isDisabled={busy}
              onConfirm={() => void run(() => api.DELETE("/media-servers/{id}/tautulli", path))}
            />
          </>
        )}
      </div>
      {t && server.links.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="t-meta text-ink-muted">{m.tautulli_reimport_hint()}</p>
          <div>
            <Button
              variant="secondary"
              className="ring-1 ring-inset ring-field-edge"
              isDisabled={busy}
              onPress={() =>
                void run(
                  () => api.POST("/media-servers/{id}/tautulli/import", path),
                  m.tautulli_reimport_started(),
                )
              }
            >
              {m.tautulli_reimport()}
            </Button>
          </div>
        </div>
      )}
    </Form>
  );
}
