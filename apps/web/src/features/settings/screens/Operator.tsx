// The operator's pages on the public service: numbers, signing up, operator details, comments
// and reports.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, unwrap } from "../../../app/api.ts";
import { m } from "../../../i18n.ts";
import { formatDate } from "../../../lib.ts";
import { ErrorState } from "../../../ui/ErrorState.tsx";
import { Skeleton } from "../../../ui/Skeleton.tsx";
import { TextField } from "../../../ui/TextField.tsx";
import { useToast } from "../../../ui/Toast.tsx";
import { Moderation } from "../../admin/Moderation.tsx";
import { useLegal } from "../../legal/LegalPages.tsx";
import { FormActions, FormRow, Group, ToggleRow, useFormRow, useInstantSave } from "../blocks.tsx";
import { useDirty } from "../unsaved.tsx";
import { Card } from "./Card.tsx";

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

const failed = (refetch: () => unknown) => (
  <ErrorState body={m.link_error()} onRetry={() => void refetch()} />
);

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-raised p-4">
      <dd className="t-section-title">{value}</dd>
      <dt className="t-meta text-ink-muted">{label}</dt>
    </div>
  );
}

/** Counts from our own databases, nothing about what anyone watches. */
export function Numbers() {
  const stats = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: async () => unwrap(await api.GET("/admin/stats")),
  });
  if (stats.isPending) return <Skeleton className="h-32 w-full" />;
  if (!stats.data) return failed(stats.refetch);
  const s = stats.data;
  const max = Math.max(1, ...s.signupsPerWeek.map((w) => w.signups));
  return (
    <Card>
      <dl className="grid grid-cols-2 gap-3">
        <Stat label={m.admin_stat_accounts()} value={s.accounts} />
        <Stat label={m.admin_stat_unconfirmed()} value={s.unconfirmed} />
        <Stat label={m.admin_stat_active7()} value={s.active7} />
        <Stat label={m.admin_stat_active30()} value={s.active30} />
        <Stat label={m.admin_stat_storage()} value={mb(s.storageBytes)} />
      </dl>
      <div className="flex flex-col gap-2">
        <h3 className="t-label">{m.admin_stat_signups()}</h3>
        <ol className="flex flex-col gap-1">
          {s.signupsPerWeek.map((w) => (
            <li key={w.weekStart} className="flex items-center gap-3 t-meta">
              <span className="w-24 text-ink-muted">{formatDate(w.weekStart)}</span>
              <span
                aria-hidden="true"
                className="h-2 rounded-full bg-accent"
                style={{ width: `${(w.signups / max) * 100}%`, minWidth: w.signups ? 8 : 0 }}
              />
              <span>{w.signups}</span>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}

type Signup = { open: boolean; maxAccounts: number | null; accounts: number };

function CapForm({ s, save }: { s: Signup; save: (cap: number | null) => Promise<unknown> }) {
  const toast = useToast();
  const { close } = useFormRow();
  const start = s.maxAccounts === null ? "" : String(s.maxAccounts);
  const [shown, setShown] = useState(start);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const parsed = shown.trim() === "" ? null : Number(shown);
  const valid = parsed === null || (Number.isInteger(parsed) && parsed >= 0);
  useDirty(shown !== start);
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setBusy(true);
        try {
          await save(parsed);
          toast.show({ message: m.settings_saved() });
          close();
        } catch {
          setWrong(true);
        } finally {
          setBusy(false);
        }
      }}
    >
      <TextField
        label={m.admin_signup_cap()}
        hint={m.admin_signup_cap_hint({ used: s.accounts })}
        value={shown}
        onChange={(v) => {
          setWrong(false);
          setShown(v);
        }}
        inputMode="numeric"
        error={!valid ? m.admin_signup_cap_invalid() : wrong ? m.link_error() : undefined}
      />
      <FormActions
        label={m.admin_signup_cap_save()}
        isBusy={busy}
        isDisabled={!valid || shown === start}
      />
    </Form>
  );
}

/** Let people sign up, and how many accounts the service takes. */
export function SigningUp() {
  const client = useQueryClient();
  const instant = useInstantSave();
  const settings = useQuery({
    queryKey: ["admin", "signup"],
    queryFn: async () => unwrap(await api.GET("/signup/settings")),
  });
  const save = useMutation({
    mutationFn: async (body: { open?: boolean; maxAccounts?: number | null }) =>
      unwrap(await api.PATCH("/signup", { body })),
    onMutate: (body) => {
      const before = client.getQueryData<Signup>(["admin", "signup"]);
      if (before) client.setQueryData(["admin", "signup"], { ...before, ...body });
      return { before };
    },
    onError: (_e, _b, ctx) => client.setQueryData(["admin", "signup"], ctx?.before),
    onSettled: () => void client.invalidateQueries({ queryKey: ["admin", "signup"] }),
  });
  if (settings.isPending) return <Skeleton className="h-24 w-full" />;
  const s = settings.data;
  if (!s) return failed(settings.refetch);
  return (
    <Group>
      <ToggleRow
        title={m.admin_signup_open()}
        isSelected={s.open}
        onChange={(open) => void instant(open, s.open, (v) => save.mutateAsync({ open: v }))}
      />
      <FormRow
        id="cap"
        title={m.admin_signup_cap()}
        hint={
          s.maxAccounts === null
            ? m.settings_state_signup_open_nocap({ used: s.accounts })
            : m.settings_cap_hint({ used: s.accounts, cap: s.maxAccounts })
        }
        action={m.settings_change()}
      >
        <CapForm s={s} save={(maxAccounts) => save.mutateAsync({ maxAccounts })} />
      </FormRow>
    </Group>
  );
}

type Field = "operatorName" | "contactEmail" | "hostingProvider" | "backupRetention";

function LegalForm({ d }: { d: Record<Field, string> }) {
  const client = useQueryClient();
  const toast = useToast();
  const { close } = useFormRow();
  const [draft, setDraft] = useState<Partial<Record<Field, string>>>({});
  const save = useMutation({
    mutationFn: async () => unwrap(await api.PATCH("/legal", { body: draft })),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["legal"] });
      toast.show({ message: m.admin_legal_saved() });
      close();
    },
  });
  const changed = (Object.keys(draft) as Field[]).some((k) => draft[k] !== d[k]);
  useDirty(changed);
  const field = (key: Field, label: string, type?: "email") => (
    <TextField
      label={label}
      {...(type ? { type } : {})}
      value={draft[key] ?? d[key]}
      onChange={(v) => setDraft((x) => ({ ...x, [key]: v }))}
    />
  );
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {field("operatorName", m.admin_legal_operator())}
      {field("contactEmail", m.admin_legal_email(), "email")}
      {field("hostingProvider", m.admin_legal_hosting())}
      {field("backupRetention", m.admin_legal_retention())}
      {save.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
      <FormActions label={m.admin_legal_save()} isBusy={save.isPending} isDisabled={!changed} />
    </Form>
  );
}

/** Who runs the service, for the privacy statement and the terms. */
export function LegalPage() {
  const legal = useLegal();
  if (legal.isPending) return <Skeleton className="h-32 w-full" />;
  const d = legal.data;
  if (!d) return failed(legal.refetch);
  return (
    <div className="flex flex-col gap-3">
      <p className="t-body text-ink-muted">{m.admin_legal_intro()}</p>
      {!d.complete && <p className="t-secondary text-ink-muted">{m.admin_legal_incomplete()}</p>}
      <Group>
        <FormRow
          id="legal"
          title={m.admin_legal_title()}
          hint={d.complete ? m.settings_state_complete() : m.settings_state_incomplete()}
          action={m.settings_change()}
        >
          <LegalForm d={d} />
        </FormRow>
      </Group>
    </div>
  );
}

/**
 * Public episode threads on or off (ADR 0022). Off at launch; the operator turns it on once enough
 * people are there, and after the legal read of the rules and the terms.
 */
export function CommentsPage() {
  const client = useQueryClient();
  const instant = useInstantSave();
  const q = useQuery({
    queryKey: ["admin", "comments"],
    queryFn: async () => unwrap(await api.GET("/comments/settings")),
  });
  const save = useMutation({
    mutationFn: async (enabled: boolean) =>
      unwrap(await api.PATCH("/comments/settings", { body: { enabled } })),
    onMutate: (enabled) => {
      const before = client.getQueryData(["admin", "comments"]);
      client.setQueryData(["admin", "comments"], { enabled });
      return { before };
    },
    onError: (_e, _v, ctx) => client.setQueryData(["admin", "comments"], ctx?.before),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["admin", "comments"] });
      void client.invalidateQueries({ queryKey: ["instance-public-comments"] });
    },
  });
  const legal = useLegal();
  if (q.isPending || legal.isPending) return <Skeleton className="h-16 w-full" />;
  if (q.isError || !q.data) return failed(q.refetch);
  const on = q.data.enabled;
  // The contact point and the terms must exist before strangers can write (ADR 0022 §6).
  const blocked = !on && legal.data?.complete !== true;
  return (
    <div className="flex flex-col gap-3">
      <p className="t-body text-ink-muted">{m.admin_comments_intro()}</p>
      {blocked && (
        <p role="status" className="t-secondary text-ink-muted">
          {m.admin_comments_needs_legal()}
        </p>
      )}
      <Group>
        <ToggleRow
          title={m.admin_comments_switch()}
          isSelected={on}
          isDisabled={save.isPending || blocked}
          onChange={(v) => void instant(v, on, (next) => save.mutateAsync(next))}
        />
      </Group>
    </div>
  );
}

export function Reports() {
  return (
    <Card>
      <Moderation />
    </Card>
  );
}
