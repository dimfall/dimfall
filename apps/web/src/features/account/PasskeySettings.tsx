// Passkey management on the account page (ADR 0009).
import { deletePasskey, listPasskeys } from "@dimfall/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { usePasskeysOffered } from "../../app/instance.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { passkeysSupported } from "../../platform/passkey.ts";
import { deviceLabel } from "../../platform/push.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useDirty } from "../settings/unsaved.tsx";
import { useSession } from "../tracking/queries.ts";
import { addPasskey, type PasskeyOutcome } from "./passkeys.ts";

const KEY = ["passkeys"] as const;

/**
 * Passkeys (ADR 0009): sign in with this phone or computer's own lock, no password to type. Added
 * here, one per device, and removable. The password keeps working next to them.
 */
/** The admin, who can set the public address, gets a way straight to it. */
function AdminAddressLink() {
  const session = useSession();
  const role = (session.data?.user as { role?: string } | undefined)?.role ?? "";
  if (!role.split(",").includes("admin")) return null;
  return (
    <Link
      to="/settings/$page"
      params={{ page: "address" }}
      className="inline-flex min-h-[var(--size-tap)] items-center self-start t-label text-accent outline-hidden hover:underline focus-visible:underline"
    >
      {m.passkey_set_address()}
    </Link>
  );
}

/** The passkey list with add and remove. */
export function PasskeySettings() {
  const client = useQueryClient();
  const offered = usePasskeysOffered();
  const supported = passkeysSupported();
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const r = await listPasskeys();
      if (!r.ok) throw new Error(r.error.code);
      return r.data;
    },
    enabled: supported && offered.data === true,
  });
  const [name, setName] = useState(() => deviceLabel());
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  useDirty(password !== "");
  const add = useMutation({
    mutationFn: ({ n, pw }: { n: string; pw: string }) => addPasskey(n, pw),
    onSuccess: (outcome: PasskeyOutcome) => {
      if (outcome === "cancelled") return setMessage(null);
      const failure: Partial<Record<PasskeyOutcome, string>> = {
        stale: m.passkey_stale(),
        "wrong-password": m.account_password_wrong(),
        "too-many": m.sign_in_too_many(),
        exists: m.passkey_exists(),
      };
      setMessage(
        outcome === "done"
          ? { ok: true, text: m.passkey_added() }
          : { ok: false, text: failure[outcome] ?? m.passkey_add_failed() },
      );
      if (outcome !== "wrong-password" && outcome !== "too-many") setPassword("");
      if (outcome === "done") void client.invalidateQueries({ queryKey: KEY });
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const r = await deletePasskey(id);
      if (!r.ok) throw new Error(r.error.code);
    },
    onSuccess: () => setMessage({ ok: true, text: m.passkey_removed() }),
    onError: () => setMessage({ ok: false, text: m.passkey_remove_failed() }),
    onSettled: () => void client.invalidateQueries({ queryKey: KEY }),
  });

  if (!supported) {
    return <p className="t-body text-ink-muted">{m.passkey_unsupported()}</p>;
  }
  if (offered.isPending) return <Skeleton className="h-12 w-full" />;
  if (!offered.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="t-body text-ink-muted">{m.passkey_unavailable()}</p>
        <AdminAddressLink />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="t-body text-ink-muted">{m.passkey_intro()}</p>
      {q.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : q.isError ? (
        <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <p className="t-body text-ink-muted">{m.passkey_none()}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {q.data.map((p) => {
            const label = p.name || m.passkey_unnamed();
            return (
              // The name can be long and the armed button repeats it: both wrap, and the button drops
              // under the name when there is no room beside it.
              <li
                key={p.id}
                className="flex min-h-[var(--size-tap)] flex-wrap items-center gap-x-3 gap-y-1 py-1"
              >
                <span className="flex min-w-40 flex-1 flex-col">
                  <span className="t-body break-words">{label}</span>
                  {p.createdAt && (
                    <span className="t-meta text-ink-muted">
                      {m.passkey_added_on({ date: formatDate(p.createdAt.slice(0, 10)) })}
                    </span>
                  )}
                </span>
                <ConfirmButton
                  label={m.passkey_remove()}
                  ariaLabel={m.passkey_remove_named({ name: label })}
                  armedLabel={m.passkey_remove_confirm({ name: label })}
                  onConfirm={() => remove.mutate(p.id)}
                  isDisabled={remove.isPending}
                />
              </li>
            );
          })}
        </ul>
      )}
      <Form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (add.isPending) return;
          add.mutate({ n: name.trim() || deviceLabel(), pw: password });
        }}
      >
        <TextField label={m.passkey_name()} value={name} onChange={setName} maxLength={60} />
        <TextField
          label={m.passkey_password()}
          hint={m.passkey_password_hint()}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          isRequired
        />
        <div>
          <Button type="submit" variant="secondary" isDisabled={add.isPending || !password}>
            {add.isPending ? m.passkey_adding() : m.passkey_add()}
          </Button>
        </div>
      </Form>
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`t-secondary ${message.ok ? "text-ink-muted" : "text-danger"}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
