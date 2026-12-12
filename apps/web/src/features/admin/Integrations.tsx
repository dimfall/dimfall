// Manage: connecting Seerr, Sonarr and Radarr.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { PendingRequests } from "../requests/PendingRequests.tsx";

type Kind = "seerr" | "sonarr" | "radarr";
const KEY = ["integrations"] as const;
const NAMES: Record<Kind, string> = { seerr: "Seerr", sonarr: "Sonarr", radarr: "Radarr" };

function Connection({
  kind,
  c,
}: {
  kind: Kind;
  c: { connected: boolean; url: string | null; shared: boolean };
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [url, setUrl] = useState(c.url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [shared, setShared] = useState(c.shared);
  const [busy, setBusy] = useState(false);

  async function connect() {
    setBusy(true);
    try {
      const r = unwrap(
        await api.PUT("/integrations/{kind}", {
          params: { path: { kind } },
          body: { url, apiKey, ...(kind === "seerr" ? { shared } : {}) },
        }),
      );
      client.setQueryData(KEY, r);
      setApiKey("");
      toast.show({ message: m.integration_connected({ name: NAMES[kind] }) });
    } catch (e) {
      toast.show({
        message: m.integration_failed({ name: NAMES[kind], reason: (e as Error).message }),
      });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    client.setQueryData(
      KEY,
      unwrap(await api.DELETE("/integrations/{kind}", { params: { path: { kind } } })),
    );
    setBusy(false);
  }

  return (
    <Form
      className="flex flex-col gap-3 rounded-xl bg-raised p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="t-label">{NAMES[kind]}</span>
        <span className={`t-meta ${c.connected ? "text-accent" : "text-ink-muted"}`}>
          {c.connected ? m.integration_on() : m.integration_off()}
        </span>
      </div>
      <TextField
        label={m.integration_url()}
        hint={
          kind === "seerr"
            ? "https://seerr.example.lan"
            : kind === "radarr"
              ? "http://192.168.1.10:7878"
              : "http://192.168.1.10:8989"
        }
        value={url}
        onChange={setUrl}
        type="url"
        isRequired
      />
      <TextField
        label={m.integration_key()}
        hint={c.connected ? m.channel_secret_kept() : m.integration_key_hint()}
        value={apiKey}
        onChange={setApiKey}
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
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" isDisabled={busy || !url || apiKey.length < 8}>
          {c.connected ? m.integration_update() : m.integration_connect()}
        </Button>
        {c.connected && (
          <Button variant="quiet" isDisabled={busy} onPress={() => void disconnect()}>
            {m.integration_disconnect()}
          </Button>
        )}
      </div>
    </Form>
  );
}

/**
 * The admin's connections to Seerr, Sonarr and Radarr: requests and "on your server" on title
 * pages. A connection is kept only when it answers; keys are never shown again. With Seerr, the
 * requests waiting for approval follow.
 */
export function Integrations() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap(await api.GET("/integrations")),
  });
  if (!q.data) return <Skeleton className="h-40 w-full" />;
  return (
    <div className="flex flex-col gap-3">
      <p className="t-secondary text-ink-muted">{m.integration_body()}</p>
      {(["seerr", "sonarr", "radarr"] as const).map((k) => (
        <Connection key={k} kind={k} c={q.data[k]} />
      ))}
      {q.data.seerr.connected && <PendingRequests />}
    </div>
  );
}
