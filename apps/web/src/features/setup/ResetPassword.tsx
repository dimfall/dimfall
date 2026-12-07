import { resetPassword } from "@dimfall/api-client";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { AuthPage, linkClass } from "./AuthPage.tsx";

/** The page the reset link leads to: a new password with the token from the link. */
export function ResetPassword({ token, error: linkError }: { token?: string; error?: string }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (linkError || !token) {
    return (
      <AuthPage title={m.reset_invalid_title()}>
        <p className="t-body text-ink-muted">{m.reset_invalid_body()}</p>
        <Link to="/forgot-password" className={linkClass}>
          {m.reset_new_link()}
        </Link>
      </AuthPage>
    );
  }

  async function submit() {
    if (password.length < 10) return setError(m.setup_password_short());
    setBusy(true);
    setError(undefined);
    try {
      const r = await resetPassword(token as string, password);
      if (r.ok) setDone(true);
      else setError(m.reset_failed());
    } catch {
      setError(m.error_network());
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage title={m.reset_title()}>
      {done ? (
        <>
          <p role="status" className="t-body text-ink-muted">
            {m.reset_done()}
          </p>
          <Link to="/sign-in" className={linkClass}>
            {m.sign_in()}
          </Link>
        </>
      ) : (
        <Form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <TextField
            label={m.reset_password()}
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            hint={m.sign_up_password_hint()}
            error={error}
            autoFocus
          />
          <Button type="submit" isDisabled={busy}>
            {busy ? m.busy() : m.reset_submit()}
          </Button>
        </Form>
      )}
    </AuthPage>
  );
}
