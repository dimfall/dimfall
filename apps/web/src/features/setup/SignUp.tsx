// The sign-up screen of a public instance.
import { signUp } from "@dimfall/api-client";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Checkbox, Form } from "react-aria-components";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { AuthPage, linkClass } from "./AuthPage.tsx";
import { useSignupStatus } from "./signupStatus.ts";
import { EMAIL, USERNAME } from "./state.ts";

const CLOSED: Record<string, () => [string, string]> = {
  full: () => [m.sign_up_full_title(), m.sign_up_full_body()],
  closed: () => [m.sign_up_closed_title(), m.sign_up_closed_body()],
  unavailable: () => [m.sign_up_unavailable_title(), m.sign_up_unavailable_body()],
  invite: () => [m.sign_up_invite_title(), m.sign_up_invite_body()],
  setup: () => [m.sign_up_unavailable_title(), m.sign_up_unavailable_body()],
};

/**
 * Sign up on a public instance: name, username, e-mail and password, then a link to
 * confirm the address. When the service is full or closed, it says so instead of showing a form.
 */
export function SignUp() {
  const status = useSignupStatus();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  if (status.isPending) {
    return (
      <AuthPage title={m.sign_up_title()}>
        <Skeleton className="h-48 w-full" />
      </AuthPage>
    );
  }
  const reason = status.data?.reason;
  if (reason && CLOSED[reason]) {
    const [title, body] = CLOSED[reason]();
    return (
      <AuthPage title={title}>
        <p className="t-body text-ink-muted">{body}</p>
        <Link to="/sign-in" className={linkClass}>
          {m.sign_up_have_account()}
        </Link>
      </AuthPage>
    );
  }
  if (sentTo) {
    return (
      <AuthPage title={m.check_email_title()}>
        <p className="t-body text-ink-muted">{m.check_email_body({ email: sentTo })}</p>
        <Link to="/sign-in" className={linkClass}>
          {m.sign_in()}
        </Link>
      </AuthPage>
    );
  }

  async function submit() {
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = m.setup_name_required();
    if (!USERNAME.test(username.trim())) found.username = m.setup_username_bad();
    if (!EMAIL.test(email.trim())) found.email = m.setup_email_bad();
    if (password.length < 10) found.password = m.setup_password_short();
    if (!agreed) found.agree = m.legal_agree_required();
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await signUp({
        name: name.trim(),
        username: username.trim(),
        email: email.trim(),
        password,
        callbackURL: "/sign-in?verified=1",
      });
      if (r.ok) return setSentTo(email.trim());
      if (r.status === 429) return setError(m.sign_up_limited());
      if (r.error.code === "USERNAME_IS_ALREADY_TAKEN" || r.error.code.startsWith("USERNAME")) {
        return setErrors({ username: m.setup_username_taken() });
      }
      // A taken address answers like a new one (engineering §7.1), so this is something else.
      setError(m.sign_up_failed());
      void status.refetch();
    } catch {
      setError(m.error_network());
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage title={m.sign_up_title()}>
      <p className="t-body -mt-4 text-ink-muted">{m.sign_up_intro()}</p>
      <ul aria-label={m.sign_up_values_label()} className="flex flex-col gap-3">
        {[
          [m.sign_up_value_track_title(), m.sign_up_value_track_body()],
          [m.sign_up_value_discover_title(), m.sign_up_value_discover_body()],
          [m.sign_up_value_year_title(), m.sign_up_value_year_body()],
        ].map(([title, body]) => (
          <li key={title} className="flex flex-col">
            <span className="t-label">{title}</span>
            <span className="t-secondary text-ink-muted">{body}</span>
          </li>
        ))}
      </ul>
      <Form
        validationBehavior="aria"
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField
          label={m.sign_up_name()}
          value={name}
          onChange={setName}
          autoComplete="name"
          error={errors.name}
        />
        <TextField
          label={m.sign_up_username()}
          value={username}
          onChange={setUsername}
          autoComplete="username"
          hint={m.sign_up_username_hint()}
          error={errors.username}
        />
        <TextField
          label={m.sign_up_email()}
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          hint={m.sign_up_email_hint()}
          error={errors.email}
        />
        <TextField
          label={m.sign_up_password()}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          hint={m.sign_up_password_hint()}
          error={errors.password}
        />
        <div className="flex flex-col gap-2">
          <Checkbox
            isSelected={agreed}
            onChange={setAgreed}
            className="flex min-h-[var(--size-tap)] items-center gap-3 t-body"
          >
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-raised-2 [[data-selected]_&]:bg-accent [[data-selected]_&]:text-on-accent [[data-focus-visible]_&]:outline-2 [[data-focus-visible]_&]:outline-accent">
              {agreed ? "✓" : ""}
            </span>
            {m.legal_agree()}
          </Checkbox>
          <p className="t-meta text-ink-muted">
            <Link to="/terms" className={linkClass}>
              {m.legal_terms_link()}
            </Link>
            {" · "}
            <Link to="/privacy" className={linkClass}>
              {m.legal_privacy_link()}
            </Link>
          </p>
          {errors.agree && <p className="t-meta text-danger">{errors.agree}</p>}
        </div>
        {error && (
          <p role="alert" className="t-secondary text-danger">
            {error}
          </p>
        )}
        <Button type="submit" isDisabled={busy}>
          {busy ? m.busy() : m.sign_up_submit()}
        </Button>
      </Form>
      <Link to="/sign-in" className={linkClass}>
        {m.sign_up_have_account()}
      </Link>
    </AuthPage>
  );
}
