// The Manage screen: operator stats, sign-up, operator details and the other admin sections.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Form, Switch } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { useInstanceMode } from "../../app/instance.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { copyText, origin } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { useLegal } from "../legal/LegalPages.tsx";
import { parseProxies } from "../setup/state.ts";
import { SectionCard, SectionMenu, useActiveSection } from "../shell/sections.tsx";
import { Integrations } from "./Integrations.tsx";
import { MediaServers } from "./MediaServers.tsx";
import { Moderation } from "./Moderation.tsx";
import { SignInProviders } from "./SignInProviders.tsx";
import { Backups, SystemHealth } from "./System.tsx";
import { Updates } from "./Updates.tsx";

const iso = (ms: number | null) => (ms === null ? "" : new Date(ms).toISOString());
const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-raised p-4">
      <dd className="t-section-title">{value}</dd>
      <dt className="t-meta text-ink-muted">{label}</dt>
    </div>
  );
}

/** Operator statistics: counts from our own databases, nothing about what anyone watches. */
function Stats() {
  const stats = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: async () => unwrap(await api.GET("/admin/stats")),
  });
  if (stats.isPending) return <Skeleton className="h-32 w-full" />;
  if (!stats.data) return <p className="t-secondary text-danger">{m.link_error()}</p>;
  const s = stats.data;
  const max = Math.max(1, ...s.signupsPerWeek.map((w) => w.signups));
  return (
    <div className="flex flex-col gap-4">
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
    </div>
  );
}

/**
 * Public instance: switch public episode threads on or off (ADR 0022). Off at launch; the operator turns it
 * on once enough people are there, and after the legal read of the rules and the terms.
 */
function PublicComments() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["admin", "comments"],
    queryFn: async () => unwrap(await api.GET("/comments/settings")),
  });
  const save = useMutation({
    mutationFn: async (enabled: boolean) =>
      unwrap(await api.PATCH("/comments/settings", { body: { enabled } })),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin", "comments"] });
      void client.invalidateQueries({ queryKey: ["instance-public-comments"] });
    },
  });
  const legal = useLegal();
  if (q.isPending || legal.isPending) return <Skeleton className="h-16 w-full" />;
  if (q.isError || !q.data) {
    return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  }
  // The contact point and the terms must exist before strangers can write (ADR 0022 §6).
  const blocked = !q.data.enabled && legal.data?.complete !== true;
  return (
    <div className="flex flex-col gap-3">
      <p className="t-body text-ink-muted">{m.admin_comments_intro()}</p>
      {blocked && (
        <p role="status" className="t-secondary text-ink-muted">
          {m.admin_comments_needs_legal()}
        </p>
      )}
      <div className="flex items-center gap-4">
        <span className="t-label flex-1">{m.admin_comments_switch()}</span>
        <Toggle
          label={m.admin_comments_switch()}
          isSelected={q.data.enabled}
          onChange={(on) => save.mutate(on)}
          isDisabled={save.isPending || blocked}
        />
      </div>
      {save.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}

/** Public instance: let people sign up, and how many accounts the service takes. */
function SignupControls() {
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ["admin", "signup"],
    queryFn: async () => unwrap(await api.GET("/signup/settings")),
  });
  const [cap, setCap] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async (body: { open?: boolean; maxAccounts?: number | null }) =>
      unwrap(await api.PATCH("/signup", { body })),
    onSuccess: () => {
      setCap(null);
      void client.invalidateQueries({ queryKey: ["admin", "signup"] });
    },
  });
  if (settings.isPending) return <Skeleton className="h-24 w-full" />;
  const s = settings.data;
  if (!s) return <p className="t-secondary text-danger">{m.link_error()}</p>;
  const shown = cap ?? (s.maxAccounts === null ? "" : String(s.maxAccounts));
  const parsed = shown.trim() === "" ? null : Number(shown);
  const valid = parsed === null || (Number.isInteger(parsed) && parsed >= 0);
  return (
    <div className="flex flex-col gap-4">
      <Switch
        isSelected={s.open}
        onChange={(open) => save.mutate({ open })}
        aria-label={m.admin_signup_open()}
        className="group flex min-h-[var(--size-tap)] items-center justify-between gap-4"
      >
        <span className="t-label">{m.admin_signup_open()}</span>
        <span className="flex h-7 w-12 items-center rounded-full bg-raised-2 p-0.5 ring-1 ring-inset ring-field-edge group-data-[selected]:bg-accent group-data-[selected]:ring-transparent group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-accent">
          <span className="size-6 rounded-full bg-ink transition-transform duration-[var(--duration-fast)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-on-accent" />
        </span>
      </Switch>
      <Form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate({ maxAccounts: parsed });
        }}
      >
        <TextField
          label={m.admin_signup_cap()}
          hint={m.admin_signup_cap_hint({ used: s.accounts })}
          value={shown}
          onChange={setCap}
          inputMode="numeric"
          error={valid ? undefined : m.admin_signup_cap_invalid()}
        />
        <div>
          <Button type="submit" variant="secondary" isDisabled={!valid || save.isPending}>
            {m.admin_signup_cap_save()}
          </Button>
        </div>
      </Form>
      {save.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}

/** Public instance: who runs the service, for the privacy statement and the terms. */
function LegalDetails() {
  const client = useQueryClient();
  const legal = useQuery({
    queryKey: ["legal"],
    queryFn: async () => unwrap(await api.GET("/legal")),
  });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.PATCH("/legal", { body: draft })),
    onSuccess: () => {
      setDraft({});
      setSaved(true);
      void client.invalidateQueries({ queryKey: ["legal"] });
    },
  });
  if (legal.isPending) return <Skeleton className="h-32 w-full" />;
  const d = legal.data;
  if (!d) return <p className="t-secondary text-danger">{m.link_error()}</p>;
  const field = (key: "operatorName" | "contactEmail" | "hostingProvider" | "backupRetention") =>
    draft[key] ?? d[key];
  const set = (key: string) => (v: string) => {
    setSaved(false);
    setDraft((x) => ({ ...x, [key]: v }));
  };
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <p className="t-body text-ink-muted">{m.admin_legal_intro()}</p>
      {!d.complete && <p className="t-secondary text-ink-muted">{m.admin_legal_incomplete()}</p>}
      <TextField
        label={m.admin_legal_operator()}
        value={field("operatorName")}
        onChange={set("operatorName")}
      />
      <TextField
        label={m.admin_legal_email()}
        type="email"
        value={field("contactEmail")}
        onChange={set("contactEmail")}
      />
      <TextField
        label={m.admin_legal_hosting()}
        value={field("hostingProvider")}
        onChange={set("hostingProvider")}
      />
      <TextField
        label={m.admin_legal_retention()}
        value={field("backupRetention")}
        onChange={set("backupRetention")}
      />
      <div className="flex items-center gap-3">
        <Button
          type="submit"
          variant="secondary"
          isDisabled={save.isPending || Object.keys(draft).length === 0}
        >
          {m.admin_legal_save()}
        </Button>
        {saved && (
          <span role="status" className="t-secondary text-ink-muted">
            {m.admin_legal_saved()}
          </span>
        )}
      </div>
      {save.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </Form>
  );
}

/**
 * The TMDB key (ADR 0005): where titles, posters and air dates come from. A key set here wins over
 * TMDB_API_KEY; it is tried against TMDB before it is kept and never shown again.
 */
function MetadataKey() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["instance", "tmdb"],
    queryFn: async () => unwrap(await api.GET("/instance/tmdb")),
  });
  const [key, setKey] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // "Add a TMDB key in Manage" lands here: once the field is there, bring it into view (the
  // sections above it load on their own and would push it down).
  const loaded = q.data !== undefined;
  useEffect(() => {
    if (!loaded || window.location.hash !== "#tmdb") return;
    document.getElementById("tmdb")?.scrollIntoView({ block: "start" });
  }, [loaded]);
  const save = useMutation({
    mutationFn: async (value: string | null) =>
      unwrap(await api.PUT("/instance/tmdb", { body: { key: value } })),
    onSuccess: (data, value) => {
      client.setQueryData(["instance", "tmdb"], data);
      setKey("");
      setMessage({ ok: true, text: value ? m.admin_tmdb_saved() : m.admin_tmdb_removed() });
      // Search, Discover and title pages can work now.
      void client.invalidateQueries();
    },
    onError: (e) =>
      setMessage({
        ok: false,
        text:
          problemCode(e) === "tmdb_key_rejected"
            ? m.admin_tmdb_rejected()
            : problemCode(e) === "tmdb_unreachable"
              ? m.admin_tmdb_unreachable()
              : m.link_error(),
      }),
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
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const value = key.trim();
        // The same floor as the setup wizard, said before asking TMDB.
        if (value.length > 0 && value.length < 16) {
          setMessage({ ok: false, text: m.admin_tmdb_short() });
        } else if (value) save.mutate(value);
      }}
    >
      <p
        className={`t-body ${source === "none" || source === "admin-unreadable" ? "text-danger" : "text-ink-muted"}`}
      >
        {status}
      </p>
      <TextField
        label={m.admin_tmdb_label()}
        type="password"
        autoComplete="off"
        value={key}
        onChange={(v) => {
          setKey(v);
          setMessage(null);
        }}
        hint={m.admin_tmdb_hint()}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" isDisabled={!key.trim() || save.isPending}>
          {save.isPending ? m.admin_tmdb_trying() : m.admin_tmdb_save()}
        </Button>
        {source === "admin" && (
          <Button variant="quiet" isDisabled={save.isPending} onPress={() => save.mutate(null)}>
            {m.admin_tmdb_remove()}
          </Button>
        )}
      </div>
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`t-secondary ${message.ok ? "text-ink-muted" : "text-danger"}`}
        >
          {message.text}
        </p>
      )}
    </Form>
  );
}

/**
 * Whether members may point their notification channels (ntfy, webhook) at local and private
 * addresses. Off by default, so a member cannot use the server to reach the home network
 * (engineering §7.2); admins' own channels are not affected.
 */
function LocalAddresses() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["instance", "settings"],
    queryFn: async () => unwrap(await api.GET("/instance/settings")),
  });
  const save = useMutation({
    mutationFn: async (on: boolean) =>
      unwrap(await api.PATCH("/instance/settings", { body: { memberLocalAddresses: on } })),
    onSuccess: (data) => client.setQueryData(["instance", "settings"], data),
  });
  if (!q.data) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-hairline pt-4">
      <div className="flex items-center gap-4">
        <span className="t-label flex-1">{m.admin_member_local()}</span>
        <Toggle
          label={m.admin_member_local()}
          isSelected={q.data.memberLocalAddresses}
          onChange={(on) => save.mutate(on)}
          isDisabled={save.isPending}
        />
      </div>
      <p className="t-meta text-ink-muted">{m.admin_member_local_hint()}</p>
      {save.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}

/**
 * The address people reach this server at and the reverse proxies it trusts, as set in the setup
 * wizard. A value set by an environment variable is shown but cannot be changed here.
 */
function ServerSettings() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["instance", "settings"],
    queryFn: async () => unwrap(await api.GET("/instance/settings")),
  });
  const [url, setUrl] = useState<string | null>(null);
  const [proxies, setProxies] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PATCH("/instance/settings", {
          body: {
            ...(url?.trim() ? { publicUrl: url.trim() } : {}),
            ...(proxies !== null ? { trustedProxies: parseProxies(proxies) } : {}),
          },
        }),
      ),
    onSuccess: (data) => {
      client.setQueryData(["instance", "settings"], data);
      setUrl(null);
      setProxies(null);
      setSaved(true);
    },
  });
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  const d = q.data;
  if (!d) return <p className="t-secondary text-danger">{m.link_error()}</p>;
  const changed = (url !== null && url.trim() !== "") || proxies !== null;
  const code = problemCode(save.error);
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <TextField
        label={m.setup_public_address_label()}
        type="url"
        value={url ?? d.publicUrl.value ?? ""}
        onChange={(v) => {
          setSaved(false);
          setUrl(v);
        }}
        isReadOnly={d.publicUrl.fromEnv}
        hint={
          d.publicUrl.fromEnv
            ? m.admin_server_from_env()
            : // Passkeys belong to the address: a different domain makes every one of them useless.
              d.publicUrl.value && url !== null && url.trim() !== d.publicUrl.value
              ? m.admin_address_passkeys()
              : m.setup_address_intro()
        }
        error={code === "validation_failed" && url !== null ? m.setup_address_bad() : undefined}
      />
      <TextField
        label={m.setup_proxies_label()}
        value={proxies ?? (d.trustedProxies.value ?? []).join(", ")}
        onChange={(v) => {
          setSaved(false);
          setProxies(v);
        }}
        isReadOnly={d.trustedProxies.fromEnv}
        hint={d.trustedProxies.fromEnv ? m.admin_server_from_env() : m.setup_proxies_hint()}
        error={
          code === "validation_failed" && url === null && proxies !== null
            ? m.setup_proxies_hint()
            : undefined
        }
      />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="secondary" isDisabled={save.isPending || !changed}>
          {m.admin_server_save()}
        </Button>
        {saved && (
          <span role="status" className="t-secondary text-ink-muted">
            {m.admin_legal_saved()}
          </span>
        )}
      </div>
      {save.isError && code !== "validation_failed" && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </Form>
  );
}

type Managed = {
  id: string;
  username: string | null;
  name: string;
  email: string | null;
  role: "admin" | "member";
  createdAt: number;
  lastActiveAt: number | null;
  emailVerified: boolean;
  blocked: boolean;
  deletionPending: boolean;
};

type Pending = { kind: "delete" | "block" | "unblock" | "promote" | "demote"; user: Managed };

const TITLES = {
  delete: () => m.admin_delete_title(),
  block: () => m.admin_block_title(),
  unblock: () => m.admin_unblock_title(),
  promote: () => m.admin_promote_title(),
  demote: () => m.admin_demote_title(),
} satisfies Record<Pending["kind"], () => string>;

const BODIES = {
  delete: m.admin_delete_body,
  block: m.admin_block_body,
  unblock: m.admin_unblock_body,
  promote: m.admin_promote_body,
  demote: m.admin_demote_body,
} satisfies Record<Pending["kind"], (p: { name: string }) => string>;

/** Accounts: find someone, help them back in, make them admin, block or delete. Never what anyone watches. */
function Accounts({ publicInstance, myId }: { publicInstance: boolean; myId: string | undefined }) {
  const client = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [sent, setSent] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [error, setError] = useState<string>();

  const list = useQuery({
    queryKey: ["admin", "users", sent],
    queryFn: async () => unwrap(await api.GET("/admin/users", { params: { query: { q: sent } } })),
  });
  const refresh = () => client.invalidateQueries({ queryKey: ["admin"] });

  const act = useMutation({
    mutationFn: async (p: Pending) => {
      const id = p.user.id;
      if (p.kind === "delete") {
        unwrap(await api.DELETE("/admin/users/{id}", { params: { path: { id } } }));
      } else if (p.kind === "promote" || p.kind === "demote") {
        unwrap(
          await api.POST("/admin/users/{id}/role", {
            params: { path: { id } },
            body: { role: p.kind === "promote" ? "admin" : "member" },
          }),
        );
      } else {
        unwrap(
          await api.POST("/admin/users/{id}/block", {
            params: { path: { id } },
            body: { blocked: p.kind === "block" },
          }),
        );
      }
    },
    onSuccess: () => {
      setPending(null);
      setError(undefined);
      void refresh();
    },
    onError: (e) =>
      setError(problemCode(e) === "last_admin" ? m.admin_last_admin() : m.link_error()),
  });

  const reset = useMutation({
    mutationFn: async (u: Managed) => ({
      u,
      res: unwrap(await api.POST("/admin/users/{id}/reset", { params: { path: { id: u.id } } })),
    }),
    onSuccess: ({ u, res }) => {
      if (res.how === "mailed") toast.show({ message: m.admin_reset_mailed() });
      else
        setLink({
          name: u.username ?? u.name,
          url: `${origin()}/reset-password?token=${res.token}`,
        });
    },
    onError: (e) =>
      toast.show({ message: problemCode(e) === "no_email" ? m.admin_no_email() : m.link_error() }),
  });

  return (
    <div className="flex flex-col gap-4">
      <Form
        className="flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSent(q);
        }}
      >
        <TextField
          label={m.admin_find()}
          value={q}
          onChange={setQ}
          className="flex-1"
          type="search"
        />
        <Button type="submit" variant="secondary">
          {m.admin_find_button()}
        </Button>
      </Form>

      {list.isPending && <Skeleton className="h-32 w-full" />}
      {list.data && list.data.users.length === 0 && (
        <p className="t-secondary text-ink-muted">{m.admin_no_users()}</p>
      )}
      <ul className="flex flex-col divide-y divide-hairline">
        {list.data?.users.map((u) => (
          <li key={u.id} className="flex flex-col gap-2 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="t-label">{u.username ?? u.name}</span>
              <span className="t-meta text-ink-muted">
                {[
                  u.role === "admin" ? m.admin_role_admin() : null,
                  u.blocked ? m.admin_blocked() : null,
                  u.deletionPending ? m.admin_deleting() : null,
                  publicInstance && !u.emailVerified ? m.admin_unconfirmed() : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <p className="t-meta text-ink-muted">
              {[u.email, m.admin_joined({ date: formatDate(iso(u.createdAt)) })]
                .filter(Boolean)
                .join(" · ")}
              {u.lastActiveAt
                ? ` · ${m.admin_last_active({ date: formatDate(iso(u.lastActiveAt)) })}`
                : ""}
            </p>
            {u.id !== myId && (
              <div className="-ml-2 flex flex-wrap gap-2">
                <Button
                  variant="quiet"
                  className="!px-3"
                  onPress={() => reset.mutate(u)}
                  isDisabled={reset.isPending}
                >
                  {publicInstance ? m.admin_send_reset() : m.admin_make_link()}
                </Button>
                {!publicInstance && (
                  <Button
                    variant="quiet"
                    className="!px-3"
                    onPress={() =>
                      setPending({ kind: u.role === "admin" ? "demote" : "promote", user: u })
                    }
                  >
                    {u.role === "admin" ? m.admin_remove_admin() : m.admin_make_admin()}
                  </Button>
                )}
                <Button
                  variant="quiet"
                  className="!px-3"
                  onPress={() => setPending({ kind: u.blocked ? "unblock" : "block", user: u })}
                >
                  {u.blocked ? m.admin_unblock() : m.admin_block()}
                </Button>
                <Button
                  variant="quiet"
                  className="!px-3 !text-danger hover:!text-danger"
                  onPress={() => setPending({ kind: "delete", user: u })}
                >
                  {m.admin_delete()}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {list.data?.nextOffset != null && (
        <p className="t-meta text-ink-muted">{m.admin_more({ n: 50 })}</p>
      )}

      <Sheet
        isOpen={pending !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPending(null);
            setError(undefined);
          }
        }}
        title={pending ? TITLES[pending.kind]() : ""}
      >
        <p className="t-body text-ink-muted">
          {pending
            ? BODIES[pending.kind]({ name: pending.user.username ?? pending.user.name })
            : ""}
        </p>
        {error && (
          <p role="alert" className="t-secondary text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button
            variant={pending?.kind === "delete" || pending?.kind === "block" ? "danger" : "primary"}
            onPress={() => pending && act.mutate(pending)}
            isDisabled={act.isPending}
          >
            {m.admin_confirm()}
          </Button>
          <Button variant="quiet" onPress={() => setPending(null)}>
            {m.cancel()}
          </Button>
        </div>
      </Sheet>

      <Sheet
        isOpen={link !== null}
        onOpenChange={(open) => !open && setLink(null)}
        title={m.admin_link_title({ name: link?.name ?? "" })}
      >
        <p className="t-body text-ink-muted">{m.admin_link_body()}</p>
        <input
          readOnly
          aria-label={m.link_field()}
          value={link?.url ?? ""}
          onFocus={(e) => e.currentTarget.select()}
          className="min-h-12 w-full field px-4 t-secondary text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        />
        <div className="flex gap-3">
          <Button
            onPress={async () =>
              link &&
              toast.show({
                message: (await copyText(link.url)) ? m.link_copied() : m.link_copy_failed(),
              })
            }
          >
            {m.link_copy()}
          </Button>
          <Button variant="quiet" onPress={() => setLink(null)}>
            {m.admin_done()}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

/** Self-hosted: invitation links (ADR 0009). The link is shown once, when it is made. */
function Invites() {
  const client = useQueryClient();
  const toast = useToast();
  const [made, setMade] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const list = useQuery({
    queryKey: ["admin", "invites"],
    queryFn: async () => unwrap(await api.GET("/invites")),
  });
  const create = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST("/invites", { body: email.trim() ? { email: email.trim() } : {} })),
    onSuccess: (r) => {
      setMade(`${origin()}/invite/${r.token}`);
      setEmail("");
      void client.invalidateQueries({ queryKey: ["admin", "invites"] });
    },
  });
  const revoke = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.DELETE("/invites/{id}", { params: { path: { id } } })),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["admin", "invites"] }),
  });
  const open = list.data?.items.filter((i) => !i.usedAt) ?? [];
  return (
    <div className="flex flex-col gap-4">
      <p className="t-body text-ink-muted">{m.admin_invite_intro()}</p>
      <Form
        className="flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <TextField
          label={m.admin_invite_email()}
          hint={m.admin_invite_email_hint()}
          value={email}
          onChange={setEmail}
          type="email"
          className="flex-1"
        />
        <Button type="submit" isDisabled={create.isPending}>
          {m.admin_invite_make()}
        </Button>
      </Form>
      {create.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
      {made && (
        <div className="flex flex-col gap-3">
          <input
            readOnly
            aria-label={m.link_field()}
            value={made}
            onFocus={(e) => e.currentTarget.select()}
            className="min-h-12 w-full field px-4 t-secondary text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
          />
          <div>
            <Button
              onPress={async () =>
                toast.show({
                  message: (await copyText(made)) ? m.link_copied() : m.link_copy_failed(),
                })
              }
            >
              {m.link_copy()}
            </Button>
          </div>
        </div>
      )}
      {open.length > 0 && (
        <ul className="flex flex-col divide-y divide-hairline">
          {open.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="t-secondary">
                {i.email ?? m.admin_invite_anyone()} ·{" "}
                {m.admin_invite_until({ date: formatDate(i.expiresAt) })}
              </span>
              <Button variant="quiet" onPress={() => revoke.mutate(i.id)}>
                {m.admin_invite_revoke()}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Self-hosted: everyone here is connected (the default), or people send requests. */
function EveryoneConnected() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["friends", "settings"],
    queryFn: async () => unwrap(await api.GET("/friends/settings")),
  });
  if (!q.data) return <Skeleton className="h-12 w-full" />;
  return (
    <div className="flex items-center gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="t-label">{m.friends_everyone()}</span>
        <span className="t-meta text-ink-muted">{m.friends_everyone_hint()}</span>
      </div>
      <Toggle
        label={m.friends_everyone()}
        isSelected={q.data.everyoneConnected}
        onChange={async (v) => {
          const r = await api.PATCH("/friends/settings", { body: { everyoneConnected: v } });
          if (r.data) client.setQueryData(["friends", "settings"], r.data);
          void client.invalidateQueries({ queryKey: ["friends"] });
        }}
      />
    </div>
  );
}

/**
 * Admin screens (#44 and #45): on a public instance the operator page with
 * statistics, the sign-up controls and service health, on a self-hosted server the users and
 * invites and the System sections (health, backups, updates); both list
 * accounts. The only screen that looks at the mode, which is one of the few edges that differ by mode.
 */
export function Manage({ myId }: { myId?: string | undefined }) {
  const mode = useInstanceMode();
  const ready = !mode.isPending;
  const active = useActiveSection(ready);
  if (mode.isPending) return <Skeleton className="h-48 max-w-[520px]" />;
  const publicInstance = mode.data === "public";
  // One list serves the menu and the cards, in the order a person works through them.
  const sections: { id: string; title: string; body: React.ReactNode }[] = publicInstance
    ? [
        { id: "stats", title: m.admin_stats_title(), body: <Stats /> },
        { id: "signup", title: m.admin_signup_title(), body: <SignupControls /> },
        { id: "legal", title: m.admin_legal_title(), body: <LegalDetails /> },
        { id: "comments", title: m.admin_comments_title(), body: <PublicComments /> },
        { id: "reports", title: m.admin_reports_title(), body: <Moderation /> },
        { id: "system", title: m.system_health_title(), body: <SystemHealth /> },
        {
          id: "accounts",
          title: m.admin_accounts_title(),
          body: <Accounts publicInstance myId={myId} />,
        },
        {
          id: "server",
          title: m.admin_server_title(),
          body: <ServerSettings />,
        },
        { id: "tmdb", title: m.admin_tmdb_title(), body: <MetadataKey /> },
      ]
    : [
        {
          id: "accounts",
          title: m.admin_accounts_title(),
          body: <Accounts publicInstance={false} myId={myId} />,
        },
        { id: "invitations", title: m.admin_invites_title(), body: <Invites /> },
        { id: "sign-in", title: m.sso_admin_title(), body: <SignInProviders /> },
        { id: "friends", title: m.friends_title(), body: <EveryoneConnected /> },
        { id: "media", title: m.media_title(), body: <MediaServers /> },
        { id: "requests", title: m.integration_title(), body: <Integrations /> },
        {
          id: "server",
          title: m.admin_server_title(),
          body: (
            <div className="flex flex-col gap-6">
              <ServerSettings />
              <LocalAddresses />
            </div>
          ),
        },
        { id: "tmdb", title: m.admin_tmdb_title(), body: <MetadataKey /> },
        { id: "updates", title: m.updates_title(), body: <Updates /> },
        { id: "system", title: m.system_title(), body: <SystemHealth /> },
        { id: "backups", title: m.backups_title(), body: <Backups /> },
      ];
  return (
    <div className="flex flex-col gap-6">
      <h1 className="t-large-title">
        {publicInstance ? m.admin_operator_title() : m.admin_server_page_title()}
      </h1>
      <div className="grid gap-8 lg:grid-cols-[220px_minmax(0,680px)]">
        <SectionMenu
          label={m.admin_sections()}
          sections={sections.map((x) => ({ id: x.id, label: x.title }))}
          active={active}
        />
        <div className="flex min-w-0 flex-col gap-10">
          {sections.map((x) => (
            <SectionCard key={x.id} id={x.id} title={x.title}>
              {x.body}
            </SectionCard>
          ))}
        </div>
      </div>
    </div>
  );
}
