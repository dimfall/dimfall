import { signInWithJellyfin, signInWithOidc } from "@dimfall/api-client";
import { Fragment, useState } from "react";
import { Form } from "react-aria-components";
import { type SignInProvider, useSignInProviders } from "../../app/instance.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { replaceLocation } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { TextField } from "../../ui/TextField.tsx";

/** Codes Better Auth gives for a broken or replayed round trip: the person tries again. */
const RETRY = new Set([
  "state_mismatch",
  "state_not_found",
  "please_restart_the_process",
  "no_code",
  "no_callback_url",
  "issuer_mismatch",
  "nonce_binding_missing",
  "oauth_provider_not_found",
  "invalid_callback_request",
]);

/**
 * What a sign-in with a provider says when it came back with `?error=<code>` (the codes the server
 * sends). Anything unknown is the generic text.
 */
export function ssoErrorMessage(code: string, providers: SignInProvider[]): string {
  const oidc = providers.filter((p) => p.kind === "oidc");
  const name = oidc.length === 1 && oidc[0] ? oidc[0].name : m.sso_provider_generic();
  const c = code.toLowerCase();
  if (c === "account_not_linked") return m.sso_err_not_linked({ name });
  if (c === "sign_up_not_allowed" || c === "signup_disabled") {
    return m.sso_err_signup_closed({ name });
  }
  if (c === "email_not_found") return m.sso_err_no_email({ name });
  if (c === "reserved_email") return m.sso_err_reserved({ name });
  if (c === "invalid_code" || c === "unable_to_get_user_info") return m.sso_err_unavailable();
  if (c === "unable_to_link_account" || c === "email_does_not_match") {
    return m.sso_err_link_failed({ name });
  }
  if (c === "account_already_linked_to_different_user") return m.sso_err_linked_elsewhere();
  if (RETRY.has(c)) return m.sso_err_retry();
  return m.sso_err_failed();
}

function Divider() {
  return (
    <div className="flex items-center gap-3 text-ink-muted">
      <span aria-hidden="true" className="h-px flex-1 bg-hairline" />
      <span className="t-meta">{m.sso_or()}</span>
      <span aria-hidden="true" className="h-px flex-1 bg-hairline" />
    </div>
  );
}

/** A provider's name can be long: the button grows and the name wraps. */
const providerButton = "h-auto w-full whitespace-normal break-words py-2 text-center";

/**
 * One button per sign-in provider the admin set up, under the password form (sign-in page, and the
 * invitation page with the token). OIDC leaves for the provider's own page; Jellyfin opens a small
 * form here whose password goes to the Jellyfin server through ours and is not kept. Nothing shows
 * when there are none.
 */
export function ProviderButtons({
  invite,
  onDone,
  busy = false,
  onStart,
}: {
  /** A provider button or the Jellyfin form was used: the page clears its own messages. */
  onStart?: () => void;
  /** The invitation token: the buttons then say "Join with …" and carry it. */
  invite?: string;
  onDone: () => void;
  /** The page's own form is busy. */
  busy?: boolean;
}) {
  const providers = useSignInProviders();
  const online = useOnline();
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // A Jellyfin user nobody linked: a new account, or sign in another way and link it there.
  const [ask, setAsk] = useState<"new" | "have" | null>(null);

  const list = providers.data ?? [];
  if (list.length === 0) return null;
  const join = invite !== undefined;
  const disabled = busy || working !== null || !online;

  async function oidc(p: SignInProvider) {
    onStart?.();
    setWorking(p.id);
    setError(undefined);
    try {
      const res = await signInWithOidc({
        provider: p.id,
        ...(invite ? { inviteToken: invite } : {}),
      });
      if (res.ok && res.data.url) {
        // Stays busy until the page leaves.
        replaceLocation(res.data.url);
        return;
      }
      setError(
        res.ok
          ? m.sso_err_unavailable()
          : res.status === 429
            ? m.sign_in_too_many()
            : m.sso_err_unavailable(),
      );
    } catch {
      setError(m.error_network());
    }
    setWorking(null);
  }

  async function jellyfin(create = false) {
    onStart?.();
    setWorking("jellyfin");
    setError(undefined);
    try {
      const res = await signInWithJellyfin({
        username: username.trim(),
        password,
        ...(invite ? { inviteToken: invite } : {}),
        ...(create ? { create } : {}),
      });
      if (res.ok) return onDone();
      const code = res.error.code;
      if (code === "new_account_confirm") {
        // The password stays for the one answer that follows.
        setAsk("new");
        setWorking(null);
        return;
      }
      setError(
        res.status === 429 || code === "too_many_attempts"
          ? m.sso_jf_too_many()
          : code === "wrong_credentials"
            ? m.sso_jf_wrong()
            : code === "no_linked_account"
              ? m.sso_jf_no_account()
              : code === "jellyfin_unavailable"
                ? m.sso_jf_unreachable()
                : m.sso_jf_failed(),
      );
      setPassword("");
    } catch {
      setError(m.error_network());
    }
    setWorking(null);
  }

  return (
    <div className="flex flex-col gap-3">
      <Divider />
      {list.map((p) =>
        p.kind === "oidc" ? (
          <Button
            key={p.id}
            variant="secondary"
            className={providerButton}
            isDisabled={disabled}
            onPress={() => void oidc(p)}
          >
            {working === p.id
              ? m.busy()
              : join
                ? m.sso_join({ name: p.name })
                : m.sso_continue({ name: p.name })}
          </Button>
        ) : (
          <Fragment key={p.id}>
            <Button
              variant="secondary"
              className={providerButton}
              isDisabled={disabled}
              aria-expanded={open}
              aria-controls="sso-jellyfin-form"
              onPress={() => {
                setOpen((o) => !o);
                setAsk(null);
              }}
            >
              {join ? m.sso_jellyfin_join() : m.sso_jellyfin()}
            </Button>
            {open && ask === "new" && (
              <fieldset
                aria-labelledby="sso-jellyfin-new"
                className="open-in m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
              >
                <p id="sso-jellyfin-new" className="t-body">
                  {m.sso_jf_new_title({ name: username.trim() })}
                </p>
                <p className="t-secondary text-ink-muted">{m.sso_jf_new_body()}</p>
                <div className="flex flex-wrap gap-2">
                  <Button isDisabled={disabled} onPress={() => void jellyfin(true)}>
                    {working === "jellyfin" ? m.busy() : m.sso_jf_new_create()}
                  </Button>
                  <Button
                    variant="secondary"
                    isDisabled={disabled}
                    onPress={() => {
                      setAsk("have");
                      setOpen(false);
                      setPassword("");
                    }}
                  >
                    {m.sso_jf_new_have()}
                  </Button>
                </div>
              </fieldset>
            )}
            {open && ask !== "new" && (
              <Form
                id="sso-jellyfin-form"
                className="open-in flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (disabled || !username.trim()) return;
                  void jellyfin();
                }}
              >
                <TextField
                  label={m.sso_jellyfin_user()}
                  value={username}
                  onChange={setUsername}
                  // Someone else's service: nothing of this app's own sign-in belongs here.
                  autoComplete="off"
                  maxLength={100}
                  isRequired
                  autoFocus
                />
                <TextField
                  label={m.sso_jellyfin_password()}
                  hint={m.sso_jellyfin_hint()}
                  type="password"
                  // Keeps the browser from filling in this app's own password, which would go to Jellyfin.
                  autoComplete="off"
                  value={password}
                  onChange={setPassword}
                  maxLength={512}
                  isRequired
                />
                <div>
                  <Button type="submit" isDisabled={disabled || !username.trim()}>
                    {working === "jellyfin" ? m.busy() : m.sign_in()}
                  </Button>
                </div>
              </Form>
            )}
          </Fragment>
        ),
      )}
      {ask === "have" && (
        <p role="status" className="t-secondary text-ink-muted">
          {m.sso_jf_new_have_hint()}
        </p>
      )}
      {error && (
        <p role="alert" className="t-secondary text-danger">
          {error}
        </p>
      )}
      {!online && (
        <p role="status" className="t-meta text-ink-muted">
          {m.sso_offline()}
        </p>
      )}
    </div>
  );
}
