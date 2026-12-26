// Settings: connecting Seerr, Sonarr and Radarr.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { REQUESTS_KEY } from "../requests/queries.ts";
import { FormActions, FormRow, Group, useFormRow } from "../settings/blocks.tsx";
import { useDirty } from "../settings/unsaved.tsx";

type Kind = "seerr" | "sonarr" | "radarr";
const KEY = ["integrations"] as const;
const NAMES: Record<Kind, string> = { seerr: "Seerr", sonarr: "Sonarr", radarr: "Radarr" };
const EXAMPLES: Record<Kind, string> = {
  seerr: "https://seerr.example.lan",
  radarr: "http://192.168.1.10:7878",
  sonarr: "http://192.168.1.10:8989",
};

type Connected = { connected: boolean; url: string | null; shared: boolean };

function Connection({ kind, c }: { kind: Kind; c: Connected }) {
  const client = useQueryClient();
  const toast = useToast();
  const { close } = useFormRow();
  const [url, setUrl] = useState(c.url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [shared, setShared] = useState(c.shared);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useDirty(url !== (c.url ?? "") || apiKey !== "" || shared !== c.shared);

  async function connect() {
    setBusy(true);
    setProblem(undefined);
    try {
      const r = unwrap(
        await api.PUT("/integrations/{kind}", {
          params: { path: { kind } },
          body: { url, apiKey, ...(kind === "seerr" ? { shared } : {}) },
        }),
      );
      client.setQueryData(KEY, r);
      // Discover shows its Requests tab, or stops showing it, without waiting.
      void client.invalidateQueries({ queryKey: REQUESTS_KEY });
      toast.show({ message: m.integration_connected({ name: NAMES[kind] }) });
      close();
    } catch (e) {
      setProblem(m.integration_failed({ name: NAMES[kind], reason: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      client.setQueryData(
        KEY,
        unwrap(await api.DELETE("/integrations/{kind}", { params: { path: { kind } } })),
      );
      void client.invalidateQueries({ queryKey: REQUESTS_KEY });
      close();
    } catch {
      toast.show({ message: m.settings_save_failed() });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <TextField
        label={m.integration_url()}
        hint={EXAMPLES[kind]}
        value={url}
        onChange={(v) => {
          setUrl(v);
          setProblem(undefined);
        }}
        type="url"
        isRequired
        error={problem}
      />
      <TextField
        label={m.integration_key()}
        // The stored key is not sent to an address that may be a new one.
        hint={c.connected ? m.settings_key_again() : m.integration_key_hint()}
        value={apiKey}
        onChange={(v) => {
          setApiKey(v);
          setProblem(undefined);
        }}
        type="password"
        autoComplete="off"
      />
      {kind === "seerr" && (
        <div className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="t-label">{m.integration_shared()}</span>
            <span className="t-meta text-ink-muted">{m.integration_shared_hint()}</span>
          </div>
          <Toggle label={m.integration_shared()} isSelected={shared} onChange={setShared} />
        </div>
      )}
      <FormActions
        label={c.connected ? m.integration_update() : m.integration_connect()}
        isBusy={busy}
        isDisabled={!url || apiKey.length < 8}
      >
        {c.connected && (
          <Button variant="quiet" isDisabled={busy} onPress={() => void disconnect()}>
            {m.integration_disconnect()}
          </Button>
        )}
      </FormActions>
    </Form>
  );
}

function ConnectionRow({ kind, c }: { kind: Kind; c: Connected }) {
  return (
    <FormRow
      id={kind}
      title={NAMES[kind]}
      hint={
        c.connected ? (
          <>
            <span className="text-accent">{m.integration_on()}</span>
            {c.url ? ` · ${c.url}` : ""}
          </>
        ) : (
          m.integration_off()
        )
      }
      action={c.connected ? m.settings_change() : m.settings_set_up()}
    >
      <Connection kind={kind} c={c} />
    </FormRow>
  );
}

/**
 * The admin's connections to Seerr, Sonarr and Radarr: requests and "on your server" on title
 * pages. A connection is kept only when it answers; keys are never shown again. With Seerr, a link
 * leads to the requests waiting for approval.
 */
export function Integrations() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap(await api.GET("/integrations")),
  });
  if (!q.data) {
    if (q.isError) return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
    return <Skeleton className="h-40 w-full" />;
  }
  return (
    <div className="flex flex-col gap-5">
      <p className="t-secondary text-ink-muted">{m.integration_body()}</p>
      <Group title={m.settings_group_asking()}>
        <ConnectionRow kind="seerr" c={q.data.seerr} />
      </Group>
      <Group title={m.settings_group_downloads()}>
        <ConnectionRow kind="sonarr" c={q.data.sonarr} />
        <ConnectionRow kind="radarr" c={q.data.radarr} />
      </Group>
      {q.data.seerr.connected && (
        <p>
          <Link
            to="/discover"
            search={{ tab: "requests" }}
            className="inline-flex min-h-[var(--size-tap)] items-center t-label text-accent outline-hidden hover:underline focus-visible:underline"
          >
            {m.requests_manage_link()}
          </Link>
        </p>
      )}
    </div>
  );
}
