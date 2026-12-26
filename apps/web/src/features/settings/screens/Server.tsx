// The pages about your own server: sign-in, media servers, requests, titles, address, updates,
// health and backups.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../../app/api.ts";
import { useInstanceMode } from "../../../app/instance.ts";
import { m } from "../../../i18n.ts";
import { Button } from "../../../ui/Button.tsx";
import { ErrorState } from "../../../ui/ErrorState.tsx";
import { Skeleton } from "../../../ui/Skeleton.tsx";
import { TextField } from "../../../ui/TextField.tsx";
import { useToast } from "../../../ui/Toast.tsx";
import { Integrations } from "../../admin/Integrations.tsx";
import { MediaServers } from "../../admin/MediaServers.tsx";
import { SignInProviders } from "../../admin/SignInProviders.tsx";
import { Backups, SystemHealth } from "../../admin/System.tsx";
import { Updates } from "../../admin/Updates.tsx";
import { parseProxies } from "../../setup/state.ts";
import {
  FormActions,
  FormRow,
  Group,
  Row,
  ToggleRow,
  useFormRow,
  useInstantSave,
} from "../blocks.tsx";
import { useDirty } from "../unsaved.tsx";
import { Card } from "./Card.tsx";

export const SignIn = () => <SignInProviders />;
export const Media = () => <MediaServers />;
export const Arr = () => <Integrations />;
export const UpdatesPage = () => (
  <Card>
    <Updates />
  </Card>
);
export const System = () => (
  <Card>
    <SystemHealth />
  </Card>
);
export const BackupsPage = () => <Backups />;

function KeyForm({ canRemove }: { canRemove: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const { close } = useFormRow();
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string>();
  useDirty(key !== "");
  const save = useMutation({
    mutationFn: async (value: string | null) =>
      unwrap(await api.PUT("/instance/tmdb", { body: { key: value } })),
    onSuccess: (data, value) => {
      client.setQueryData(["instance", "tmdb"], data);
      toast.show({ message: value ? m.admin_tmdb_saved() : m.admin_tmdb_removed() });
      // Search, Discover and title pages can work now.
      void client.invalidateQueries();
      close();
    },
    onError: (e) =>
      setProblem(
        problemCode(e) === "tmdb_key_rejected"
          ? m.admin_tmdb_rejected()
          : problemCode(e) === "tmdb_unreachable"
            ? m.admin_tmdb_unreachable()
            : m.link_error(),
      ),
  });
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const value = key.trim();
        // The same floor as the setup wizard, said before asking TMDB.
        if (value.length > 0 && value.length < 16) setProblem(m.admin_tmdb_short());
        else if (value) save.mutate(value);
      }}
    >
      <TextField
        label={m.admin_tmdb_label()}
        type="password"
        autoComplete="off"
        value={key}
        onChange={(v) => {
          setKey(v);
          setProblem(undefined);
        }}
        hint={m.admin_tmdb_hint()}
        error={problem}
      />
      <FormActions
        label={save.isPending ? m.admin_tmdb_trying() : m.admin_tmdb_save()}
        isDisabled={!key.trim() || save.isPending}
      >
        {canRemove && (
          <Button variant="quiet" isDisabled={save.isPending} onPress={() => save.mutate(null)}>
            {m.admin_tmdb_remove()}
          </Button>
        )}
      </FormActions>
    </Form>
  );
}

/**
 * The TMDB key (ADR 0005): where titles, posters and air dates come from. A key set here wins over
 * TMDB_API_KEY; it is tried against TMDB before it is kept and never shown again.
 */
export function Titles() {
  const q = useQuery({
    queryKey: ["instance", "tmdb"],
    queryFn: async () => unwrap(await api.GET("/instance/tmdb")),
  });
  if (q.isPending) return <Skeleton className="h-24 w-full" />;
  if (q.isError || !q.data) {
    return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  }
  const source = q.data.source;
  const status = {
    admin: m.admin_tmdb_source_admin(),
    "admin-unreadable": m.admin_tmdb_source_unreadable(),
    environment: m.admin_tmdb_source_env(),
    project: m.admin_tmdb_source_project(),
    none: m.admin_tmdb_source_none(),
  }[source];
  return (
    <Group>
      <FormRow
        id="tmdb"
        title={m.settings_tmdb_row()}
        hint={
          <span className={source === "none" || source === "admin-unreadable" ? "text-danger" : ""}>
            {status}
          </span>
        }
        action={m.settings_change()}
      >
        <p className="t-meta text-ink-muted">{status}</p>
        <KeyForm canRemove={source === "admin"} />
      </FormRow>
    </Group>
  );
}

const useServerSettings = () =>
  useQuery({
    queryKey: ["instance", "settings"],
    queryFn: async () => unwrap(await api.GET("/instance/settings")),
  });
type Settings = NonNullable<ReturnType<typeof useServerSettings>["data"]>;

/** One of the two fields of the setup wizard, saved on its own. */
function AddressForm({ d, field }: { d: Settings; field: "url" | "proxies" }) {
  const client = useQueryClient();
  const toast = useToast();
  const { close } = useFormRow();
  const start =
    field === "url" ? (d.publicUrl.value ?? "") : (d.trustedProxies.value ?? []).join(", ");
  const [value, setValue] = useState(start);
  const changed = value !== start && (field === "proxies" || value.trim() !== "");
  useDirty(value !== start);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PATCH("/instance/settings", {
          body:
            field === "url" ? { publicUrl: value.trim() } : { trustedProxies: parseProxies(value) },
        }),
      ),
    onSuccess: (data) => {
      client.setQueryData(["instance", "settings"], data);
      toast.show({ message: m.admin_legal_saved() });
      close();
    },
  });
  const rejected = problemCode(save.error) === "validation_failed";
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {field === "url" ? (
        <TextField
          label={m.setup_public_address_label()}
          type="url"
          value={value}
          onChange={setValue}
          hint={
            // Passkeys belong to the address: a different domain makes every one of them useless.
            start && value !== start && value.trim() !== start
              ? m.admin_address_passkeys()
              : m.setup_address_intro()
          }
          error={rejected ? m.setup_address_bad() : undefined}
        />
      ) : (
        <TextField
          label={m.setup_proxies_label()}
          value={value}
          onChange={setValue}
          hint={m.setup_proxies_hint()}
          error={rejected ? m.setup_proxies_hint() : undefined}
        />
      )}
      {save.isError && !rejected && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
      <FormActions label={m.admin_server_save()} isBusy={save.isPending} isDisabled={!changed} />
    </Form>
  );
}

/** A setting the environment fixes is shown, with why it cannot be changed here. */
function AddressRow({ d, field }: { d: Settings; field: "url" | "proxies" }) {
  const setting = field === "url" ? d.publicUrl : d.trustedProxies;
  const title = field === "url" ? m.setup_public_address_label() : m.setup_proxies_label();
  const value =
    (field === "url" ? d.publicUrl.value : (d.trustedProxies.value ?? []).join(", ")) ||
    m.settings_state_not_set();
  if (setting.fromEnv) {
    return (
      <Row
        title={title}
        hint={
          <>
            <span className="block break-all text-ink">{value}</span>
            {m.admin_server_from_env()}
          </>
        }
      />
    );
  }
  return (
    <FormRow id={field} title={title} hint={value} action={m.settings_change()}>
      <AddressForm d={d} field={field} />
    </FormRow>
  );
}

/**
 * The address people reach this server at and the reverse proxies it trusts, and whether members
 * may point notification channels at local addresses (engineering §7.2).
 */
export function Address() {
  const client = useQueryClient();
  const instant = useInstantSave();
  const q = useServerSettings();
  // Not on the public service: members there can never reach local addresses.
  const publicInstance = useInstanceMode().data === "public";
  const save = useMutation({
    mutationFn: async (on: boolean) =>
      unwrap(await api.PATCH("/instance/settings", { body: { memberLocalAddresses: on } })),
    onMutate: (on) => {
      const before = client.getQueryData<Settings>(["instance", "settings"]);
      if (before) {
        client.setQueryData(["instance", "settings"], { ...before, memberLocalAddresses: on });
      }
      return { before };
    },
    onSuccess: (data) => client.setQueryData(["instance", "settings"], data),
    onError: (_e, _v, ctx) => client.setQueryData(["instance", "settings"], ctx?.before),
  });
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  const d = q.data;
  if (!d) return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  return (
    <div className="flex flex-col gap-5">
      <Group>
        <AddressRow d={d} field="url" />
        <AddressRow d={d} field="proxies" />
      </Group>
      {!publicInstance && (
        <Group>
          <ToggleRow
            title={m.admin_member_local()}
            hint={m.admin_member_local_hint()}
            isSelected={d.memberLocalAddresses}
            isDisabled={save.isPending}
            onChange={(on) => void instant(on, d.memberLocalAddresses, (v) => save.mutateAsync(v))}
          />
        </Group>
      )}
    </div>
  );
}
