import { requestPasswordReset } from "@dimfall/api-client";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { AuthPage, linkClass } from "./AuthPage.tsx";
import { EMAIL } from "./state.ts";

/** Ask for a reset link. The answer is the same whether or not the address has an account. */
export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!EMAIL.test(email.trim())) return setError(m.setup_email_bad());
    setBusy(true);
    setError(undefined);
    try {
      const r = await requestPasswordReset(email.trim(), "/reset-password");
      if (!r.ok && r.status === 429) return setError(m.sign_up_limited());
      setSent(true);
    } catch {
      setError(m.error_network());
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage title={m.forgot_title()}>
      {sent ? (
        <p role="status" className="t-body text-ink-muted">
          {m.forgot_sent()}
        </p>
      ) : (
        <Form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="t-body text-ink-muted">{m.forgot_intro()}</p>
          <TextField
            label={m.forgot_email()}
            type="email"
            value={email}
            onChange={setEmail}
            autoComplete="email"
            error={error}
            autoFocus
          />
          <Button type="submit" isDisabled={busy}>
            {busy ? m.busy() : m.forgot_submit()}
          </Button>
        </Form>
      )}
      <Link to="/sign-in" className={linkClass}>
        {m.sign_in()}
      </Link>
    </AuthPage>
  );
}
