import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { AuthPage, linkClass } from "./AuthPage.tsx";
import { ProviderButtons } from "./ProviderButtons.tsx";
import { EMAIL, USERNAME } from "./state.ts";

/**
 * The page an invitation link opens on a self-hosted server (ADR 0009): name, username and a
 * password, and an e-mail address when the invitation did not fix one. Then sign in.
 */
export function AcceptInvite({ token }: { token: string }) {
  const invite = useQuery({
    queryKey: ["invite", token],
    retry: false,
    queryFn: async () =>
      unwrap(await api.GET("/invites/by-token/{token}", { params: { path: { token } } })),
  });
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (invite.isPending) {
    return (
      <AuthPage title={m.invite_title()}>
        <Skeleton className="h-48 w-full" />
      </AuthPage>
    );
  }
  if (invite.isError) {
    return (
      <AuthPage title={m.invite_invalid_title()}>
        <p className="t-body text-ink-muted">{m.invite_invalid_body()}</p>
        <Link to="/sign-in" className={linkClass}>
          {m.sign_in()}
        </Link>
      </AuthPage>
    );
  }
  if (done) {
    return (
      <AuthPage title={m.invite_done_title()}>
        <p className="t-body text-ink-muted">{m.invite_done_body()}</p>
        <Link to="/sign-in" className={linkClass}>
          {m.sign_in()}
        </Link>
      </AuthPage>
    );
  }
  const fixedEmail = invite.data?.email;

  async function submit() {
    const found: Record<string, string> = {};
    if (!USERNAME.test(username.trim())) found.username = m.setup_username_bad();
    if (password.length < 10) found.password = m.setup_password_short();
    if (!fixedEmail && email.trim() && !EMAIL.test(email.trim())) found.email = m.setup_email_bad();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(undefined);
    try {
      unwrap(
        await api.POST("/invites/by-token/{token}/accept", {
          params: { path: { token } },
          body: {
            name: name.trim(),
            username: username.trim(),
            password,
            ...(!fixedEmail && email.trim() ? { email: email.trim() } : {}),
          },
        }),
      );
      setDone(true);
    } catch (e) {
      const code = problemCode(e);
      setError(
        code === "not_found" || code === "invite_invalid"
          ? m.invite_invalid_body()
          : m.invite_failed(),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage title={m.invite_title()}>
      <Form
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
          isRequired
        />
        <TextField
          label={m.sign_up_username()}
          value={username}
          onChange={setUsername}
          autoComplete="username"
          error={errors.username}
          isRequired
        />
        {fixedEmail ? (
          <p className="t-secondary text-ink-muted">{m.invite_for_email({ email: fixedEmail })}</p>
        ) : (
          <TextField
            label={m.sign_up_email()}
            type="email"
            value={email}
            onChange={setEmail}
            autoComplete="email"
            error={errors.email}
          />
        )}
        <TextField
          label={m.sign_up_password()}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          error={errors.password}
          isRequired
        />
        {error && (
          <p role="alert" className="t-secondary text-danger">
            {error}
          </p>
        )}
        <Button type="submit" isDisabled={busy}>
          {busy ? m.busy() : m.invite_create()}
        </Button>
      </Form>
      <ProviderButtons invite={token} busy={busy} onDone={() => void navigate({ to: "/" })} />
    </AuthPage>
  );
}
