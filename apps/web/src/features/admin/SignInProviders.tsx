// Manage: sign in with Jellyfin and OIDC providers (ADR 0009).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { copyText } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Select } from "../../ui/Select.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { scrollToSection } from "../shell/sections.tsx";

const KEY = ["admin", "sign-in"] as const;

type Overview = {
  jellyfin: { enabled: boolean; serverId: string | null; newAccounts: "open" | "invite" };
  servers: { id: string; name: string }[];
  oidc: {
    id: string;
    name: string;
    issuer: string;
    clientId: string;
    hasSecret: boolean;
    newAccounts: "open" | "invite";
    enabled: boolean;
    redirectUri: string | null;
    linkedAccounts: number;
    onlyWayIn: number;
  }[];
  /** From the server's public URL; null without one. */
  callbackBase: string | null;
};
type Provider = Overview["oidc"][number];

const SLUG = /^[a-z0-9-]{2,32}$/;

function NewAccounts({
  value,
  onChange,
  label,
  openLabel,
  isDisabled = false,
}: {
  value: "open" | "invite";
  onChange: (v: "open" | "invite") => void;
  label: string;
  openLabel: string;
  isDisabled?: boolean;
}) {
  return (
    <Segmented
      isDisabled={isDisabled}
      label={label}
      value={value}
      onChange={onChange}
      options={[
        { value: "invite", label: m.sso_admin_new_invite() },
        { value: "open", label: openLabel },
      ]}
    />
  );
}

/** Jellyfin: on or off, which server asks, and who may get a new account. */
function JellyfinPart({ data }: { data: Overview }) {
  const client = useQueryClient();
  const online = useOnline();
  const j = data.jellyfin;
  const save = useMutation({
    mutationFn: async (body: Overview["jellyfin"]) =>
      unwrap(
        await api.PUT("/admin/sign-in/jellyfin", {
          body: {
            enabled: body.enabled,
            newAccounts: body.newAccounts,
            ...(body.serverId ? { serverId: body.serverId } : {}),
          },
        }),
      ),
    // Shown at once; put back if the server says no.
    onMutate: async (body) => {
      await client.cancelQueries({ queryKey: KEY });
      const before = client.getQueryData<Overview>(KEY);
      if (before) client.setQueryData<Overview>(KEY, { ...before, jellyfin: body });
      return { before };
    },
    onError: (_e, _b, ctx) => {
      if (ctx?.before) client.setQueryData(KEY, ctx.before);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: KEY }),
  });
  const locked = save.isPending || !online;
  const none = data.servers.length === 0;
  // The server in use, or the first one when none is chosen yet.
  const serverId = j.serverId ?? data.servers[0]?.id ?? null;
  const change = (patch: Partial<Overview["jellyfin"]>) =>
    save.mutate({ ...j, serverId, ...patch });
  return (
    <div className="flex flex-col gap-3">
      <h3 className="t-row-title">{m.sso_admin_jellyfin_title()}</h3>
      <p className="t-body text-ink-muted">{m.sso_admin_jellyfin_intro()}</p>
      {none ? (
        <div className="flex flex-col items-start gap-1">
          <p role="status" className="t-secondary text-ink-muted">
            {m.sso_admin_jellyfin_none()}
          </p>
          <Button variant="quiet" onPress={() => scrollToSection("media")}>
            {m.sso_admin_go_media()}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <span className="t-label flex-1">{m.sso_admin_jellyfin_switch()}</span>
            <Toggle
              label={m.sso_admin_jellyfin_switch()}
              isSelected={j.enabled}
              onChange={(enabled) => change({ enabled })}
              isDisabled={locked}
            />
          </div>
          <Select
            label={m.sso_admin_jellyfin_server()}
            value={serverId ?? ""}
            onChange={(id) => change({ serverId: id })}
            options={data.servers.map((s) => ({ value: s.id, label: s.name }))}
            isDisabled={locked}
          />
          <NewAccounts
            label={m.sso_admin_new_label()}
            value={j.newAccounts}
            onChange={(newAccounts) => change({ newAccounts })}
            openLabel={m.sso_admin_new_open_jellyfin()}
            isDisabled={locked}
          />
        </>
      )}
      {save.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.sso_admin_save_failed()}
        </p>
      )}
    </div>
  );
}

function RedirectUri({ uri }: { uri: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-col gap-2">
      <span className="t-label">{m.sso_admin_redirect()}</span>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg bg-raised p-3 t-meta">{uri}</code>
        <Button
          variant="secondary"
          onPress={async () =>
            toast.show({
              message: (await copyText(uri)) ? m.link_copied() : m.link_copy_failed(),
            })
          }
        >
          {m.link_copy()}
        </Button>
      </div>
      <p className="t-meta text-ink-muted">{m.sso_admin_redirect_hint()}</p>
    </div>
  );
}

/** Add or edit one OIDC provider. The secret stays when the field is empty on edit. */
function ProviderForm({
  edit,
  callbackBase,
  onClose,
}: {
  edit: Provider | null;
  callbackBase: string | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [id, setId] = useState(edit?.id ?? "");
  const [name, setName] = useState(edit?.name ?? "");
  const [issuer, setIssuer] = useState(edit?.issuer ?? "");
  const [clientId, setClientId] = useState(edit?.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [newAccounts, setNewAccounts] = useState<"open" | "invite">(edit?.newAccounts ?? "invite");
  const [enabled, setEnabled] = useState(edit?.enabled ?? true);
  const [issuerError, setIssuerError] = useState<string>();
  const [error, setError] = useState<string>();
  const slugOk = edit !== null || SLUG.test(id.trim());

  const save = useMutation({
    mutationFn: async () => {
      const common = {
        name: name.trim(),
        issuer: issuer.trim(),
        clientId: clientId.trim(),
        newAccounts,
        enabled,
      };
      if (edit) {
        return unwrap(
          await api.PATCH("/admin/sign-in/oidc/{id}", {
            params: { path: { id: edit.id } },
            body: { ...common, ...(secret ? { clientSecret: secret } : {}) },
          }),
        );
      }
      return unwrap(
        await api.POST("/admin/sign-in/oidc", {
          body: { id: id.trim(), ...common, clientSecret: secret },
        }),
      );
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: KEY });
      void client.invalidateQueries({ queryKey: ["instance-sign-in"] });
      toast.show({ message: m.sso_admin_saved({ name: name.trim() }) });
      onClose();
    },
    onError: (e) => {
      const code = problemCode(e);
      setIssuerError(undefined);
      setError(undefined);
      if (code === "discovery_failed") setIssuerError((e as Error).message);
      else if (code === "public_url_required") setError(m.sso_admin_needs_url());
      else if (code === "conflict" || code === "id_taken") setError(m.sso_admin_id_taken());
      else setError(m.sso_admin_save_failed());
    },
  });
  const uri = edit?.redirectUri ?? `${callbackBase ?? ""}${id.trim() || "<id>"}`;
  const ready =
    name.trim() && issuer.trim() && clientId.trim() && (edit !== null || secret) && slugOk;

  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (save.isPending || !ready) return;
        save.mutate();
      }}
    >
      <TextField
        label={m.sso_admin_name()}
        value={name}
        onChange={setName}
        maxLength={60}
        isRequired
        autoFocus
      />
      {edit === null && (
        <TextField
          label={m.sso_admin_id()}
          hint={m.sso_admin_id_hint()}
          value={id}
          onChange={setId}
          maxLength={32}
          autoComplete="off"
          error={id && !slugOk ? m.sso_admin_id_bad() : undefined}
          isRequired
        />
      )}
      <TextField
        label={m.sso_admin_issuer()}
        hint={m.sso_admin_issuer_hint()}
        type="url"
        value={issuer}
        onChange={(v) => {
          setIssuer(v);
          setIssuerError(undefined);
        }}
        autoComplete="off"
        error={issuerError ? m.sso_admin_discovery_failed({ reason: issuerError }) : undefined}
        isRequired
      />
      <TextField
        label={m.sso_admin_client_id()}
        value={clientId}
        onChange={setClientId}
        autoComplete="off"
        isRequired
      />
      <TextField
        label={m.sso_admin_secret()}
        hint={edit?.hasSecret ? m.sso_admin_secret_keep() : undefined}
        type="password"
        value={secret}
        onChange={setSecret}
        autoComplete="new-password"
        isRequired={edit === null}
      />
      <NewAccounts
        label={m.sso_admin_new_label()}
        value={newAccounts}
        onChange={setNewAccounts}
        openLabel={m.sso_admin_new_open_oidc()}
      />
      <div className="flex items-center gap-4">
        <span className="t-label flex-1">{m.sso_admin_enabled()}</span>
        <Toggle label={m.sso_admin_enabled()} isSelected={enabled} onChange={setEnabled} />
      </div>
      <RedirectUri uri={uri} />
      {error && (
        <p role="alert" className="t-secondary text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isDisabled={save.isPending || !ready}>
          {save.isPending ? m.busy() : m.sso_admin_save()}
        </Button>
        <Button variant="quiet" onPress={onClose}>
          {m.cancel()}
        </Button>
      </div>
    </Form>
  );
}

/** Deleting asks first, and says how many people will need a password reset. */
function DeleteProvider({ p, onClose }: { p: Provider; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const del = useMutation({
    mutationFn: async () =>
      unwrap(await api.DELETE("/admin/sign-in/oidc/{id}", { params: { path: { id: p.id } } })),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: KEY });
      void client.invalidateQueries({ queryKey: ["instance-sign-in"] });
      toast.show({ message: m.sso_admin_deleted({ name: p.name }) });
      onClose();
    },
  });
  return (
    <div className="flex flex-col gap-4">
      <p className="t-body">{m.sso_admin_delete_body({ name: p.name })}</p>
      {p.onlyWayIn > 0 && (
        <p className="t-secondary text-danger">{m.sso_admin_delete_only({ count: p.onlyWayIn })}</p>
      )}
      {del.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.sso_admin_save_failed()}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" isDisabled={del.isPending} onPress={() => del.mutate()}>
          {del.isPending ? m.busy() : m.sso_admin_delete_confirm({ name: p.name })}
        </Button>
        <Button variant="quiet" onPress={onClose}>
          {m.cancel()}
        </Button>
      </div>
    </div>
  );
}

function OidcPart({ data }: { data: Overview }) {
  const client = useQueryClient();
  const online = useOnline();
  const [form, setForm] = useState<{ edit: Provider | null } | null>(null);
  const [removing, setRemoving] = useState<Provider | null>(null);
  const toggle = useMutation({
    mutationFn: async (p: Provider) =>
      unwrap(
        await api.PATCH("/admin/sign-in/oidc/{id}", {
          params: { path: { id: p.id } },
          body: { enabled: !p.enabled },
        }),
      ),
    // Shown at once; put back if the server says no.
    onMutate: async (p) => {
      await client.cancelQueries({ queryKey: KEY });
      const before = client.getQueryData<Overview>(KEY);
      if (before) {
        client.setQueryData<Overview>(KEY, {
          ...before,
          oidc: before.oidc.map((o) => (o.id === p.id ? { ...o, enabled: !p.enabled } : o)),
        });
      }
      return { before };
    },
    onError: (_e, _p, ctx) => {
      if (ctx?.before) client.setQueryData(KEY, ctx.before);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: KEY });
      void client.invalidateQueries({ queryKey: ["instance-sign-in"] });
    },
  });
  const locked = toggle.isPending || !online;
  // Without the public address no provider can be reached: say why, and where to set it.
  const blocked = data.callbackBase === null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="t-row-title">{m.sso_admin_oidc_title()}</h3>
        <span className="t-meta rounded-full border border-hairline px-2 text-ink-muted">
          {m.beta_tag()}
        </span>
      </div>
      <p className="t-body text-ink-muted">{m.sso_admin_oidc_intro()}</p>
      <p className="t-meta text-ink-muted">{m.sso_admin_oidc_beta()}</p>
      {blocked && (
        <div className="flex flex-col items-start gap-1">
          <p role="status" className="t-secondary text-ink-muted">
            {m.sso_admin_needs_url()}
          </p>
          <Button variant="quiet" onPress={() => scrollToSection("server")}>
            {m.sso_admin_go_server()}
          </Button>
        </div>
      )}
      {data.oidc.length === 0 ? (
        <p className="t-body text-ink-muted">{m.sso_admin_oidc_none()}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {data.oidc.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex min-w-40 flex-1 flex-col">
                  <span className="t-label break-words">{p.name}</span>
                  <span className="t-meta break-all text-ink-muted">{p.issuer}</span>
                  <span className="t-meta text-ink-muted">
                    {p.enabled ? m.sso_admin_on() : m.sso_admin_off()}
                    {" · "}
                    {m.sso_admin_linked_count({ count: p.linkedAccounts })}
                  </span>
                </span>
                <Toggle
                  label={m.sso_admin_enabled_named({ name: p.name })}
                  isSelected={p.enabled}
                  onChange={() => toggle.mutate(p)}
                  isDisabled={locked}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  isDisabled={locked}
                  onPress={() => setForm({ edit: p })}
                >
                  {m.sso_admin_edit()}
                </Button>
                <Button variant="quiet" isDisabled={locked} onPress={() => setRemoving(p)}>
                  {m.sso_admin_delete()}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {toggle.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.sso_admin_save_failed()}
        </p>
      )}
      <div>
        <Button
          variant="secondary"
          isDisabled={blocked || !online}
          onPress={() => setForm({ edit: null })}
        >
          {m.sso_admin_add()}
        </Button>
      </div>
      {!online && (
        <p role="status" className="t-meta text-ink-muted">
          {m.sso_offline()}
        </p>
      )}
      <Sheet
        isOpen={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.edit ? m.sso_admin_edit_title({ name: form.edit.name }) : m.sso_admin_add()}
      >
        {form && (
          <ProviderForm
            edit={form.edit}
            callbackBase={data.callbackBase}
            onClose={() => setForm(null)}
          />
        )}
      </Sheet>
      <Sheet
        isOpen={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={m.sso_admin_delete()}
      >
        {removing && <DeleteProvider p={removing} onClose={() => setRemoving(null)} />}
      </Sheet>
    </div>
  );
}

/** Manage → Sign-in (self-hosted): Jellyfin and OIDC providers (ADR 0009). */
export function SignInProviders() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<Overview> => unwrap(await api.GET("/admin/sign-in")),
  });
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  if (q.isError) return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  return (
    <div className="flex flex-col gap-8">
      <JellyfinPart data={q.data} />
      <OidcPart data={q.data} />
    </div>
  );
}
