// Settings: sign in with Jellyfin and OIDC providers (ADR 0009).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { copyText } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import {
  FormActions,
  FormRow,
  Group,
  LinkRow,
  MenuRow,
  ToggleRow,
  useFormRow,
  useInstantSave,
} from "../settings/blocks.tsx";
import { useDirty } from "../settings/unsaved.tsx";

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
  const instant = useInstantSave();
  const change = (patch: Partial<Overview["jellyfin"]>) =>
    void instant({ ...j, serverId, ...patch }, { ...j, serverId }, (v) => save.mutateAsync(v));
  return (
    <div className="flex flex-col gap-2">
      <Group title={m.sso_admin_jellyfin_title()}>
        {none ? (
          <LinkRow
            title={m.sso_admin_go_media()}
            hint={m.sso_admin_jellyfin_none()}
            to="/settings/$page"
            params={{ page: "media-servers" }}
          />
        ) : (
          <>
            <ToggleRow
              title={m.sso_admin_jellyfin_switch()}
              hint={m.sso_admin_jellyfin_intro()}
              isSelected={j.enabled}
              onChange={(enabled) => change({ enabled })}
              isDisabled={locked}
            />
            <MenuRow
              title={m.sso_admin_jellyfin_server()}
              value={serverId ?? ""}
              onChange={(id) => change({ serverId: id })}
              isDisabled={locked}
            >
              {data.servers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </MenuRow>
            <MenuRow
              title={m.sso_admin_new_label()}
              value={j.newAccounts}
              onChange={(v) => change({ newAccounts: v as "open" | "invite" })}
              isDisabled={locked}
            >
              <option value="invite">{m.sso_admin_new_invite()}</option>
              <option value="open">{m.sso_admin_new_open_jellyfin()}</option>
            </MenuRow>
          </>
        )}
      </Group>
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
  children,
}: {
  edit: Provider | null;
  callbackBase: string | null;
  /** Quiet actions under Save. */
  children?: ReactNode;
}) {
  const { close: onClose } = useFormRow();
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
  const changed =
    secret !== "" ||
    id !== (edit?.id ?? "") ||
    name !== (edit?.name ?? "") ||
    issuer !== (edit?.issuer ?? "") ||
    clientId !== (edit?.clientId ?? "") ||
    newAccounts !== (edit?.newAccounts ?? "invite") ||
    enabled !== (edit?.enabled ?? true);
  useDirty(changed);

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
      <FormActions
        label={m.sso_admin_save()}
        isBusy={save.isPending}
        isDisabled={!ready || !changed}
      >
        {children}
      </FormActions>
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
  const instant = useInstantSave();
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
    <div className="flex flex-col gap-2">
      <Group title={m.sso_admin_oidc_title()} tag={m.beta_tag()}>
        <div className="flex flex-col gap-1 py-3">
          <p className="t-secondary text-ink-muted">{m.sso_admin_oidc_intro()}</p>
          <p className="t-meta text-ink-muted">{m.sso_admin_oidc_beta()}</p>
        </div>
        {blocked && (
          <LinkRow
            title={m.sso_admin_go_server()}
            hint={m.sso_admin_needs_url()}
            to="/settings/$page"
            params={{ page: "address" }}
          />
        )}
        {data.oidc.map((p) => (
          <div key={p.id} className="flex flex-col divide-y divide-hairline">
            <ToggleRow
              title={m.sso_admin_enabled_named({ name: p.name })}
              hint={
                <>
                  <span className="block break-all">{p.issuer}</span>
                  {p.enabled ? m.sso_admin_on() : m.sso_admin_off()}
                  {" · "}
                  {m.sso_admin_linked_count({ count: p.linkedAccounts })}
                </>
              }
              isSelected={p.enabled}
              isDisabled={locked}
              onChange={(on) =>
                void instant(on, p.enabled, (v) => toggle.mutateAsync({ ...p, enabled: !v }))
              }
            />
            <FormRow
              id={`oidc-${p.id}`}
              title={m.sso_admin_edit_title({ name: p.name })}
              action={m.sso_admin_edit()}
              isDisabled={locked}
            >
              <ProviderForm edit={p} callbackBase={data.callbackBase}>
                <Button variant="quiet" isDisabled={locked} onPress={() => setRemoving(p)}>
                  {m.sso_admin_delete()}
                </Button>
              </ProviderForm>
            </FormRow>
          </div>
        ))}
        <FormRow
          id="oidc-new"
          title={m.sso_admin_add()}
          hint={data.oidc.length === 0 ? m.sso_admin_oidc_none() : undefined}
          action={m.settings_add()}
          isDisabled={blocked || !online}
        >
          <ProviderForm edit={null} callbackBase={data.callbackBase} />
        </FormRow>
      </Group>
      {toggle.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.sso_admin_save_failed()}
        </p>
      )}
      {!online && (
        <p role="status" className="t-meta text-ink-muted">
          {m.sso_offline()}
        </p>
      )}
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

/** Settings → Ways to sign in (self-hosted): Jellyfin and OIDC providers (ADR 0009). */
export function SignInProviders() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<Overview> => unwrap(await api.GET("/admin/sign-in")),
  });
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  if (q.isError) return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  return (
    <div className="flex flex-col gap-5">
      <JellyfinPart data={q.data} />
      <OidcPart data={q.data} />
    </div>
  );
}
