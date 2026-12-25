// The sign-in methods on the account page: password, Jellyfin and OIDC links.
import { linkOidc } from "@dimfall/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { replaceLocation } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { Group } from "../settings/blocks.tsx";
import { useDirty } from "../settings/unsaved.tsx";
import { ssoErrorMessage } from "../setup/ProviderButtons.tsx";

const KEY = ["account", "sign-in-methods"] as const;

type Methods = {
  password: boolean;
  linked: { providerId: string; name: string; kind: "jellyfin" | "oidc"; label?: string }[];
  available: { id: string; name: string; kind: "jellyfin" | "oidc" }[];
};

/** Link my Jellyfin user by signing in once; the password is checked there and not kept. */
function JellyfinLink({
  name,
  disabled,
  needsProof,
  onLinked,
}: {
  onLinked: (name: string) => void;
  name: string;
  disabled: boolean;
  /** I have a password here, so linking asks for it first. */
  needsProof: boolean;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [proof, setProof] = useState("");
  const [error, setError] = useState<string>();
  useDirty(open && (username !== "" || password !== "" || proof !== ""), {
    reset: () => {
      setOpen(false);
      setProof("");
      setUsername("");
      setPassword("");
      setError(undefined);
    },
  });
  const link = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST("/account/sign-in-methods/jellyfin", {
          body: {
            username: username.trim(),
            password,
            ...(needsProof ? { accountPassword: proof } : {}),
          },
        }),
      ),
    onSuccess: (data) => {
      client.setQueryData(KEY, data);
      setOpen(false);
      setProof("");
      setUsername("");
      setPassword("");
      setError(undefined);
      onLinked(name);
    },
    onError: (e) => {
      const code = problemCode(e);
      setError(
        code === "already_linked"
          ? m.sso_jf_taken()
          : code === "wrong_password" || code === "password_required"
            ? m.account_password_wrong()
            : code === "reauth_required"
              ? m.sso_reauth()
              : code === "wrong_credentials"
                ? m.sso_jf_wrong()
                : code === "too_many_attempts"
                  ? m.sso_jf_too_many()
                  : m.sso_jf_failed(),
      );
      setPassword("");
    },
  });
  if (!open) {
    return (
      <Button variant="secondary" isDisabled={disabled} onPress={() => setOpen(true)}>
        {m.sso_link({ name })}
      </Button>
    );
  }
  return (
    <Form
      className="open-in flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (link.isPending || !username.trim() || disabled || (needsProof && !proof)) return;
        link.mutate();
      }}
    >
      {needsProof && (
        <TextField
          label={m.passkey_password()}
          hint={m.sso_link_password_hint()}
          type="password"
          autoComplete="current-password"
          value={proof}
          onChange={setProof}
          isRequired
          autoFocus
        />
      )}
      <TextField
        label={m.sso_jellyfin_user()}
        value={username}
        onChange={setUsername}
        autoComplete="off"
        maxLength={100}
        isRequired
        autoFocus={!needsProof}
      />
      <TextField
        label={m.sso_jellyfin_password()}
        hint={m.sso_jellyfin_hint()}
        type="password"
        autoComplete="off"
        value={password}
        onChange={setPassword}
        maxLength={512}
        isRequired
      />
      {error && (
        <p role="alert" className="t-secondary text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          isDisabled={
            link.isPending || disabled || !username.trim() || !password || (needsProof && !proof)
          }
        >
          {link.isPending ? m.busy() : m.sso_link_submit()}
        </Button>
        <Button
          variant="quiet"
          onPress={() => {
            setProof("");
            setPassword("");
            setOpen(false);
          }}
        >
          {m.cancel()}
        </Button>
      </div>
    </Form>
  );
}

/**
 * Sign-in methods (ADR 0009): the providers linked to me, each with Unlink, and the ones the admin
 * set up that I can still link. Hidden when there is nothing to show. The last way in cannot be
 * removed: the server says so (409) and this says what to do.
 */
export function SignInMethods() {
  const client = useQueryClient();
  const online = useOnline();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { linked?: string; error?: string };
  const q = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<Methods> => unwrap(await api.GET("/account/sign-in-methods")),
  });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  // The provider my password is being asked for. Only then is there a password field: one that is
  // always there makes browsers and password managers fill in the page as if it were a sign-in.
  const [asking, setAsking] = useState<string | null>(null);
  const [proof, setProof] = useState("");

  // Back from the provider's page: once the list has settled, say how it went with the provider's
  // own name, then clean the address.
  // A list from before the trip to the provider does not know the new link yet.
  const settled = q.isFetchedAfterMount ? q.data : undefined;
  useEffect(() => {
    if (!search.linked && !search.error) return;
    if (!settled) return;
    const all = [
      ...settled.available,
      ...settled.linked.map((l) => ({ id: l.providerId, name: l.name, kind: l.kind })),
    ];
    if (search.error) {
      const named = all.filter((p) => p.id === search.linked || p.kind === "oidc");
      setMessage({ ok: false, text: ssoErrorMessage(search.error, named) });
    } else if (search.linked) {
      // Anyone can write an address: only a link that is there is reported.
      const name = settled.linked.find((l) => l.providerId === search.linked)?.name;
      if (name) setMessage({ ok: true, text: m.sso_linked_toast({ name }) });
    }
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, linked: undefined, error: undefined }),
      replace: true,
    });
  }, [search.linked, search.error, settled, navigate]);

  const unlink = useMutation({
    mutationFn: async (id: string) =>
      unwrap(
        await api.DELETE("/account/sign-in-methods/{providerId}", {
          params: { path: { providerId: id } },
        }),
      ),
    onSuccess: () => setMessage({ ok: true, text: m.sso_unlinked() }),
    onError: (e) =>
      setMessage({
        ok: false,
        text: problemCode(e) === "last_sign_in" ? m.sso_last() : m.sso_unlink_failed(),
      }),
    onSettled: () => void client.invalidateQueries({ queryKey: KEY }),
  });

  async function linkProvider(id: string) {
    setWorking(id);
    setMessage(null);
    try {
      const res = await linkOidc(id, {
        callbackURL: `/settings/account?linked=${encodeURIComponent(id)}`,
        errorCallbackURL: "/settings/account",
        ...(proof ? { password: proof } : {}),
      });
      if (res.ok && res.data.url) return replaceLocation(res.data.url);
      const code = res.ok ? "" : res.error.code;
      setMessage({
        ok: false,
        text:
          code === "wrong_password" || code === "password_required"
            ? m.account_password_wrong()
            : code === "reauth_required"
              ? m.sso_reauth()
              : res.ok || res.status !== 429
                ? m.sso_err_unavailable()
                : m.sign_in_too_many(),
      });
    } catch {
      setMessage({ ok: false, text: m.error_network() });
    }
    setWorking(null);
  }

  if (q.isPending) return <Skeleton className="h-12 w-full" />;
  if (q.isError) return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  const { linked, available } = q.data;
  const todo = available.filter((a) => !linked.some((l) => l.providerId === a.id));
  // With a password, linking asks for it first (as adding a passkey does); without one, nothing.
  const needsProof = q.data.password;
  if (linked.length === 0 && todo.length === 0 && !message) return null;

  return (
    <Group title={m.sso_methods_title()}>
      <div className="flex flex-col gap-3 py-4">
        <p className="t-secondary text-ink-muted">{m.sso_methods_intro()}</p>
        {linked.length > 0 && (
          <ul className="flex flex-col divide-y divide-hairline">
            {linked.map((l) => (
              <li
                key={l.providerId}
                className="flex min-h-[var(--size-tap)] flex-wrap items-center gap-x-3 gap-y-1 py-1"
              >
                <span className="flex min-w-40 flex-1 flex-col">
                  <span className="t-body break-words">{l.name}</span>
                  {l.label && (
                    <span className="t-meta break-words text-ink-muted">
                      {m.sso_linked_as({ label: l.label })}
                    </span>
                  )}
                </span>
                <ConfirmButton
                  label={m.sso_unlink()}
                  ariaLabel={m.sso_unlink_named({ name: l.name })}
                  armedLabel={m.sso_unlink_confirm({ name: l.name })}
                  onConfirm={() => unlink.mutate(l.providerId)}
                  isDisabled={unlink.isPending || !online}
                />
              </li>
            ))}
          </ul>
        )}
        {todo.length > 0 && (
          <div className="flex flex-col gap-2">
            {todo.map((a) =>
              a.kind === "jellyfin" ? (
                <JellyfinLink
                  key={a.id}
                  name={a.name}
                  disabled={!online}
                  needsProof={needsProof}
                  onLinked={(name) => setMessage({ ok: true, text: m.sso_linked_toast({ name }) })}
                />
              ) : asking === a.id ? (
                <Form
                  key={a.id}
                  className="open-in flex flex-col gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (proof && online && working === null) void linkProvider(a.id);
                  }}
                >
                  <TextField
                    label={m.passkey_password()}
                    hint={m.sso_link_password_hint()}
                    type="password"
                    autoComplete="current-password"
                    value={proof}
                    onChange={setProof}
                    isRequired
                    autoFocus
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" isDisabled={!online || !proof || working !== null}>
                      {working === a.id ? m.busy() : m.sso_link({ name: a.name })}
                    </Button>
                    <Button
                      variant="quiet"
                      onPress={() => {
                        setAsking(null);
                        setProof("");
                      }}
                    >
                      {m.cancel()}
                    </Button>
                  </div>
                </Form>
              ) : (
                <Button
                  key={a.id}
                  variant="secondary"
                  className="h-auto whitespace-normal break-words py-2 text-center"
                  isDisabled={!online || working !== null}
                  onPress={() => {
                    if (!needsProof) return void linkProvider(a.id);
                    setMessage(null);
                    setProof("");
                    setAsking(a.id);
                  }}
                >
                  {working === a.id ? m.busy() : m.sso_link({ name: a.name })}
                </Button>
              ),
            )}
          </div>
        )}
        {!online && (
          <p role="status" className="t-meta text-ink-muted">
            {m.sso_offline()}
          </p>
        )}
        {message && (
          <p
            role={message.ok ? "status" : "alert"}
            className={`t-secondary ${message.ok ? "text-ink-muted" : "text-danger"}`}
          >
            {message.text}
          </p>
        )}
      </div>
    </Group>
  );
}
