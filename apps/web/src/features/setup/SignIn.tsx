// The sign-in screen.
import { signInWithEmail, signInWithUsername } from "@dimfall/api-client";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Form } from "react-aria-components";
import { usePasskeysOffered, useSignInProviders } from "../../app/instance.ts";
import { m } from "../../i18n.ts";
import { passkeysSupported } from "../../platform/passkey.ts";
import { Button } from "../../ui/Button.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { signInWithPasskey } from "../account/passkeys.ts";
import { AuthPage, linkClass } from "./AuthPage.tsx";
import { ProviderButtons, ssoErrorMessage } from "./ProviderButtons.tsx";
import { useSignupStatus } from "./signupStatus.ts";

/** Sign in by e-mail or username and password, with a passkey and the providers. */
export function SignIn({
  onDone,
  notice,
  adding = false,
  errorCode,
  onErrorRead,
}: {
  /** `?error=<code>` from a provider that sent the person back; shown once. */
  errorCode?: string | undefined;
  /** Called once the code has been taken, so the page can take it out of the address. */
  onErrorRead?: () => void;
  onDone: () => void;
  /** Adding another account on a shared device. */
  adding?: boolean;
  /** After a confirmation link: it worked, or it was wrong or expired. */
  notice?: "verified" | "expired" | undefined;
}) {
  const status = useSignupStatus();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The passkey has its own button, busy label and message: they belong under that button, not
  // above the password one.
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string>();
  const offered = usePasskeysOffered();
  const providers = useSignInProviders();
  // Read once: the address loses the parameter, the message stays until the next attempt.
  const [providerError, setProviderError] = useState(errorCode);
  useEffect(() => {
    if (errorCode) {
      setProviderError(errorCode);
      onErrorRead?.();
    }
  }, [errorCode, onErrorRead]);
  const canPasskey = passkeysSupported() && offered.data === true;

  async function withPasskey() {
    setPasskeyBusy(true);
    setPasskeyError(undefined);
    setError(undefined);
    setProviderError(undefined);
    const outcome = await signInWithPasskey();
    setPasskeyBusy(false);
    if (outcome === "done") return onDone();
    if (outcome === "too-many") return setPasskeyError(m.sign_in_too_many());
    if (outcome === "banned") return setPasskeyError(m.sign_in_banned());
    if (outcome === "failed") setPasskeyError(m.passkey_sign_in_failed());
  }

  async function submit() {
    setBusy(true);
    setError(undefined);
    setProviderError(undefined);
    setPasskeyError(undefined);
    try {
      const id = username.trim();
      const res = id.includes("@")
        ? await signInWithEmail(id, password)
        : await signInWithUsername(id, password);
      if (res.ok) return onDone();
      setError(
        res.status === 429
          ? m.sign_in_too_many()
          : res.error.code === "EMAIL_NOT_VERIFIED"
            ? m.sign_in_unverified()
            : res.error.code === "BANNED_USER"
              ? m.sign_in_banned()
              : m.sign_in_mismatch(),
      );
    } catch {
      setError(m.error_network());
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage title={adding ? m.switch_add() : m.sign_in()}>
      {adding && <p className="t-body text-ink-muted">{m.switch_add_body()}</p>}
      {notice && (
        <p role="status" className="t-body text-ink-muted">
          {notice === "verified" ? m.sign_in_verified() : m.sign_in_link_expired()}
        </p>
      )}
      <Form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField
          label={m.sign_in_identity()}
          value={username}
          onChange={setUsername}
          autoComplete="username"
          autoFocus
          isRequired
        />
        <TextField
          label={m.sign_in_password()}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          isRequired
        />
        {error && (
          <p role="alert" className="t-secondary text-danger">
            {error}
          </p>
        )}
        <Button type="submit" isDisabled={busy || passkeyBusy}>
          {busy ? m.busy() : m.sign_in()}
        </Button>
      </Form>
      {canPasskey && (
        <div className="flex flex-col gap-3">
          <Button
            variant="secondary"
            isDisabled={busy || passkeyBusy}
            onPress={() => void withPasskey()}
          >
            {passkeyBusy ? m.busy() : m.passkey_sign_in()}
          </Button>
          {passkeyError && (
            <p role="alert" className="t-secondary text-danger">
              {passkeyError}
            </p>
          )}
        </div>
      )}
      {providerError && (
        <p role="alert" className="t-secondary text-danger">
          {ssoErrorMessage(providerError, providers.data ?? [])}
        </p>
      )}
      <ProviderButtons
        onDone={onDone}
        busy={busy || passkeyBusy}
        onStart={() => {
          setProviderError(undefined);
          setError(undefined);
          setPasskeyError(undefined);
        }}
      />
      <div className="flex flex-col gap-3">
        {status.data?.mail && (
          <Link to="/forgot-password" className={linkClass}>
            {m.sign_in_forgot()}
          </Link>
        )}
        {status.data && status.data.reason !== "invite" && status.data.reason !== "setup" && (
          <Link to="/sign-up" className={linkClass}>
            {m.sign_in_create()}
          </Link>
        )}
      </div>
    </AuthPage>
  );
}
