// Accounts and invitations: find someone, help them back in, make them admin, block or delete.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal } from "lucide-react";
import { useState } from "react";
import {
  Button as AriaButton,
  Form,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
  Separator,
} from "react-aria-components";
import { api, problemCode, unwrap } from "../../../app/api.ts";
import { useInstanceMode } from "../../../app/instance.ts";
import { m } from "../../../i18n.ts";
import { formatDate } from "../../../lib.ts";
import { copyText, origin } from "../../../platform/index.ts";
import { Button } from "../../../ui/Button.tsx";
import { ErrorState } from "../../../ui/ErrorState.tsx";
import { Sheet } from "../../../ui/Sheet.tsx";
import { Skeleton } from "../../../ui/Skeleton.tsx";
import { TextField } from "../../../ui/TextField.tsx";
import { useToast } from "../../../ui/Toast.tsx";
import { useMedia } from "../../../ui/useMedia.ts";
import { useSession } from "../../tracking/queries.ts";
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

/** "21 Dec", with the year only when it is not this one. */
function shortDay(ms: number): string {
  const thisYear = new Date(ms).getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    ...(thisYear ? {} : { year: "numeric" }),
  }).format(ms);
}

const activeLabel = (ms: number) =>
  new Date(ms).toDateString() === new Date().toDateString()
    ? m.admin_active_today()
    : m.admin_active_on({ date: shortDay(ms) });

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

/** A link that is shown once, in the place where it was made. */
function OneTimeLink({ url }: { url: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        readOnly
        aria-label={m.settings_once_link()}
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        className="min-h-12 min-w-40 flex-1 field px-4 t-secondary text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
      />
      <Button
        variant="secondary"
        onPress={async () =>
          toast.show({ message: (await copyText(url)) ? m.link_copied() : m.link_copy_failed() })
        }
      >
        {m.link_copy()}
      </Button>
    </div>
  );
}

const itemClass =
  "flex min-h-[var(--size-tap)] w-full cursor-pointer items-center rounded-md px-3 text-left t-body outline-hidden hover:bg-hover data-[focused]:bg-hover data-[focused]:outline-2 data-[focused]:-outline-offset-2 data-[focused]:outline-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** Everything that can be done to one account: a menu, or a bottom sheet on a phone. */
function PersonMenu({
  name,
  actions,
}: {
  name: string;
  actions: { id: string; label: string; danger?: boolean; run: () => void }[];
}) {
  const desktop = useMedia("(min-width: 1024px)");
  const [open, setOpen] = useState(false);
  const label = m.settings_more_for({ name });
  const trigger =
    "flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";
  const main = actions.filter((a) => !a.danger);
  const apart = actions.filter((a) => a.danger);
  if (!desktop) {
    return (
      <>
        <AriaButton aria-label={label} className={trigger} onPress={() => setOpen(true)}>
          <MoreHorizontal size={24} aria-hidden="true" />
        </AriaButton>
        <Sheet isOpen={open} onOpenChange={setOpen} title={name}>
          <div className="flex flex-col divide-y divide-hairline">
            {[...main, ...apart].map((a) => (
              <button
                key={a.id}
                type="button"
                className={`${itemClass} ${a.danger ? "text-danger" : "text-ink"}`}
                onClick={() => {
                  setOpen(false);
                  a.run();
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        </Sheet>
      </>
    );
  }
  const item = (a: (typeof actions)[number]) => (
    <MenuItem
      key={a.id}
      id={a.id}
      onAction={a.run}
      className={`${itemClass} ${a.danger ? "text-danger" : "text-ink"}`}
    >
      {a.label}
    </MenuItem>
  );
  return (
    <MenuTrigger>
      <AriaButton aria-label={label} className={trigger}>
        <MoreHorizontal size={24} aria-hidden="true" />
      </AriaButton>
      <Popover className="fade-in z-60 min-w-56 rounded-xl border border-hairline bg-raised p-1 shadow-float outline-hidden">
        <Menu className="outline-hidden">
          {main.map(item)}
          <Separator className="my-1 h-px bg-hairline" />
          {apart.map(item)}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/** Never what anyone watches. */
function Accounts({ publicInstance, myId }: { publicInstance: boolean; myId: string | undefined }) {
  const client = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [sent, setSent] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [link, setLink] = useState<{ id: string; name: string; url: string } | null>(null);
  const [error, setError] = useState<string>();
  useDirty(link !== null, { reset: () => setLink(null), note: m.settings_discard_link() });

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
          id: u.id,
          name: u.username ?? u.name,
          url: `${origin()}/reset-password?token=${res.token}`,
        });
    },
    onError: (e) =>
      toast.show({ message: problemCode(e) === "no_email" ? m.admin_no_email() : m.link_error() }),
  });

  const actions = (u: Managed) => [
    {
      id: "reset",
      label: publicInstance ? m.admin_send_reset() : m.admin_make_link(),
      run: () => reset.mutate(u),
    },
    ...(publicInstance
      ? []
      : [
          {
            id: "role",
            label: u.role === "admin" ? m.admin_remove_admin() : m.admin_make_admin(),
            run: () =>
              setPending({ kind: u.role === "admin" ? "demote" : "promote", user: u } as Pending),
          },
        ]),
    {
      id: "block",
      label: u.blocked ? m.admin_unblock() : m.admin_block(),
      run: () => setPending({ kind: u.blocked ? "unblock" : "block", user: u }),
    },
    {
      id: "delete",
      label: m.admin_delete(),
      danger: true,
      run: () => setPending({ kind: "delete", user: u }),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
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
          className="min-w-0 flex-1"
          type="search"
        />
        <Button type="submit" variant="secondary">
          {m.admin_find_button()}
        </Button>
      </Form>

      {list.isPending && <Skeleton className="h-32 w-full" />}
      {list.isError && <ErrorState body={m.link_error()} onRetry={() => void list.refetch()} />}
      {list.data && list.data.users.length === 0 && (
        <p className="t-secondary text-ink-muted">{m.admin_no_users()}</p>
      )}
      {list.data && list.data.users.length > 0 && (
        <ul
          aria-label={m.admin_accounts_title()}
          className="flex flex-col divide-y divide-hairline card-sheen rounded-2xl bg-surface-card px-4 lg:px-5"
        >
          {list.data.users.map((u) => (
            <li key={u.id} className="flex flex-col gap-2 py-3">
              <div className="flex items-center gap-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="t-label break-words">{u.username ?? u.name}</span>
                  <span className="t-meta text-ink-muted empty:hidden">
                    {[
                      u.role === "admin" ? m.admin_role_admin() : null,
                      u.blocked ? m.admin_blocked() : null,
                      u.deletionPending ? m.admin_deleting() : null,
                      publicInstance && !u.emailVerified ? m.admin_unconfirmed() : null,
                      u.lastActiveAt ? activeLabel(u.lastActiveAt) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <span className="t-meta break-words text-ink-muted">
                    {[u.email, m.admin_joined({ date: shortDay(u.createdAt) })]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                {u.id !== myId && <PersonMenu name={u.username ?? u.name} actions={actions(u)} />}
              </div>
              {link?.id === u.id && (
                <div className="fade-in flex flex-col gap-2">
                  <p className="t-label">{m.admin_link_title({ name: link.name })}</p>
                  <p className="t-meta text-ink-muted">{m.admin_link_body()}</p>
                  <OneTimeLink url={link.url} />
                  <div>
                    <Button variant="quiet" onPress={() => setLink(null)}>
                      {m.admin_done()}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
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
    </div>
  );
}

function InviteForm() {
  const client = useQueryClient();
  const [made, setMade] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const create = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST("/invites", { body: email.trim() ? { email: email.trim() } : {} })),
    onSuccess: (r) => {
      setMade(`${origin()}/invite/${r.token}`);
      setEmail("");
      void client.invalidateQueries({ queryKey: ["admin", "invites"] });
    },
  });
  const { close } = useFormRow();
  // The link is shown once, so leaving it is asked about too.
  useDirty(email !== "" || made !== null, {
    ...(made ? { note: m.settings_discard_link() } : {}),
  });
  if (made) {
    return (
      <div className="fade-in flex flex-col gap-3">
        <p className="t-meta text-ink-muted">{m.admin_link_body()}</p>
        <OneTimeLink url={made} />
        <div>
          <Button variant="secondary" onPress={close}>
            {m.admin_done()}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <p className="t-meta text-ink-muted">{m.admin_invite_intro()}</p>
      <TextField
        label={m.admin_invite_email()}
        hint={m.admin_invite_email_hint()}
        value={email}
        onChange={setEmail}
        type="email"
      />
      {create.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
      {/* An invitation without an address is fine: nothing has to change first. */}
      <FormActions label={m.admin_invite_make()} isBusy={create.isPending} isDisabled={false} />
    </Form>
  );
}

/** Invitation links (ADR 0009). The link is shown once, when it is made. */
function Invites() {
  const client = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ["admin", "invites"],
    queryFn: async () => unwrap(await api.GET("/invites")),
  });
  const revoke = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.DELETE("/invites/{id}", { params: { path: { id } } })),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["admin", "invites"] }),
    onError: () => toast.show({ message: m.settings_save_failed() }),
  });
  const open = list.data?.items.filter((i) => !i.usedAt) ?? [];
  return (
    <Group title={m.admin_invites_title()}>
      {open.map((i) => (
        <Row
          key={i.id}
          title={i.email ?? m.admin_invite_anyone()}
          hint={m.admin_invite_until({ date: formatDate(i.expiresAt) })}
        >
          <Button variant="quiet" onPress={() => revoke.mutate(i.id)}>
            {m.admin_invite_revoke()}
          </Button>
        </Row>
      ))}
      <FormRow id="invite" title={m.settings_invite()} action={m.admin_invite_make()}>
        <InviteForm />
      </FormRow>
    </Group>
  );
}

/** Everyone here is connected (the default), or people send requests. */
function EveryoneConnected() {
  const client = useQueryClient();
  const save = useInstantSave();
  const q = useQuery({
    queryKey: ["friends", "settings"],
    queryFn: async () => unwrap(await api.GET("/friends/settings")),
  });
  if (!q.data) return q.isPending ? <Skeleton className="h-16 w-full" /> : null;
  const set = async (on: boolean) => {
    const before = client.getQueryData(["friends", "settings"]);
    client.setQueryData(["friends", "settings"], { everyoneConnected: on });
    try {
      client.setQueryData(
        ["friends", "settings"],
        unwrap(await api.PATCH("/friends/settings", { body: { everyoneConnected: on } })),
      );
    } catch (e) {
      client.setQueryData(["friends", "settings"], before);
      throw e;
    }
    void client.invalidateQueries({ queryKey: ["friends"] });
  };
  return (
    <Group title={m.settings_together()}>
      <ToggleRow
        title={m.friends_everyone()}
        hint={m.friends_everyone_hint()}
        isSelected={q.data.everyoneConnected}
        onChange={(v) => void save(v, !v, set)}
      />
    </Group>
  );
}

export function AccountsPage() {
  const publicInstance = useInstanceMode().data === "public";
  const myId = useSession().data?.user.id;
  return (
    <div className="flex flex-col gap-5">
      <Accounts publicInstance={publicInstance} myId={myId} />
      {/* The public service takes sign-ups; there are no invitations. */}
      {!publicInstance && (
        <>
          <Invites />
          <EveryoneConnected />
        </>
      )}
    </div>
  );
}
